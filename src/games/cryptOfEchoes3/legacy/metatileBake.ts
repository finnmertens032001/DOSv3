/**
 * ============================================================================
 * CRYPT OF ECHOES III — METATILE CELL BAKER & 60 MB LRU VISUAL CACHE
 * Expands each 64x64 chunk (or dungeon floor) into (64*TW)x(64*TH) CP437
 * cells for 1x1, 3x3, 4x4, and 6x6 tile scales using:
 *  - Continuous cell-resolution noise ground fill (zero tile seams)
 *  - Cell-resolution elevation relief, NW->SE lighting, snow caps, cliffs
 *  - Water depth bands, shore foam, reeds/lily pads, sandbars
 *  - Back-to-front trees/boulders/structures with 1-3 cell SE cast shadows
 *  - Style-indexed masonry walls, pitched roofs, windows, awnings & signs
 *  - Progressive time-budgeted queue + 60 MB LRU eviction
 * ============================================================================
 */

import { getDungeonThemePalette } from './caves';
import {
  BIOME_TABLE,
  RENDER_SCALE_CONFIG,
  WORLD_GEN_PARAMS,
  type BiomeId,
  type TileScaleId,
} from './config';
import { FLAG_ROOF, TILE_KINDS, TILE_KIND_INDEX, type ChunkManager } from './chunkGen';
import { clamp, fbm2D, hash2D, hash2DFloat } from './prng';
import {
  BIOME_COLOR_RAMPS,
  STRUCTURE_STYLES,
  getBoulderMaster,
  getBushMaster,
  getCampfireMaster,
  getChestMaster,
  getCrystalMaster,
  getFountainMaster,
  getFurnitureMaster,
  getSignpostMaster,
  getTreeMaster,
  getWellMaster,
  pickTreeFlavor,
  resolveDungeonStyle,
  resolveSettlementStyle,
  scaleSpriteTemplate,
  type SpriteTemplate,
  type StructureStyleId,
} from './sprites';
import type { BuildingFootprint, ChunkData, DungeonFloorData, MacroWorldData } from './types';
import { BIOME_ORDER, sampleMacroBilinear } from './worldMacro';

export const CELL_FLAG_TALL = 1 << 0;
export const CELL_FLAG_GRASS = 1 << 1;
export const CELL_FLAG_WATER = 1 << 2;
export const CELL_FLAG_FIRE = 1 << 3;
export const CELL_FLAG_FOUNTAIN = 1 << 4;
export const CELL_FLAG_SHALLOW = 1 << 5;
export const CELL_FLAG_SHADOW = 1 << 6;

const CODE_TO_CHAR_CACHE = new Map<number, string>();
export function charFromCode(code: number): string {
  let ch = CODE_TO_CHAR_CACHE.get(code);
  if (!ch) {
    ch = String.fromCharCode(code);
    CODE_TO_CHAR_CACHE.set(code, ch);
  }
  return ch;
}

export interface BakedVisualGrid {
  key: string;
  scaleId: TileScaleId;
  tw: number;
  th: number;
  widthTiles: number;
  heightTiles: number;
  cellW: number;
  cellH: number;
  charCodes: Uint16Array;
  fgBg: Uint8Array; // low 4 bits = fg, high 4 bits = bg
  cellFlags: Uint8Array;
  waterIndices: Uint32Array;
  fireIndices: Uint32Array;
  fountainIndices: Uint32Array;
  smokeAnchors: ReadonlyArray<{ gx: number; gy: number }>;
  byteSize: number;
  lastUsedFrame: number;
}

export class VisualCellCache {
  private cache = new Map<string, BakedVisualGrid>();
  private queue: Array<{
    cx: number;
    cy: number;
    key: string;
    scaleId: TileScaleId;
    tw: number;
    th: number;
    dist: number;
  }> = [];
  private queuedKeys = new Set<string>();
  private frameCounter = 0;
  public totalBytes = 0;

  public clear(): void {
    this.cache.clear();
    this.queue.length = 0;
    this.queuedKeys.clear();
    this.totalBytes = 0;
  }

  public getLoadedCount(): number {
    return this.cache.size;
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public getBakedChunkSync(
    macro: MacroWorldData,
    chunks: ChunkManager,
    chunk: ChunkData,
    scaleId: TileScaleId,
    tw: number,
    th: number
  ): BakedVisualGrid {
    const key = `${chunk.cx},${chunk.cy}@${scaleId}`;
    const hit = this.cache.get(key);
    if (hit) {
      hit.lastUsedFrame = ++this.frameCounter;
      return hit;
    }
    const baked = bakeOverworldChunk(macro, chunks, chunk, scaleId, tw, th, ++this.frameCounter);
    this.insert(key, baked);
    return baked;
  }

  public requestBakedChunk(
    macro: MacroWorldData,
    chunks: ChunkManager,
    chunk: ChunkData,
    scaleId: TileScaleId,
    tw: number,
    th: number,
    pcx: number,
    pcy: number
  ): BakedVisualGrid | null {
    const key = `${chunk.cx},${chunk.cy}@${scaleId}`;
    const hit = this.cache.get(key);
    if (hit) {
      hit.lastUsedFrame = ++this.frameCounter;
      return hit;
    }
    if (!this.queuedKeys.has(key)) {
      this.queuedKeys.add(key);
      this.queue.push({
        cx: chunk.cx,
        cy: chunk.cy,
        key,
        scaleId,
        tw,
        th,
        dist: Math.hypot(chunk.cx - pcx, chunk.cy - pcy),
      });
    }
    return null;
  }

  public stepBakeQueue(
    macro: MacroWorldData,
    chunks: ChunkManager,
    scaleId: TileScaleId,
    tw: number,
    th: number,
    budgetMs = RENDER_SCALE_CONFIG.bakeBudgetMs,
    pcx = 0,
    pcy = 0
  ): number {
    if (this.queue.length === 0) return 0;
    for (const q of this.queue) {
      q.dist = Math.hypot(q.cx - pcx, q.cy - pcy);
    }
    this.queue.sort((a, b) => a.dist - b.dist);

    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let built = 0;
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.queuedKeys.delete(next.key);
      if (next.scaleId !== scaleId) continue;
      if (!this.cache.has(next.key)) {
        const ch = chunks.getChunkSync(macro, next.cx, next.cy);
        if (ch) {
          const baked = bakeOverworldChunk(macro, chunks, ch, scaleId, tw, th, ++this.frameCounter);
          this.insert(next.key, baked);
          built++;
        }
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (built >= 1 && now - start >= budgetMs) break;
    }
    return built;
  }

  public getBakedDungeonSync(
    df: DungeonFloorData,
    scaleId: TileScaleId,
    tw: number,
    th: number
  ): BakedVisualGrid {
    const key = `d:${df.dungeonId}:${df.floorIndex}@${scaleId}`;
    const hit = this.cache.get(key);
    if (hit) {
      hit.lastUsedFrame = ++this.frameCounter;
      return hit;
    }
    const baked = bakeDungeonFloor(df, scaleId, tw, th, ++this.frameCounter);
    this.insert(key, baked);
    return baked;
  }

  private insert(key: string, grid: BakedVisualGrid): void {
    this.cache.set(key, grid);
    this.totalBytes += grid.byteSize;
    while (this.totalBytes > RENDER_SCALE_CONFIG.staticCacheMaxBytes && this.cache.size > 4) {
      let oldestKey: string | null = null;
      let oldestFrame = Infinity;
      for (const [k, v] of this.cache) {
        if (v.lastUsedFrame < oldestFrame) {
          oldestFrame = v.lastUsedFrame;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const removed = this.cache.get(oldestKey)!;
      this.cache.delete(oldestKey);
      this.totalBytes -= removed.byteSize;
    }
  }
}

function packFgBg(fg: number, bg: number): number {
  return (fg & 15) | ((bg & 15) << 4);
}

function stampSpriteIntoGrid(
  charCodes: Uint16Array,
  fgBg: Uint8Array,
  cellFlags: Uint8Array,
  gridW: number,
  gridH: number,
  dstX0: number,
  dstY0: number,
  tpl: SpriteTemplate,
  markTallFlag = false,
  baseRowCutoff = tpl.h
): void {
  for (let sy = 0; sy < tpl.h; sy++) {
    const gy = dstY0 + sy;
    if (gy < 0 || gy >= gridH) continue;
    for (let sx = 0; sx < tpl.w; sx++) {
      const gx = dstX0 + sx;
      if (gx < 0 || gx >= gridW) continue;
      const sc = tpl.cells[sy * tpl.w + sx]!;
      if (sc.alpha) continue;
      const idx = gy * gridW + gx;
      charCodes[idx] = sc.ch.charCodeAt(0);
      fgBg[idx] = packFgBg(sc.fg, sc.bg);
      if (markTallFlag && sy < baseRowCutoff) {
        cellFlags[idx]! |= CELL_FLAG_TALL;
      } else {
        cellFlags[idx]! &= ~CELL_FLAG_TALL;
      }
    }
  }
}

function stampCastShadow(
  charCodes: Uint16Array,
  fgBg: Uint8Array,
  cellFlags: Uint8Array,
  gridW: number,
  gridH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  len: number
): void {
  for (let d = 1; d <= len; d++) {
    for (let sy = 0; sy < h; sy++) {
      const gy = y0 + sy + d;
      if (gy < 0 || gy >= gridH) continue;
      for (let sx = 0; sx < w; sx++) {
        const gx = x0 + sx + d;
        if (gx < 0 || gx >= gridW) continue;
        const idx = gy * gridW + gx;
        const flags = cellFlags[idx]!;
        if (flags & CELL_FLAG_WATER) continue;
        const curFg = fgBg[idx]! & 15;
        const curBg = (fgBg[idx]! >> 4) & 15;
        if (curBg !== 0) continue; // don't darken roofs/walls
        const darkFg = curFg === 10 || curFg === 14 ? 2 : 8;
        fgBg[idx] = packFgBg(darkFg, 0);
        cellFlags[idx]! |= CELL_FLAG_SHADOW;
        if (charCodes[idx] === 32) {
          charCodes[idx] = 46; // '.'
        }
      }
    }
  }
}

function resolveTileAt(
  macro: MacroWorldData,
  chunks: ChunkManager,
  centerChunk: ChunkData,
  wx: number,
  wy: number
): {
  kindName: string;
  biomeId: BiomeId;
  ch: string;
  fg: number;
  bg: number;
  hasRoof: boolean;
  buildingId: string | null;
} | null {
  const S = WORLD_GEN_PARAMS.chunkSize;
  const cx = Math.floor(wx / S);
  const cy = Math.floor(wy / S);
  const ch =
    cx === centerChunk.cx && cy === centerChunk.cy
      ? centerChunk
      : wx >= 0 && wx < macro.widthTiles && wy >= 0 && wy < macro.heightTiles
        ? chunks.getChunkSync(macro, cx, cy)
        : null;
  if (!ch) return null;
  const lx = wx - cx * S;
  const ly = wy - cy * S;
  const idx = ly * S + lx;
  return {
    kindName: TILE_KINDS[ch.kind[idx]!] ?? 'ground',
    biomeId: BIOME_ORDER[ch.biome[idx]!] ?? 'plains',
    ch: ch.glyph[idx]!,
    fg: ch.fg[idx]!,
    bg: ch.bg[idx]!,
    hasRoof: (ch.flags[idx]! & FLAG_ROOF) !== 0,
    buildingId: ch.buildingMap.get(idx) ?? null,
  };
}

function findBuildingStyle(
  macro: MacroWorldData,
  wx: number,
  wy: number,
  biomeId: BiomeId
): StructureStyleId {
  const sett = macro.settlements.find((s) => Math.hypot(s.x - wx, s.y - wy) <= s.radius + 4);
  if (sett) return resolveSettlementStyle(sett.kind, biomeId);
  return 'village';
}

export function bakeOverworldChunk(
  macro: MacroWorldData,
  chunks: ChunkManager,
  chunk: ChunkData,
  scaleId: TileScaleId,
  tw: number,
  th: number,
  frameStamp = 0
): BakedVisualGrid {
  const S = WORLD_GEN_PARAMS.chunkSize;
  const cellW = S * tw;
  const cellH = S * th;
  const N = cellW * cellH;
  const charCodes = new Uint16Array(N);
  const fgBg = new Uint8Array(N);
  const cellFlags = new Uint8Array(N);
  const waterList: number[] = [];
  const fireList: number[] = [];
  const fountainList: number[] = [];
  const smokeAnchors: Array<{ gx: number; gy: number }> = [];

  const wx0 = chunk.cx * S;
  const wy0 = chunk.cy * S;

  // Fast 1x1 path
  if (tw === 1 && th === 1) {
    for (let ly = 0; ly < S; ly++) {
      for (let lx = 0; lx < S; lx++) {
        const idx = ly * S + lx;
        const kName = TILE_KINDS[chunk.kind[idx]!] ?? 'ground';
        let ch = chunk.glyph[idx]!;
        let fg = chunk.fg[idx]!;
        let bg = chunk.bg[idx]!;
        const bId = chunk.buildingMap.get(idx);
        if ((chunk.flags[idx]! & FLAG_ROOF) !== 0 && bId) {
          const bf = chunk.buildings.find((b) => b.id === bId);
          if (bf) {
            ch = bf.roofChar;
            fg = bf.roofFg;
            bg = bf.roofBg;
          }
        }
        charCodes[idx] = ch.charCodeAt(0);
        fgBg[idx] = packFgBg(fg, bg);
        if (kName === 'water' || kName === 'deep_water' || kName === 'shallows') {
          cellFlags[idx]! |= CELL_FLAG_WATER | (kName === 'shallows' ? CELL_FLAG_SHALLOW : 0);
          waterList.push(idx);
        } else if (kName === 'campfire' || kName === 'hearth') {
          cellFlags[idx]! |= CELL_FLAG_FIRE;
          fireList.push(idx);
        } else if (kName === 'fountain') {
          cellFlags[idx]! |= CELL_FLAG_FOUNTAIN;
          fountainList.push(idx);
        } else if (kName === 'ground' || kName === 'crop') {
          cellFlags[idx]! |= CELL_FLAG_GRASS;
        }
      }
    }
    return {
      key: `${chunk.cx},${chunk.cy}@${scaleId}`,
      scaleId,
      tw,
      th,
      widthTiles: S,
      heightTiles: S,
      cellW,
      cellH,
      charCodes,
      fgBg,
      cellFlags,
      waterIndices: Uint32Array.from(waterList),
      fireIndices: Uint32Array.from(fireList),
      fountainIndices: Uint32Array.from(fountainList),
      smokeAnchors,
      byteSize: N * 4 + waterList.length * 4 + fireList.length * 4,
      lastUsedFrame: frameStamp,
    };
  }

  // Build quick lookup for building footprints in this chunk
  const buildingById = new Map<string, BuildingFootprint>();
  for (const b of chunk.buildings) {
    buildingById.set(b.id, b);
  }

  // PASS 1: Continuous ground fill, terrain relief, water bands, roads, bridges, crops
  for (let ly = 0; ly < S; ly++) {
    const wy = wy0 + ly;
    for (let lx = 0; lx < S; lx++) {
      const wx = wx0 + lx;
      const tIdx = ly * S + lx;
      const kName = TILE_KINDS[chunk.kind[tIdx]!] ?? 'ground';
      const biomeId = BIOME_ORDER[chunk.biome[tIdx]!] ?? 'plains';
      const ramp = BIOME_COLOR_RAMPS[biomeId] ?? BIOME_COLOR_RAMPS.plains;
      const [gShade, gMid, gLit, gAccent] = ramp.groundFgs;

      const isWater = kName === 'deep_water' || kName === 'water' || kName === 'shallows';
      const isLava = kName === 'lava';

      // Neighbor checks for shore foam / road worn edges / cliff bases
      const northTile = isWater || kName === 'road' || kName === 'cliff' ? resolveTileAt(macro, chunks, chunk, wx, wy - 1) : null;
      const southTile = isWater || kName === 'cliff' ? resolveTileAt(macro, chunks, chunk, wx, wy + 1) : null;
      const westTile = isWater || kName === 'road' ? resolveTileAt(macro, chunks, chunk, wx - 1, wy) : null;
      const eastTile = isWater || kName === 'road' ? resolveTileAt(macro, chunks, chunk, wx + 1, wy) : null;

      for (let sy = 0; sy < th; sy++) {
        const gy = ly * th + sy;
        const wCellY = wy * th + sy;
        for (let sx = 0; sx < tw; sx++) {
          const gx = lx * tw + sx;
          const wCellX = wx * tw + sx;
          const cIdx = gy * cellW + gx;
          const chHash = hash2D(macro.seed ^ 0x62b1, wCellX, wCellY);
          const chFloat = (chHash % 1000) / 1000;

          if (isWater) {
            const deepBg = kName === 'deep_water' ? 1 : kName === 'water' ? 1 : 3;
            const shoreN = northTile && northTile.kindName !== 'water' && northTile.kindName !== 'deep_water' && northTile.kindName !== 'shallows';
            const shoreS = southTile && southTile.kindName !== 'water' && southTile.kindName !== 'deep_water' && southTile.kindName !== 'shallows';
            const shoreW = westTile && westTile.kindName !== 'water' && westTile.kindName !== 'deep_water' && westTile.kindName !== 'shallows';
            const shoreE = eastTile && eastTile.kindName !== 'water' && eastTile.kindName !== 'deep_water' && eastTile.kindName !== 'shallows';

            const onFoamEdge =
              (shoreN && sy === 0) ||
              (shoreS && sy === th - 1) ||
              (shoreW && sx === 0) ||
              (shoreE && sx === tw - 1);

            if (onFoamEdge && chFloat < 0.78) {
              charCodes[cIdx] = (chHash % 2 === 0 ? '~' : '·').charCodeAt(0);
              fgBg[cIdx] = packFgBg(15, 3);
              cellFlags[cIdx]! |= CELL_FLAG_WATER | CELL_FLAG_SHALLOW;
              waterList.push(cIdx);
              continue;
            }

            if (kName === 'shallows') {
              // Reeds, lily pads, sandbars in shallows
              if (chFloat > 0.94 && biomeId !== 'glacier') {
                charCodes[cIdx] = (chHash % 2 === 0 ? 'ƒ' : '○').charCodeAt(0);
                fgBg[cIdx] = packFgBg(chHash % 2 === 0 ? 10 : 15, 3);
                continue;
              }
              if (chFloat < 0.14) {
                charCodes[cIdx] = '.'.charCodeAt(0);
                fgBg[cIdx] = packFgBg(14, 1);
                continue;
              }
              charCodes[cIdx] = (chHash % 3 === 0 ? '~' : '≈').charCodeAt(0);
              fgBg[cIdx] = packFgBg(11, chFloat > 0.65 ? deepBg : 1);
              cellFlags[cIdx]! |= CELL_FLAG_WATER | CELL_FLAG_SHALLOW;
              waterList.push(cIdx);
              continue;
            }

            charCodes[cIdx] = (chHash % 2 === 0 ? '≈' : '~').charCodeAt(0);
            fgBg[cIdx] = packFgBg(kName === 'deep_water' ? 9 : 11, 1);
            cellFlags[cIdx]! |= CELL_FLAG_WATER;
            waterList.push(cIdx);
            continue;
          }

          if (isLava) {
            charCodes[cIdx] = (chHash % 2 === 0 ? '≈' : '~').charCodeAt(0);
            fgBg[cIdx] = packFgBg(chHash % 3 === 0 ? 14 : 12, 4);
            cellFlags[cIdx]! |= CELL_FLAG_FIRE;
            fireList.push(cIdx);
            continue;
          }

          if (kName === 'bridge' || kName === 'ford') {
            if (kName === 'ford') {
              charCodes[cIdx] = (chHash % 3 === 0 ? '~' : '.').charCodeAt(0);
              fgBg[cIdx] = packFgBg(chHash % 2 === 0 ? 11 : 14, 1);
              cellFlags[cIdx]! |= CELL_FLAG_WATER | CELL_FLAG_SHALLOW;
              waterList.push(cIdx);
            } else {
              const isRail = sy === 0 || sy === th - 1;
              charCodes[cIdx] = (isRail ? '═' : sx % 2 === 0 ? '│' : '─').charCodeAt(0);
              fgBg[cIdx] = packFgBg(isRail ? 14 : 6, 0);
            }
            continue;
          }

          if (kName === 'road') {
            const edgeDist = Math.min(sx, tw - 1 - sx, sy, th - 1 - sy);
            const isWheelRut = sy === Math.floor(th / 3) || sy === Math.floor((th * 2) / 3);
            if (edgeDist === 0 && chFloat < 0.35) {
              // Grass tufts encroaching on worn road edges
              charCodes[cIdx] = (chHash % 2 === 0 ? ',' : "'").charCodeAt(0);
              fgBg[cIdx] = packFgBg(gMid, 0);
              cellFlags[cIdx]! |= CELL_FLAG_GRASS;
            } else if (isWheelRut && chFloat < 0.45) {
              charCodes[cIdx] = (chHash % 2 === 0 ? '·' : ':').charCodeAt(0);
              fgBg[cIdx] = packFgBg(7, 0);
            } else {
              charCodes[cIdx] = (chFloat < 0.3 ? '·' : chFloat < 0.48 ? '.' : ' ').charCodeAt(0);
              fgBg[cIdx] = packFgBg(chFloat < 0.15 ? 7 : 6, 0);
            }
            continue;
          }

          if (kName === 'crop') {
            const onRow = sy % 2 === 0;
            charCodes[cIdx] = (onRow ? (chHash % 2 === 0 ? '|' : '¦') : '=').charCodeAt(0);
            fgBg[cIdx] = packFgBg(onRow ? 14 : 6, 0);
            if (onRow) cellFlags[cIdx]! |= CELL_FLAG_GRASS;
            continue;
          }

          // Continuous cell-level ground noise + relief
          const tuftField = fbm2D(macro.seed ^ 0x2289, wCellX * 0.14, wCellY * 0.14, 2);
          const windCluster = fbm2D(macro.seed ^ 0x99a1, wCellX * 0.08, wCellY * 0.08, 2);

          // Sample cell-resolution elevation for slopes & snow line
          const fwx = wx + sx / tw;
          const fwy = wy + sy / th;
          const elevC = sampleMacroBilinear(macro, macro.elevation, fwx, fwy);
          const elevNW = sampleMacroBilinear(macro, macro.elevation, fwx - 0.35, fwy - 0.35);
          const elevSE = sampleMacroBilinear(macro, macro.elevation, fwx + 0.35, fwy + 0.35);
          const slope = elevNW - elevSE;
          const alt = elevC - macro.seaLevel;

          if (kName === 'cliff') {
            // South-facing 2-4 cell tall cliff face vs ridge top
            const southIsNotCliff = !southTile || southTile.kindName !== 'cliff';
            const cliffFaceRows = Math.min(th - 1, Math.max(2, Math.floor(th * 0.65)));
            if (southIsNotCliff && sy >= th - cliffFaceRows) {
              const glyph = ['║', '|', '¦', '▌', '▐', '▄'][chHash % 6]!;
              charCodes[cIdx] = glyph.charCodeAt(0);
              fgBg[cIdx] = packFgBg(biomeId === 'volcanic' ? 4 : 8, 0);
            } else if (alt > 0.36 || biomeId === 'glacier') {
              charCodes[cIdx] = (chHash % 3 === 0 ? '░' : '▒').charCodeAt(0);
              fgBg[cIdx] = packFgBg(15, 7);
            } else {
              const ridgeCh = slope > 0.01 ? '/' : slope < -0.01 ? '\\' : chHash % 2 === 0 ? '▓' : '█';
              charCodes[cIdx] = ridgeCh.charCodeAt(0);
              fgBg[cIdx] = packFgBg(slope > 0.008 ? 15 : 7, 8);
            }
            if (sy < th - 1) cellFlags[cIdx]! |= CELL_FLAG_TALL;
            continue;
          }

          // Snow cap above snowline on mountains/hills
          if ((biomeId === 'mountains' || biomeId === 'hills') && alt > 0.37 && chFloat < 0.68) {
            charCodes[cIdx] = (chHash % 3 === 0 ? '░' : chHash % 3 === 1 ? '▒' : '*').charCodeAt(0);
            fgBg[cIdx] = packFgBg(15, 0);
            continue;
          }

          // Biome-specific ground micro-texture (zero tile boundary seams)
          if (biomeId === 'desert' || biomeId === 'coast') {
            if (chFloat < 0.16) {
              charCodes[cIdx] = (windCluster > 0.55 ? '~' : '.').charCodeAt(0);
              fgBg[cIdx] = packFgBg(slope > 0.006 ? 15 : 14, 0);
            } else if (chFloat < 0.24) {
              charCodes[cIdx] = (chHash % 2 === 0 ? ':' : ',').charCodeAt(0);
              fgBg[cIdx] = packFgBg(6, 0);
            } else {
              charCodes[cIdx] = 32;
              fgBg[cIdx] = packFgBg(6, 0);
            }
            continue;
          }

          if (biomeId === 'frozen_plains' || biomeId === 'tundra' || biomeId === 'glacier') {
            if (chFloat < 0.22) {
              charCodes[cIdx] = (chHash % 3 === 0 ? '░' : chHash % 3 === 1 ? '·' : '*').charCodeAt(0);
              fgBg[cIdx] = packFgBg(chFloat < 0.08 ? 15 : 11, 0);
            } else {
              charCodes[cIdx] = 32;
              fgBg[cIdx] = packFgBg(7, 0);
            }
            continue;
          }

          // Grassy/forested biomes: dark ground + sparse blades + clustered tufts + wildflowers
          const density = ramp.grassDensity * (0.65 + tuftField * 0.7);
          const isTuft = tuftField > 0.64 && chFloat < ramp.tuftChance + 0.18;
          if (isTuft) {
            const tGlyph = biomeId === 'swamp' ? (chHash % 2 === 0 ? 'ƒ' : '|') : (chHash % 2 === 0 ? '"' : 'v');
            charCodes[cIdx] = tGlyph.charCodeAt(0);
            fgBg[cIdx] = packFgBg(slope > 0.004 ? gLit : gMid, ramp.groundBg);
            cellFlags[cIdx]! |= CELL_FLAG_GRASS;
          } else if (chFloat < density * 0.42) {
            const blades = ['"', "'", ',', '`', ';'];
            const gCh = blades[chHash % blades.length]!;
            const gCol = chFloat < 0.045 && biomeId === 'plains' ? gAccent : slope > 0.005 ? gLit : chHash % 3 === 0 ? gShade : gMid;
            charCodes[cIdx] = gCh.charCodeAt(0);
            fgBg[cIdx] = packFgBg(gCol, ramp.groundBg);
            cellFlags[cIdx]! |= CELL_FLAG_GRASS;
          } else if (chFloat > 0.988 && biomeId !== 'volcanic' && biomeId !== 'cursed') {
            charCodes[cIdx] = (chHash % 2 === 0 ? '*' : 'o').charCodeAt(0);
            fgBg[cIdx] = packFgBg(gAccent, ramp.groundBg);
          } else {
            charCodes[cIdx] = 32;
            fgBg[cIdx] = packFgBg(gMid, ramp.groundBg);
          }
        }
      }
    }
  }

  // PASS 2: Back-to-front (North -> South) 2.5D Props, Shadows, Trees, Walls, Buildings
  for (let ly = 0; ly < S; ly++) {
    const wy = wy0 + ly;
    for (let lx = 0; lx < S; lx++) {
      const wx = wx0 + lx;
      const tIdx = ly * S + lx;
      const kName = TILE_KINDS[chunk.kind[tIdx]!] ?? 'ground';
      const biomeId = BIOME_ORDER[chunk.biome[tIdx]!] ?? 'plains';
      const thHash = hash2D(macro.seed ^ 0x811c, wx, wy);
      const cellX0 = lx * tw;
      const cellY0 = ly * th;

      // Building tiles (exterior roof or walls/doors/windows)
      const bId = chunk.buildingMap.get(tIdx);
      const isRoof = (chunk.flags[tIdx]! & FLAG_ROOF) !== 0;
      if (bId) {
        const bf = buildingById.get(bId);
        if (bf) {
          const styleId = findBuildingStyle(macro, bf.x0, bf.y0, biomeId);
          const st = STRUCTURE_STYLES[styleId];
          const relX = wx - bf.x0;
          const relY = wy - bf.y0;
          const isSouthFacade = relY === bf.h - 1;
          const isNorthBorder = relY === 0;
          const isWestBorder = relX === 0;
          const isEastBorder = relX === bf.w - 1;
          const isDoor = wx === bf.doorX && wy === bf.doorY;
          const isWin = kName === 'window';

          if (isRoof && !isSouthFacade) {
            // Pitched 2.5D roof: NW lit half vs SE shaded half + central ridge + chimney
            const nwLit = relY < Math.floor(bf.h / 2) || relX < Math.floor(bf.w / 2);
            const isRidgeRow = relY === Math.floor((bf.h - 1) / 2);
            const isChimney = relX === bf.w - 3 && relY === 1;

            for (let sy = 0; sy < th; sy++) {
              for (let sx = 0; sx < tw; sx++) {
                const gx = cellX0 + sx;
                const gy = cellY0 + sy;
                const cIdx = gy * cellW + gx;
                if (isChimney && sx >= 1 && sx <= tw - 2 && sy <= th - 2) {
                  charCodes[cIdx] = (sy === 0 ? '▀' : '▓').charCodeAt(0);
                  fgBg[cIdx] = packFgBg(7, 8);
                  cellFlags[cIdx]! |= CELL_FLAG_TALL;
                  if (sy === 0 && sx === 1) {
                    smokeAnchors.push({ gx: wx0 * tw + gx, gy: wy0 * th + gy });
                  }
                } else if (isRidgeRow && sy === Math.floor(th / 2)) {
                  charCodes[cIdx] = '═'.charCodeAt(0);
                  fgBg[cIdx] = packFgBg(st.roofTrimFg, st.roofLitBg);
                } else {
                  const rHash = hash2D(thHash, sx, sy);
                  const rCh = st.roofGlyphs[rHash % st.roofGlyphs.length]!;
                  const rFg = nwLit ? st.roofLitFg : st.roofShadeFg;
                  const rBg = nwLit ? st.roofLitBg : st.roofShadeBg;
                  charCodes[cIdx] = rCh.charCodeAt(0);
                  fgBg[cIdx] = packFgBg(rFg, rBg);
                }
                if (isNorthBorder) cellFlags[cIdx]! |= CELL_FLAG_TALL;
              }
            }
            if (isEastBorder || isSouthFacade) {
              stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0, tw, th, 2);
            }
            continue;
          }

          // South facade (doors, glowing windows, awnings, masonry/timber)
          stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0, tw, th, 2);
          const isAwningSpot =
            (bf.kind === 'shop' || bf.kind === 'inn') &&
            isSouthFacade &&
            !isDoor &&
            relX >= 1 &&
            relX <= bf.w - 2;
          const isSignTile = isSouthFacade && wx === bf.doorX + 1 && relX < bf.w - 1;
          const signTag =
            bf.kind === 'inn'
              ? 'INN'
              : bf.kind === 'smithy'
                ? 'FORGE'
                : bf.kind === 'shop'
                  ? 'SHOP'
                  : bf.kind === 'alchemist'
                    ? 'ALCH'
                    : bf.kind === 'temple'
                      ? 'SHRINE'
                      : bf.kind === 'guild'
                        ? 'GUILD'
                        : bf.kind === 'keep'
                          ? 'KEEP'
                          : '';

          for (let sy = 0; sy < th; sy++) {
            for (let sx = 0; sx < tw; sx++) {
              const gx = cellX0 + sx;
              const gy = cellY0 + sy;
              const cIdx = gy * cellW + gx;
              const fHash = hash2D(thHash, sx, sy);

              if (isDoor && sx >= 0 && sx < tw) {
                if (sy === 0) {
                  charCodes[cIdx] = '▄'.charCodeAt(0);
                  fgBg[cIdx] = packFgBg(st.roofShadeFg, st.wallFaceBg);
                } else if (sx === 0 || sx === tw - 1) {
                  charCodes[cIdx] = '│'.charCodeAt(0);
                  fgBg[cIdx] = packFgBg(st.doorFg, 0);
                } else {
                  charCodes[cIdx] = (sy === Math.floor(th / 2) ? '•' : '▒').charCodeAt(0);
                  fgBg[cIdx] = packFgBg(st.doorFg, st.doorBg);
                }
              } else if (isAwningSpot && sy === 0) {
                const awCol = st.awningColors[(sx + relX) % 2]!;
                charCodes[cIdx] = '▄'.charCodeAt(0);
                fgBg[cIdx] = packFgBg(awCol, st.wallFaceBg);
              } else if (isSignTile && signTag.length > 0 && sy === 1 && sx < signTag.length) {
                charCodes[cIdx] = signTag.charCodeAt(sx);
                fgBg[cIdx] = packFgBg(14, 0);
              } else if (isWin && sx >= 1 && sx <= tw - 2 && sy >= 1 && sy <= th - 2) {
                charCodes[cIdx] = '■'.charCodeAt(0);
                fgBg[cIdx] = packFgBg(st.windowLitFg, st.windowLitBg);
                if (sx === 1 && sy === 1) {
                  cellFlags[cIdx]! |= CELL_FLAG_FIRE; // warm lantern glow at night
                  fireList.push(cIdx);
                }
              } else if (sy === 0 && !isWestBorder && !isEastBorder) {
                charCodes[cIdx] = '▀'.charCodeAt(0);
                fgBg[cIdx] = packFgBg(st.roofShadeFg, st.wallFaceBg);
              } else {
                const faceCh = st.wallFaceGlyphs[fHash % st.wallFaceGlyphs.length]!;
                charCodes[cIdx] = faceCh.charCodeAt(0);
                fgBg[cIdx] = packFgBg(st.wallFaceFg, st.wallFaceBg);
              }
            }
          }
          continue;
        }
      }

      // Outer settlement / stone walls (2.5D top rim + masonry front + shadow)
      if (kName === 'wall') {
        const styleId = findBuildingStyle(macro, wx, wy, biomeId);
        const st = STRUCTURE_STYLES[styleId];
        const southTile = resolveTileAt(macro, chunks, chunk, wx, wy + 1);
        const southIsWall = southTile?.kindName === 'wall';
        stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0, tw, th, 2);
        for (let sy = 0; sy < th; sy++) {
          for (let sx = 0; sx < tw; sx++) {
            const gx = cellX0 + sx;
            const gy = cellY0 + sy;
            const cIdx = gy * cellW + gx;
            const mh = hash2D(thHash, sx, sy);
            if (sy === 0) {
              const rimCh = sx % 2 === 0 ? '▀' : st.wallRimGlyphs[mh % st.wallRimGlyphs.length]!;
              charCodes[cIdx] = rimCh.charCodeAt(0);
              fgBg[cIdx] = packFgBg(st.wallTopFg, st.wallTopBg);
              cellFlags[cIdx]! |= CELL_FLAG_TALL;
            } else if (!southIsWall && sy >= Math.floor(th / 2)) {
              const mossy = mh / 4294967296 < st.mossChance;
              const fCh = mossy ? '♣' : st.wallFaceGlyphs[mh % st.wallFaceGlyphs.length]!;
              charCodes[cIdx] = fCh.charCodeAt(0);
              fgBg[cIdx] = packFgBg(mossy ? 2 : st.wallFaceFg, st.wallFaceBg);
            } else {
              const fCh = mh % 5 === 0 ? '▒' : '▓';
              charCodes[cIdx] = fCh.charCodeAt(0);
              fgBg[cIdx] = packFgBg(st.wallFaceFg, st.wallTopBg);
              if (!southIsWall) cellFlags[cIdx]! |= CELL_FLAG_TALL;
            }
          }
        }
        continue;
      }

      // Trees (overhanging canopy 2-3 rows above trunk base + 2-cell SE shadow)
      if (kName === 'tree') {
        const flavor = pickTreeFlavor(biomeId, thHash);
        const master = getTreeMaster(flavor, thHash % 4, biomeId);
        const scaled = scaleSpriteTemplate(master, tw, th, thHash);
        const drawX = cellX0 + Math.floor((tw - scaled.w) / 2);
        const drawY = cellY0 + th - scaled.h;
        stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + 1, tw - 1, th - 1, 2);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, drawX, drawY, scaled, true, scaled.h - 2);
        continue;
      }

      // Giant trees (3x3 trunk tiles + canopy tiles)
      if (kName === 'giant_trunk') {
        stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0, tw, th, 3);
        for (let sy = 0; sy < th; sy++) {
          for (let sx = 0; sx < tw; sx++) {
            const gx = cellX0 + sx;
            const gy = cellY0 + sy;
            const cIdx = gy * cellW + gx;
            const bh = hash2D(thHash, sx, sy);
            const barkCh = bh % 3 === 0 ? '║' : bh % 3 === 1 ? '▓' : '█';
            charCodes[cIdx] = barkCh.charCodeAt(0);
            fgBg[cIdx] = packFgBg(sx === 0 ? 14 : 6, 0);
            if (sy < th - 1) cellFlags[cIdx]! |= CELL_FLAG_TALL;
          }
        }
        continue;
      }

      if (kName === 'giant_canopy') {
        for (let sy = 0; sy < th; sy++) {
          for (let sx = 0; sx < tw; sx++) {
            const gx = cellX0 + sx;
            const gy = cellY0 + sy;
            const cIdx = gy * cellW + gx;
            const lh = hash2D(thHash ^ 0x31, sx, sy);
            if (lh % 5 === 0) continue; // airy gaps
            const lCh = ['♣', '♠', '▓', '▒'][lh % 4]!;
            charCodes[cIdx] = lCh.charCodeAt(0);
            fgBg[cIdx] = packFgBg(sx + sy < tw ? 10 : 2, 0);
            cellFlags[cIdx]! |= CELL_FLAG_TALL;
          }
        }
        continue;
      }

      // Boulders
      if (kName === 'boulder') {
        const master = getBoulderMaster(thHash % 4, biomeId);
        const scaled = scaleSpriteTemplate(master, tw, th, thHash);
        stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + 1, tw, th - 1, 1);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        continue;
      }

      // Shrubs/bushes on ground accent tiles ('*' / 'o' / '♀')
      if (kName === 'ground' && (chunk.glyph[tIdx] === 'o' || chunk.glyph[tIdx] === '♀')) {
        const master = getBushMaster(thHash % 4, biomeId);
        const scaled = scaleSpriteTemplate(master, tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        continue;
      }

      // Campfires, Wells, Fountains, Signposts, Chests, Dungeon entrances, Crates, Gravestones
      if (kName === 'campfire') {
        const master = getCampfireMaster(0);
        const scaled = scaleSpriteTemplate(master, tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        for (let sy = 0; sy < th; sy++) {
          for (let sx = 0; sx < tw; sx++) {
            const cIdx = (cellY0 + sy) * cellW + (cellX0 + sx);
            cellFlags[cIdx]! |= CELL_FLAG_FIRE;
            fireList.push(cIdx);
          }
        }
        continue;
      }

      if (kName === 'well' || kName === 'fountain') {
        const styleId = findBuildingStyle(macro, wx, wy, biomeId);
        const master = kName === 'fountain' ? getFountainMaster(0) : getWellMaster(styleId);
        const scaled = scaleSpriteTemplate(master, tw, th, thHash);
        stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0, tw, th, 1);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        if (kName === 'fountain') {
          for (let sy = 0; sy < th; sy++) {
            for (let sx = 0; sx < tw; sx++) {
              const cIdx = (cellY0 + sy) * cellW + (cellX0 + sx);
              cellFlags[cIdx]! |= CELL_FLAG_FOUNTAIN;
              fountainList.push(cIdx);
            }
          }
        }
        continue;
      }

      if (kName === 'signpost') {
        const scaled = scaleSpriteTemplate(getSignpostMaster(), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        continue;
      }

      if (kName === 'chest_closed' || kName === 'chest_open') {
        const scaled = scaleSpriteTemplate(getChestMaster(kName === 'chest_open'), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        continue;
      }

      if (kName === 'crate') {
        const scaled = scaleSpriteTemplate(getFurnitureMaster('crate'), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        continue;
      }

      if (kName === 'gravestone') {
        const scaled = scaleSpriteTemplate(getFurnitureMaster('gravestone'), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
        continue;
      }

      if (kName === 'dungeon_entrance') {
        stampCastShadow(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0, tw, th, 2);
        for (let sy = 0; sy < th; sy++) {
          for (let sx = 0; sx < tw; sx++) {
            const cIdx = (cellY0 + sy) * cellW + (cellX0 + sx);
            const isArch = sy === 0 || sx === 0 || sx === tw - 1;
            charCodes[cIdx] = (isArch ? '▓' : sy === Math.floor(th / 2) && sx === Math.floor(tw / 2) ? 'Ω' : '░').charCodeAt(0);
            fgBg[cIdx] = packFgBg(isArch ? 7 : chunk.fg[tIdx]!, isArch ? 8 : 0);
          }
        }
      }
    }
  }

  return {
    key: `${chunk.cx},${chunk.cy}@${scaleId}`,
    scaleId,
    tw,
    th,
    widthTiles: S,
    heightTiles: S,
    cellW,
    cellH,
    charCodes,
    fgBg,
    cellFlags,
    waterIndices: Uint32Array.from(waterList),
    fireIndices: Uint32Array.from(fireList),
    fountainIndices: Uint32Array.from(fountainList),
    smokeAnchors,
    byteSize: N * 4 + (waterList.length + fireList.length + fountainList.length) * 4,
    lastUsedFrame: frameStamp,
  };
}

export function bakeDungeonFloor(
  df: DungeonFloorData,
  scaleId: TileScaleId,
  tw: number,
  th: number,
  frameStamp = 0
): BakedVisualGrid {
  const cellW = df.width * tw;
  const cellH = df.height * th;
  const N = cellW * cellH;
  const charCodes = new Uint16Array(N);
  const fgBg = new Uint8Array(N);
  const cellFlags = new Uint8Array(N);
  const waterList: number[] = [];
  const fireList: number[] = [];
  const pal = getDungeonThemePalette(df.theme);
  const styleId = resolveDungeonStyle(df.theme);
  const st = STRUCTURE_STYLES[styleId];
  const seed = df.dungeonId.length * 919 + df.floorIndex * 131;

  if (tw === 1 && th === 1) {
    for (let i = 0; i < df.width * df.height; i++) {
      const kName = TILE_KINDS[df.kind[i]!] ?? 'wall';
      charCodes[i] = df.glyph[i]!.charCodeAt(0);
      fgBg[i] = packFgBg(df.fg[i]!, df.bg[i]!);
      if (kName === 'water') {
        cellFlags[i]! |= CELL_FLAG_WATER;
        waterList.push(i);
      } else if (kName === 'lava') {
        cellFlags[i]! |= CELL_FLAG_FIRE;
        fireList.push(i);
      }
    }
    return {
      key: `d:${df.dungeonId}:${df.floorIndex}@1x1`,
      scaleId,
      tw,
      th,
      widthTiles: df.width,
      heightTiles: df.height,
      cellW,
      cellH,
      charCodes,
      fgBg,
      cellFlags,
      waterIndices: Uint32Array.from(waterList),
      fireIndices: Uint32Array.from(fireList),
      fountainIndices: new Uint32Array(0),
      smokeAnchors: [],
      byteSize: N * 4,
      lastUsedFrame: frameStamp,
    };
  }

  for (let ty = 0; ty < df.height; ty++) {
    for (let tx = 0; tx < df.width; tx++) {
      const idx = ty * df.width + tx;
      const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
      const thHash = hash2D(seed, tx, ty);
      const cellX0 = tx * tw;
      const cellY0 = ty * th;
      const southOpen = ty + 1 < df.height && (TILE_KINDS[df.kind[(ty + 1) * df.width + tx]!] ?? 'wall') !== 'wall';

      // Fill floor base first for props/furniture
      for (let sy = 0; sy < th; sy++) {
        for (let sx = 0; sx < tw; sx++) {
          const cIdx = (cellY0 + sy) * cellW + (cellX0 + sx);
          const fh = hash2D(seed ^ 0x11a, tx * tw + sx, ty * th + sy);
          if (kName === 'water') {
            charCodes[cIdx] = (fh % 2 === 0 ? '≈' : '~').charCodeAt(0);
            fgBg[cIdx] = packFgBg(pal.waterFg, pal.waterBg);
            cellFlags[cIdx]! |= CELL_FLAG_WATER;
            waterList.push(cIdx);
          } else if (kName === 'lava') {
            charCodes[cIdx] = (fh % 2 === 0 ? '≈' : '~').charCodeAt(0);
            fgBg[cIdx] = packFgBg(fh % 3 === 0 ? 14 : 12, 4);
            cellFlags[cIdx]! |= CELL_FLAG_FIRE;
            fireList.push(cIdx);
          } else if (kName === 'chasm') {
            charCodes[cIdx] = (fh % 3 === 0 ? '░' : ' ').charCodeAt(0);
            fgBg[cIdx] = packFgBg(8, 0);
          } else if (kName === 'bridge') {
            const rail = sy === 0 || sy === th - 1;
            charCodes[cIdx] = (rail ? '═' : sx % 2 === 0 ? '│' : '─').charCodeAt(0);
            fgBg[cIdx] = packFgBg(rail ? 14 : 6, 0);
          } else if (kName === 'wall' || kName === 'secret_door') {
            if (southOpen && sy >= Math.floor(th / 2)) {
              const cCh = st.wallFaceGlyphs[fh % st.wallFaceGlyphs.length]!;
              charCodes[cIdx] = cCh.charCodeAt(0);
              fgBg[cIdx] = packFgBg(pal.cliffFg, pal.cliffBg);
            } else {
              const rCh = sy === 0 && !southOpen ? st.wallRimGlyphs[fh % st.wallRimGlyphs.length]! : ['█', '▓', '▒'][fh % 3]!;
              charCodes[cIdx] = rCh.charCodeAt(0);
              fgBg[cIdx] = packFgBg(southOpen && sy < Math.floor(th / 2) ? pal.rimFg : pal.rockFg, pal.rockBg);
              if (southOpen) cellFlags[cIdx]! |= CELL_FLAG_TALL;
            }
          } else {
            const flCh = fh % 7 === 0 ? '.' : fh % 11 === 0 ? ',' : ' ';
            charCodes[cIdx] = flCh.charCodeAt(0);
            fgBg[cIdx] = packFgBg(pal.floorFg, pal.floorBg);
          }
        }
      }

      // Overlay dungeon props/furniture
      if (kName === 'crystal') {
        const scaled = scaleSpriteTemplate(getCrystalMaster(thHash % 3), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
      } else if (kName === 'boulder') {
        const scaled = scaleSpriteTemplate(getBoulderMaster(thHash % 4, 'mountains'), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
      } else if (kName === 'mushroom_glow') {
        const midX = cellX0 + Math.floor(tw / 2);
        const midY = cellY0 + Math.floor(th / 2);
        charCodes[midY * cellW + midX] = '♣'.charCodeAt(0);
        fgBg[midY * cellW + midX] = packFgBg(11, 0);
        if (midX + 1 < cellW) {
          charCodes[midY * cellW + midX + 1] = '•'.charCodeAt(0);
          fgBg[midY * cellW + midX + 1] = packFgBg(13, 0);
        }
      } else if (kName === 'web') {
        for (let i = 0; i < Math.min(tw, th); i++) {
          const idx1 = (cellY0 + i) * cellW + (cellX0 + i);
          charCodes[idx1] = (i % 2 === 0 ? '\\' : '┼').charCodeAt(0);
          fgBg[idx1] = packFgBg(7, 0);
        }
      } else if (kName === 'bones') {
        const mid = (cellY0 + Math.floor(th / 2)) * cellW + (cellX0 + Math.floor(tw / 2));
        charCodes[mid] = '%'.charCodeAt(0);
        fgBg[mid] = packFgBg(15, 0);
      } else if (kName === 'altar' || kName === 'shelf' || kName === 'stairs_up' || kName === 'stairs_down') {
        const scaled = scaleSpriteTemplate(getFurnitureMaster(kName), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
      } else if (kName === 'chest_closed' || kName === 'chest_open') {
        const scaled = scaleSpriteTemplate(getChestMaster(kName === 'chest_open'), tw, th, thHash);
        stampSpriteIntoGrid(charCodes, fgBg, cellFlags, cellW, cellH, cellX0, cellY0 + th - scaled.h, scaled);
      } else if (kName === 'gate_closed' || kName === 'bars') {
        for (let sy = 0; sy < th; sy++) {
          for (let sx = 0; sx < tw; sx++) {
            const cIdx = (cellY0 + sy) * cellW + (cellX0 + sx);
            charCodes[cIdx] = (sx % 2 === 0 ? '║' : '╪').charCodeAt(0);
            fgBg[cIdx] = packFgBg(8, 0);
          }
        }
      } else if (kName === 'lever_off' || kName === 'lever_on') {
        const mid = (cellY0 + Math.floor(th / 2)) * cellW + (cellX0 + Math.floor(tw / 2));
        charCodes[mid] = (kName === 'lever_on' ? '\\' : '/').charCodeAt(0);
        fgBg[mid] = packFgBg(14, 0);
      }
    }
  }

  return {
    key: `d:${df.dungeonId}:${df.floorIndex}@${scaleId}`,
    scaleId,
    tw,
    th,
    widthTiles: df.width,
    heightTiles: df.height,
    cellW,
    cellH,
    charCodes,
    fgBg,
    cellFlags,
    waterIndices: Uint32Array.from(waterList),
    fireIndices: Uint32Array.from(fireList),
    fountainIndices: new Uint32Array(0),
    smokeAnchors: [],
    byteSize: N * 4,
    lastUsedFrame: frameStamp,
  };
}
