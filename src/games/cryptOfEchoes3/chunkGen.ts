/**
 * ============================================================================
 * CRYPT OF ECHOES III — ON-DEMAND 64x64 CHUNK GENERATOR & 40 MB LRU CACHE
 * Generates deterministic fine terrain, coastlines, creeks, bridges/fords,
 * roads, giant trees (3x3/4x4 trunk + canopy), settlements with buildings,
 * signposts, and dungeon entrances from MacroWorldData + seed.
 * ============================================================================
 */

import { BIOME_TABLE, GLYPH_TABLES, WORLD_GEN_PARAMS, type BiomeId } from './config';
import { generateBuildingInterior } from './interiors';
import { clamp, fbm2D, hash2D, hash2DFloat, mulberry32 } from './prng';
import { resolveStructureStyle } from './stamps';
import type {
  BuildingFootprint,
  ChunkData,
  ChunkStampInstance,
  DungeonFloorData,
  MacroWorldData,
  SettlementInfo,
  StampKind,
  StructureStyleId,
  TileKind,
  WorldDeltaState,
} from './types';
import { BIOME_ORDER, sampleMacroBilinear } from './worldMacro';

export const TILE_KINDS: readonly TileKind[] = [
  'deep_water',
  'water',
  'shallows',
  'sand',
  'ground',
  'road',
  'bridge',
  'ford',
  'tree',
  'giant_trunk',
  'giant_canopy',
  'boulder',
  'cliff',
  'lava',
  'wall',
  'window',
  'door_closed',
  'door_open',
  'locked_door',
  'secret_door',
  'floor_wood',
  'floor_stone',
  'carpet',
  'fence',
  'crop',
  'hearth',
  'bed',
  'table',
  'chair',
  'barrel',
  'crate',
  'shelf',
  'cauldron',
  'plant',
  'anvil',
  'altar',
  'board',
  'counter',
  'well',
  'fountain',
  'signpost',
  'gravestone',
  'campfire',
  'stairs_up',
  'stairs_down',
  'chest_closed',
  'chest_open',
  'chasm',
  'trap_hidden',
  'trap_revealed',
  'lever_off',
  'lever_on',
  'gate_closed',
  'gate_open',
  'bars',
  'crystal',
  'mushroom_glow',
  'web',
  'bones',
  'dungeon_entrance',
];

export const TILE_KIND_INDEX: Record<TileKind, number> = Object.fromEntries(
  TILE_KINDS.map((k, i) => [k, i])
) as Record<TileKind, number>;

export const FLAG_WALKABLE = 1 << 0;
export const FLAG_BLOCKS_SIGHT = 1 << 1;
export const FLAG_CANOPY = 1 << 2;
export const FLAG_INDOOR = 1 << 3;
export const FLAG_ROOF = 1 << 4;

/**
 * Shared tile-walkability predicate used by player swept-hitbox movement,
 * NPC/monster AI, and projectile stepping. Deep water & water are impassable;
 * shallows, bridges, and fords are walkable.
 */
export function isOverworldTileWalkable(
  macro: MacroWorldData,
  chunks: ChunkManager,
  wx: number,
  wy: number
): boolean {
  if (wx < 0 || wx >= macro.widthTiles || wy < 0 || wy >= macro.heightTiles) return false;
  const S = WORLD_GEN_PARAMS.chunkSize;
  const cx = Math.floor(wx / S);
  const cy = Math.floor(wy / S);
  const ch = chunks.getChunkSync(macro, cx, cy);
  if (!ch) return false;
  const lx = wx - cx * S;
  const ly = wy - cy * S;
  const idx = ly * S + lx;
  const kName = TILE_KINDS[ch.kind[idx]!] ?? 'ground';
  if (kName === 'deep_water' || kName === 'water') return false;
  return (ch.flags[idx]! & FLAG_WALKABLE) !== 0;
}

export function isDungeonTileWalkable(
  df: DungeonFloorData,
  delta: WorldDeltaState,
  wx: number,
  wy: number
): boolean {
  if (wx < 0 || wx >= df.width || wy < 0 || wy >= df.height) return false;
  const idx = wy * df.width + wx;
  const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
  if (kName === 'deep_water' || kName === 'water') return false;
  if (df.walkable[idx]) return true;
  const dKey = `${df.dungeonId}:${df.floorIndex}:${wx},${wy}`;
  if ((kName === 'door_closed' || kName === 'locked_door') && delta.openedDoors.includes(dKey)) return true;
  if (
    kName === 'gate_closed' &&
    delta.flippedLevers.some((lk) => lk.startsWith(`${df.dungeonId}:${df.floorIndex}:`))
  ) {
    return true;
  }
  if (kName === 'secret_door' && delta.solvedSecrets.includes(dKey)) return true;
  return false;
}

export class ChunkManager {
  private cache = new Map<string, ChunkData>();
  private queue: Array<{ cx: number; cy: number; key: string; dist: number }> = [];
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

  public getChunkSync(macro: MacroWorldData, cx: number, cy: number): ChunkData | null {
    if (
      cx < 0 ||
      cy < 0 ||
      cx * WORLD_GEN_PARAMS.chunkSize >= macro.widthTiles ||
      cy * WORLD_GEN_PARAMS.chunkSize >= macro.heightTiles
    ) {
      return null;
    }
    const key = `${cx},${cy}`;
    const hit = this.cache.get(key);
    if (hit) {
      hit.lastUsedFrame = ++this.frameCounter;
      return hit;
    }
    const chunk = generateChunk(macro, cx, cy, ++this.frameCounter);
    this.insertChunk(key, chunk);
    return chunk;
  }

  public requestChunk(macro: MacroWorldData, cx: number, cy: number, playerCx: number, playerCy: number): ChunkData | null {
    if (
      cx < 0 ||
      cy < 0 ||
      cx * WORLD_GEN_PARAMS.chunkSize >= macro.widthTiles ||
      cy * WORLD_GEN_PARAMS.chunkSize >= macro.heightTiles
    ) {
      return null;
    }
    const key = `${cx},${cy}`;
    const hit = this.cache.get(key);
    if (hit) {
      hit.lastUsedFrame = ++this.frameCounter;
      return hit;
    }
    if (!this.queuedKeys.has(key)) {
      this.queuedKeys.add(key);
      this.queue.push({
        cx,
        cy,
        key,
        dist: Math.hypot(cx - playerCx, cy - playerCy),
      });
    }
    return null;
  }

  /**
   * Generates nearest queued chunks incrementally within a tight time budget
   * so rendering stays locked at 60 fps and never blanks the screen.
   */
  public stepQueue(macro: MacroWorldData, budgetMs = 4.5, playerCx = 0, playerCy = 0): number {
    if (this.queue.length === 0) return 0;
    for (const q of this.queue) {
      q.dist = Math.hypot(q.cx - playerCx, q.cy - playerCy);
    }
    this.queue.sort((a, b) => a.dist - b.dist);

    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let built = 0;
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.queuedKeys.delete(next.key);
      if (!this.cache.has(next.key)) {
        const chunk = generateChunk(macro, next.cx, next.cy, ++this.frameCounter);
        this.insertChunk(next.key, chunk);
        built++;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (built >= 1 && now - start >= budgetMs) break;
    }
    return built;
  }

  private insertChunk(key: string, chunk: ChunkData): void {
    this.cache.set(key, chunk);
    this.totalBytes += chunk.byteSize;
    while (this.totalBytes > WORLD_GEN_PARAMS.chunkCacheMaxBytes && this.cache.size > 9) {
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

export function generateChunk(
  macro: MacroWorldData,
  cx: number,
  cy: number,
  frameStamp = 0
): ChunkData {
  const S = WORLD_GEN_PARAMS.chunkSize;
  const N = S * S;
  const x0 = cx * S;
  const y0 = cy * S;

  const biomeArr = new Uint8Array(N);
  const kind = new Uint8Array(N);
  const glyph = new Array<string>(N).fill(' ');
  const fg = new Uint8Array(N);
  const bg = new Uint8Array(N);
  const flags = new Uint8Array(N);
  const buildingMap = new Map<number, string>();
  const buildings: BuildingFootprint[] = [];
  const signposts = new Map<number, string>();
  const dungeonLinks = new Map<number, string>();
  const stamps: ChunkStampInstance[] = [];
  const occupiedTreeMask = new Uint8Array(N);

  const pushStamp = (
    id: string,
    sKind: StampKind,
    wx: number,
    wy: number,
    variant: number,
    style: StructureStyleId,
    label?: string
  ) => {
    stamps.push({ id, kind: sKind, wx, wy, variant, style, label });
  };

  const setTile = (
    lx: number,
    ly: number,
    tKind: TileKind,
    ch: string,
    fgCol: number,
    bgCol: number,
    walkable: boolean,
    blocksSight: boolean,
    extraFlags = 0
  ) => {
    if (lx < 0 || lx >= S || ly < 0 || ly >= S) return;
    const idx = ly * S + lx;
    kind[idx] = TILE_KIND_INDEX[tKind];
    glyph[idx] = ch;
    fg[idx] = fgCol & 15;
    bg[idx] = bgCol & 15;
    let fl = extraFlags;
    if (walkable) fl |= FLAG_WALKABLE;
    if (blocksSight) fl |= FLAG_BLOCKS_SIGHT;
    flags[idx] = fl;
  };

  // Nearby settlements & dungeons overlapping or adjacent to this chunk
  const nearbySetts = macro.settlements.filter(
    (s) =>
      s.x + s.radius + 8 >= x0 &&
      s.x - s.radius - 8 < x0 + S &&
      s.y + s.radius + 8 >= y0 &&
      s.y - s.radius - 8 < y0 + S
  );

  const nearbyDungeons = macro.dungeons.filter(
    (d) => d.x >= x0 - 3 && d.x < x0 + S + 3 && d.y >= y0 - 3 && d.y < y0 + S + 3
  );

  // Pass 1: Base terrain, biomes, rivers/creeks, roads, flora
  for (let ly = 0; ly < S; ly++) {
    const wy = y0 + ly;
    const my = clamp(Math.floor(wy / macro.sampleStep), 0, macro.mh - 1);
    for (let lx = 0; lx < S; lx++) {
      const wx = x0 + lx;
      const mx = clamp(Math.floor(wx / macro.sampleStep), 0, macro.mw - 1);
      const mIdx = my * macro.mw + mx;

      const bIdx = macro.biome[mIdx] ?? 0;
      const bId: BiomeId = BIOME_ORDER[bIdx] ?? 'plains';
      const bDef = BIOME_TABLE[bId];
      biomeArr[ly * S + lx] = bIdx;

      const fineNoise = fbm2D(macro.seed ^ 0x3311, wx * 0.08, wy * 0.08, 2);
      const elev = sampleMacroBilinear(macro, macro.elevation, wx, wy) + (fineNoise - 0.5) * 0.03;
      const h = hash2DFloat(macro.seed ^ 0x7171, wx, wy);
      const h2 = hash2D(macro.seed ^ 0x9292, wx, wy);

      // Check macro road or river
      const roadVal = macro.roadMask[mIdx] ?? 0;
      const riverVal = macro.riverFlow[mIdx] ?? 0;
      const isMacroRiver = riverVal >= WORLD_GEN_PARAMS.riverFlowThreshold;
      const creekNoise = Math.abs(fbm2D(macro.seed ^ 0x4488, wx * 0.055, wy * 0.055, 2) - 0.5);
      const isRiverLine =
        (isMacroRiver && ((wx + wy) % macro.sampleStep <= 2 || creekNoise < 0.04)) ||
        (riverVal >= 6 && creekNoise < 0.022);

      // Settlement flattening
      let inSett = false;
      for (const s of nearbySetts) {
        if (Math.hypot(wx - s.x, wy - s.y) <= s.radius) {
          inSett = true;
          break;
        }
      }

      if (elev <= macro.seaLevel - 0.12 && !inSett) {
        const ch = h2 % 2 === 0 ? '≈' : '~';
        setTile(lx, ly, 'deep_water', ch, 9, 1, false, false);
        continue;
      }
      if (elev <= macro.seaLevel && !inSett) {
        if (roadVal > 0 && Math.abs((wx % 8) - 4) <= 1 && Math.abs((wy % 8) - 4) <= 1) {
          setTile(lx, ly, 'bridge', GLYPH_TABLES.bridgeH, 6, 1, true, false);
        } else if (elev > macro.seaLevel - 0.025) {
          setTile(lx, ly, 'shallows', '~', 11, 1, true, false);
        } else {
          setTile(lx, ly, 'water', h2 % 2 === 0 ? '~' : '≈', 11, 1, false, false);
        }
        continue;
      }

      if (isRiverLine && !inSett) {
        if (roadVal > 0) {
          setTile(lx, ly, 'bridge', GLYPH_TABLES.bridgeH, 6, 0, true, false);
        } else {
          setTile(lx, ly, 'shallows', '~', 11, 1, true, false);
        }
        continue;
      }

      // Roads (thin 2-tile path across macro sample)
      if (roadVal > 0 && Math.abs((wx % 8) - 4) <= 1 && Math.abs((wy % 8) - 4) <= 1) {
        setTile(lx, ly, 'road', GLYPH_TABLES.road, 6, 0, true, false);
        continue;
      }

      // Ground glyph from stable tile hash (dense dual-green meadow layering)
      const groundCh = bDef.groundGlyphs[h2 % bDef.groundGlyphs.length] ?? '.';
      let groundFg = bDef.dayFg;
      if (
        bId === 'plains' ||
        bId === 'forest' ||
        bId === 'dense_forest' ||
        bId === 'giant_tree_forest'
      ) {
        if ((groundCh === '"' || groundCh === 'v' || groundCh === ';' || groundCh === "'") && h2 % 2 === 0) {
          groundFg = 10; // lush bright green blades layered over deep green turf
        }
      } else if (bId === 'jungle' && (groundCh === ',' || groundCh === '.') && h2 % 3 === 0) {
        groundFg = 2; // shadowed undergrowth depth
      }
      setTile(lx, ly, 'ground', groundCh, groundFg, bDef.dayBg, true, false);

      if (inSett) continue; // Settlement pass places roads & buildings cleanly

      // Mountains & Volcanic cliffs/lava
      if (bId === 'mountains') {
        if (elev > macro.seaLevel + 0.42 && h < 0.3) {
          setTile(lx, ly, 'cliff', '▲', 15, 0, false, true);
        } else if (h < 0.16) {
          setTile(lx, ly, 'cliff', '▲', 7, 0, false, true);
        } else if (h < 0.23) {
          setTile(lx, ly, 'boulder', 'O', 7, 0, false, false);
        }
        continue;
      }

      if (bId === 'volcanic') {
        if (creekNoise < 0.035 && h < 0.6) {
          setTile(lx, ly, 'lava', '≈', 12, 4, false, false);
        } else if (h < 0.14) {
          setTile(lx, ly, 'cliff', '▲', 4, 0, false, true);
        }
        continue;
      }

      // Flora, trees & rocks by biome
      const treeChance =
        bId === 'dense_forest'
          ? 0.22
          : bId === 'jungle'
            ? 0.2
            : bId === 'forest' || bId === 'magical_forest'
              ? 0.14
              : bId === 'taiga'
                ? 0.12
                : bId === 'giant_tree_forest'
                  ? 0.08
                  : bId === 'swamp'
                    ? 0.09
                    : bId === 'savanna' || bId === 'plains'
                      ? 0.025
                      : bId === 'desert' || bId === 'coast'
                        ? 0.015
                        : 0.02;

      if (h < treeChance && bDef.treeGlyphs.length > 0) {
        const treeCh = bDef.treeGlyphs[h2 % bDef.treeGlyphs.length]!;
        setTile(lx, ly, 'tree', treeCh, bDef.treeFg, 0, false, true);

        // Attach spaced multi-cell ASCII tree/flora stamp anchored on trunk (wx, wy)
        let tooClose = false;
        for (let oy = -3; oy <= 3 && !tooClose; oy++) {
          for (let ox = -4; ox <= 4; ox++) {
            const nx = lx + ox;
            const ny = ly + oy;
            if (nx >= 0 && nx < S && ny >= 0 && ny < S && occupiedTreeMask[ny * S + nx]) {
              tooClose = true;
              break;
            }
          }
        }
        if (!tooClose) {
          occupiedTreeMask[ly * S + lx] = 1;
          const sStyle = resolveStructureStyle(undefined, bId);
          let tStampKind: StampKind = 'tree_oak';
          if (bId === 'taiga') tStampKind = 'tree_pine';
          else if (bId === 'desert') tStampKind = h2 % 4 === 0 ? 'tree_dead' : 'cactus';
          else if (bId === 'coast' || bId === 'jungle') tStampKind = h2 % 3 === 0 ? 'tree_palm' : 'tree_oak';
          else if (bId === 'swamp' || bId === 'cursed' || bId === 'tundra' || bId === 'frozen_plains') {
            tStampKind = 'tree_dead';
          } else if (bId === 'magical_forest') tStampKind = 'tree_magic';
          else if (bId === 'plains' || bId === 'savanna') tStampKind = h2 % 3 === 0 ? 'tree_birch' : 'tree_oak';
          else if (bId === 'forest' || bId === 'dense_forest' || bId === 'giant_tree_forest') {
            tStampKind = h2 % 5 === 0 ? 'tree_birch' : h2 % 4 === 0 ? 'tree_pine' : 'tree_oak';
          }
          pushStamp(`t_${wx}_${wy}`, tStampKind, wx, wy, h2, sStyle);
        } else if (h2 % 7 === 0) {
          const sStyle = resolveStructureStyle(undefined, bId);
          pushStamp(
            `st_${wx}_${wy}`,
            bId === 'swamp' ? 'reeds' : h2 % 2 === 0 ? 'stump' : 'bush',
            wx,
            wy,
            h2,
            sStyle
          );
        }
      } else if (h > 0.96 && bDef.accentGlyphs.length > 0) {
        const acc = bDef.accentGlyphs[h2 % bDef.accentGlyphs.length]!;
        const solidAcc = acc === 'O' || acc === '▲' || acc === 'Ψ';
        setTile(
          lx,
          ly,
          solidAcc ? 'boulder' : 'ground',
          acc,
          bDef.accentFg,
          0,
          !solidAcc,
          false
        );
        if (h > 0.985) {
          const sStyle = resolveStructureStyle(undefined, bId);
          const propKind: StampKind =
            solidAcc
              ? bId === 'desert'
                ? 'cactus'
                : 'rock'
              : bId === 'swamp'
                ? 'reeds'
                : bId === 'magical_forest' || bId === 'dense_forest'
                  ? 'mushroom'
                  : bId === 'cursed'
                    ? 'grave'
                    : h2 % 5 === 0
                      ? 'log'
                      : h2 % 3 === 0
                        ? 'flower_patch'
                        : 'bush';
          pushStamp(`p_${wx}_${wy}`, propKind, wx, wy, h2, sStyle);
        }
      } else if (
        (bId === 'forest' || bId === 'dense_forest' || bId === 'plains') &&
        h > 0.935 &&
        h < 0.938 &&
        !inSett
      ) {
        // Occasional traveler campfire or fallen log along wild forest clearings
        const sStyle = resolveStructureStyle(undefined, bId);
        pushStamp(
          `camp_${wx}_${wy}`,
          h2 % 4 === 0 ? 'campfire' : h2 % 2 === 0 ? 'log' : 'rock',
          wx,
          wy,
          h2,
          sStyle
        );
      } else if (
        roadVal > 0 &&
        Math.abs((wx % 8) - 4) === 0 &&
        Math.abs((wy % 8) - 4) === 0 &&
        h2 % 29 === 0 &&
        !inSett
      ) {
        // Occasional wooden traveler cart along country roads
        const sStyle = resolveStructureStyle(undefined, bId);
        pushStamp(`cart_${wx}_${wy}`, 'cart', wx, wy, h2, sStyle);
      }
    }
  }

  // Pass 1b: 2.5D south-facing cliff skirts directly below mountain/volcanic ridges
  for (let ly = S - 2; ly >= 0; ly--) {
    for (let lx = 0; lx < S; lx++) {
      const idx = ly * S + lx;
      if (kind[idx] !== TILE_KIND_INDEX['cliff']) continue;
      const sIdx = (ly + 1) * S + lx;
      if (kind[sIdx] !== TILE_KIND_INDEX['ground']) continue;
      const th = hash2D(macro.seed ^ 0x5151, x0 + lx, y0 + ly);
      const bId = BIOME_ORDER[biomeArr[idx]!] ?? 'mountains';
      const skirtCh = GLYPH_TABLES.southCliffPool[th % GLYPH_TABLES.southCliffPool.length]!;
      const skirtFg = bId === 'volcanic' ? 4 : 8;
      setTile(lx, ly + 1, 'cliff', skirtCh, skirtFg, 0, false, true);
    }
  }

  // Pass 1c: Multi-cell wooden & stone-pier bridge stamps along bridge runs
  const bridgeDone = new Uint8Array(N);
  const brIdx = TILE_KIND_INDEX['bridge'];
  for (let ly = 0; ly < S; ly++) {
    for (let lx = 0; lx < S; lx++) {
      const idx = ly * S + lx;
      if (kind[idx] !== brIdx || bridgeDone[idx]) continue;
      const hSpan = (lx + 1 < S && kind[idx + 1] === brIdx) || (lx > 0 && kind[idx - 1] === brIdx);
      const vSpan = (ly + 1 < S && kind[(ly + 1) * S + lx] === brIdx) || (ly > 0 && kind[(ly - 1) * S + lx] === brIdx);
      const bId = BIOME_ORDER[biomeArr[idx]!] ?? 'plains';
      const sStyle = resolveStructureStyle(undefined, bId);
      const bh = hash2D(macro.seed ^ 0x7722, x0 + lx, y0 + ly);
      if (hSpan || !vSpan) {
        for (let k = 0; k < 5 && lx + k < S; k++) bridgeDone[ly * S + lx + k] = 1;
        pushStamp(`bh_${x0 + lx}_${y0 + ly}`, 'bridge_h', x0 + lx + 2, y0 + ly, bh, sStyle);
      } else {
        for (let k = 0; k < 3 && ly + k < S; k++) bridgeDone[(ly + k) * S + lx] = 1;
        pushStamp(`bv_${x0 + lx}_${y0 + ly}`, 'bridge_v', x0 + lx, y0 + ly + 1, bh, sStyle);
      }
    }
  }

  // Pass 2: Giant trees (3x3 trunk blocks █ ▓ with canopy ring that hides ground when outside)
  for (let gy = 4; gy < S - 4; gy += 12) {
    for (let gx = 4; gx < S - 4; gx += 12) {
      const idx = gy * S + gx;
      const bId = BIOME_ORDER[biomeArr[idx]!]!;
      if (bId !== 'giant_tree_forest') continue;
      if (hash2DFloat(macro.seed ^ 0x1919, x0 + gx, y0 + gy) > 0.55) continue;

      // 3x3 solid trunk
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ch = (dx + dy) % 2 === 0 ? '█' : '▓';
          setTile(gx + dx, gy + dy, 'giant_trunk', ch, 6, 0, false, true);
        }
      }
      // Canopy ring (walkable underneath, hides ground with canopy glyph until player stands under)
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) continue;
          if (Math.hypot(dx, dy) > 3.3) continue;
          setTile(
            gx + dx,
            gy + dy,
            'giant_canopy',
            (dx + dy) % 2 === 0 ? '♣' : '♠',
            10,
            2,
            true,
            true,
            FLAG_CANOPY
          );
        }
      }
      pushStamp(
        `gt_${x0 + gx}_${y0 + gy}`,
        'tree_giant',
        x0 + gx,
        y0 + gy + 1,
        hash2D(macro.seed, x0 + gx, y0 + gy),
        'village'
      );
    }
  }

  // Pass 3: Settlements, street grids, walls/gates, buildings, wells, docks, signposts
  for (const sett of nearbySetts) {
    stampSettlementIntoChunk(macro, sett, x0, y0, S, setTile, buildingMap, buildings, signposts, pushStamp);
  }

  // Pass 4: Dungeon entrances
  for (const dg of nearbyDungeons) {
    const lx = dg.x - x0;
    const ly = dg.y - y0;
    if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
      const fgCol =
        dg.theme === 'frozen_crypt'
          ? 11
          : dg.theme === 'volcanic_forge'
            ? 12
            : dg.theme === 'fey_grove'
              ? 13
              : 14;
      setTile(lx, ly, 'dungeon_entrance', 'Ω', fgCol, 0, true, false);
      dungeonLinks.set(ly * S + lx, dg.id);
      const dStyle: StructureStyleId =
        dg.theme === 'frozen_crypt'
          ? 'frozen'
          : dg.theme === 'desert_tomb'
            ? 'desert'
            : dg.theme === 'swamp_barrow'
              ? 'swamp'
              : dg.theme === 'fey_grove'
                ? 'fey'
                : dg.theme === 'mine'
                  ? 'mine'
                  : dg.theme === 'cave'
                    ? 'cave'
                    : 'crypt';
      const dStamp: StampKind =
        dg.theme === 'cave' || dg.theme === 'mine' || dg.theme === 'fey_grove'
          ? 'cave_mouth'
          : dg.theme === 'ancient_ruin' || dg.theme === 'sunken_ruin'
            ? 'ruins'
            : 'cave_mouth';
      pushStamp(`dg_${dg.id}`, dStamp, dg.x, dg.y, dg.seed, dStyle);
    }
  }

  return {
    cx,
    cy,
    lastUsedFrame: frameStamp,
    byteSize: WORLD_GEN_PARAMS.chunkBytesEstimate,
    biome: biomeArr,
    kind,
    glyph,
    fg,
    bg,
    flags,
    buildingMap,
    buildings,
    signposts,
    dungeonLinks,
    stamps,
  };
}

function stampSettlementIntoChunk(
  macro: MacroWorldData,
  sett: SettlementInfo,
  x0: number,
  y0: number,
  S: number,
  setTile: (
    lx: number,
    ly: number,
    tKind: TileKind,
    ch: string,
    fgCol: number,
    bgCol: number,
    walkable: boolean,
    blocksSight: boolean,
    extraFlags?: number
  ) => void,
  buildingMap: Map<number, string>,
  buildings: BuildingFootprint[],
  signposts: Map<number, string>,
  pushStamp: (
    id: string,
    sKind: StampKind,
    wx: number,
    wy: number,
    variant: number,
    style: StructureStyleId,
    label?: string
  ) => void
): void {
  const rng = mulberry32(sett.seed);
  const r = sett.radius;
  const mxSett = clamp(Math.floor(sett.x / macro.sampleStep), 0, macro.mw - 1);
  const mySett = clamp(Math.floor(sett.y / macro.sampleStep), 0, macro.mh - 1);
  const settBiome = BIOME_ORDER[macro.biome[mySett * macro.mw + mxSett] ?? 0] ?? 'plains';
  const settStyle = resolveStructureStyle(sett.kind, settBiome);

  // Clear & pave settlement core streets + market square
  for (let wy = sett.y - r; wy <= sett.y + r; wy++) {
    for (let wx = sett.x - r; wx <= sett.x + r; wx++) {
      const dist = Math.hypot(wx - sett.x, wy - sett.y);
      if (dist > r) continue;
      const lx = wx - x0;
      const ly = wy - y0;
      if (lx < 0 || lx >= S || ly < 0 || ly >= S) continue;

      const onCrossRoad = Math.abs(wx - sett.x) <= 1 || Math.abs(wy - sett.y) <= 1;
      const onPlaza = Math.abs(wx - sett.x) <= 3 && Math.abs(wy - sett.y) <= 3;

      if (onPlaza || onCrossRoad) {
        setTile(lx, ly, 'road', '·', 7, 0, true, false);
      } else {
        const gIdx = hash2D(sett.seed, wx, wy);
        const gCh = gIdx % 4 === 0 ? '"' : gIdx % 4 === 1 ? "'" : gIdx % 4 === 2 ? ',' : ';';
        setTile(lx, ly, 'ground', gCh, gIdx % 3 === 0 ? 10 : 2, 0, true, false);
      }
    }
  }

  // City / Castle outer stone walls with masonry facade, corner bastions & gatehouse braziers
  if (sett.kind === 'capital' || sett.kind === 'city' || sett.kind === 'castle' || sett.kind === 'fort') {
    const wr = r - 1;
    for (let wy = sett.y - wr; wy <= sett.y + wr; wy++) {
      for (let wx = sett.x - wr; wx <= sett.x + wr; wx++) {
        const onPerim =
          wx === sett.x - wr ||
          wx === sett.x + wr ||
          wy === sett.y - wr ||
          wy === sett.y + wr;
        if (!onPerim) continue;
        const isGate = Math.abs(wx - sett.x) <= 1 || Math.abs(wy - sett.y) <= 1;
        const lx = wx - x0;
        const ly = wy - y0;
        if (lx < 0 || lx >= S || ly < 0 || ly >= S) continue;
        if (isGate) {
          setTile(lx, ly, 'road', '·', 7, 0, true, false);
        } else {
          const th = hash2D(sett.seed, wx, wy);
          const isSouthWall = wy === sett.y + wr;
          const wallCh = isSouthWall
            ? GLYPH_TABLES.southMasonryPool[th % GLYPH_TABLES.southMasonryPool.length]!
            : (wx + wy) % 2 === 0
              ? '█'
              : '▓';
          const isMossy = isSouthWall && th % 9 === 0;
          setTile(lx, ly, 'wall', isMossy ? '♣' : wallCh, isMossy ? 2 : isSouthWall ? 8 : 7, 0, false, true);
          if (isSouthWall && ly + 1 < S) {
            const skirtCh = GLYPH_TABLES.southMasonryPool[(th + 3) % GLYPH_TABLES.southMasonryPool.length]!;
            setTile(lx, ly + 1, 'wall', skirtCh, 8, 0, false, true);
          }
        }
      }
    }

    // Corner watchtowers + warm gatehouse torches
    const corners = [
      [sett.x - wr, sett.y - wr],
      [sett.x + wr, sett.y - wr],
      [sett.x - wr, sett.y + wr],
      [sett.x + wr, sett.y + wr],
    ];
    for (let ci = 0; ci < corners.length; ci++) {
      const [cx, cy] = corners[ci]!;
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = -1; dx <= 0; dx++) {
          const lx = cx! + dx - x0;
          const ly = cy! + dy - y0;
          if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
            setTile(lx, ly, 'wall', dy === -1 ? '▄' : '▓', 7, 0, false, true);
          }
        }
      }
      if (cx! >= x0 && cx! < x0 + S && cy! >= y0 && cy! < y0 + S) {
        pushStamp(`tw_${sett.id}_${ci}`, 'tower', cx!, cy!, sett.seed + ci, settStyle);
      }
    }
    const torches = [
      [sett.x - 2, sett.y + wr + 1],
      [sett.x + 2, sett.y + wr + 1],
      [sett.x - 2, sett.y - wr - 1],
      [sett.x + 2, sett.y - wr - 1],
    ];
    for (const [tx, ty] of torches) {
      const lx = tx! - x0;
      const ly = ty! - y0;
      if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
        setTile(lx, ly, 'campfire', '*', 14, 0, false, false);
      }
    }
    if (sett.x >= x0 && sett.x < x0 + S && sett.y + wr >= y0 && sett.y + wr < y0 + S) {
      pushStamp(`gt_s_${sett.id}`, 'gate', sett.x, sett.y + wr, sett.seed, settStyle);
    }
  } else if (
    sett.kind === 'village' ||
    sett.kind === 'town' ||
    sett.kind === 'port' ||
    sett.kind === 'watchtower'
  ) {
    // Watchtower / Stone Ruin Overlook beside a reflective pool & brazier
    const twX = sett.x - 5;
    const twY = sett.y - r + 2;
    for (let dy = 0; dy <= 3; dy++) {
      for (let dx = 0; dx < 4; dx++) {
        const lx = twX + dx - x0;
        const ly = twY + dy - y0;
        if (lx < 0 || lx >= S || ly < 0 || ly >= S) continue;
        const th = hash2D(sett.seed ^ 0x4242, twX + dx, twY + dy);
        if (dy === 0) {
          setTile(lx, ly, 'wall', dx % 2 === 0 ? '▀' : '▄', 15, 0, false, true);
        } else if (dy === 1) {
          setTile(lx, ly, 'wall', th % 2 === 0 ? '▓' : '█', 7, 0, false, true);
        } else {
          const mossy = th % 5 === 0;
          const faceCh = mossy
            ? '♣'
            : GLYPH_TABLES.southMasonryPool[th % GLYPH_TABLES.southMasonryPool.length]!;
          setTile(lx, ly, 'wall', faceCh, mossy ? 2 : 8, 0, false, true);
        }
      }
    }
    if (twX + 1 >= x0 && twX + 1 < x0 + S && twY + 2 >= y0 && twY + 2 < y0 + S) {
      pushStamp(`wt_${sett.id}`, 'tower', twX + 1, twY + 2, sett.seed, settStyle);
    }
    // Warm brazier on tower terrace + reflective pool south of tower
    {
      const bx = twX + 4 - x0;
      const by = twY + 2 - y0;
      if (bx >= 0 && bx < S && by >= 0 && by < S) {
        setTile(bx, by, 'campfire', '*', 14, 0, false, false);
      }
      for (let py = 4; py <= 5; py++) {
        for (let px = 0; px < 4; px++) {
          const lx = twX + px - x0;
          const ly = twY + py - y0;
          if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
            setTile(lx, ly, 'water', (px + py) % 2 === 0 ? '~' : '≈', 11, 0, false, false);
          }
        }
      }
    }
  }

  // Central well, city fountain, shrine, or campfire
  {
    const lx = sett.x - x0;
    const ly = sett.y - y0;
    if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
      if (sett.kind === 'bandit_camp' || sett.kind === 'caravan_camp') {
        setTile(lx, ly, 'campfire', '*', 12, 0, false, false);
        pushStamp(`cf_${sett.id}`, 'campfire', sett.x, sett.y, sett.seed, settStyle);
      } else if (sett.kind === 'capital' || sett.kind === 'city') {
        setTile(lx, ly, 'fountain', '☼', 11, 0, false, false);
        pushStamp(`fn_${sett.id}`, 'fountain', sett.x, sett.y, sett.seed, settStyle);
      } else if (sett.kind === 'shrine') {
        setTile(lx, ly, 'well', GLYPH_TABLES.well, 11, 0, false, false);
        pushStamp(`sh_${sett.id}`, 'shrine', sett.x, sett.y, sett.seed, settStyle);
      } else if (sett.kind === 'ruin_village') {
        setTile(lx, ly, 'well', GLYPH_TABLES.well, 7, 0, false, false);
        pushStamp(`rn_${sett.id}`, 'ruins', sett.x, sett.y, sett.seed, 'ruins');
      } else {
        setTile(lx, ly, 'well', GLYPH_TABLES.well, 11, 0, false, false);
        pushStamp(`wl_${sett.id}`, 'well', sett.x, sett.y, sett.seed, settStyle);
      }
    }
  }

  // Market stalls & road cart in larger towns/cities
  if (sett.kind === 'capital' || sett.kind === 'city' || sett.kind === 'town') {
    const mx = sett.x - 2;
    const my = sett.y + 3;
    if (mx >= x0 && mx < x0 + S && my >= y0 && my < y0 + S) {
      pushStamp(`ms_${sett.id}`, 'market_stall', mx, my, sett.seed, settStyle);
    }
    const cx = sett.x + 5;
    const cy = sett.y;
    if (cx >= x0 && cx < x0 + S && cy >= y0 && cy < y0 + S) {
      pushStamp(`ct_${sett.id}`, 'cart', cx, cy, sett.seed, settStyle);
    }
  }

  // Signpost near southern approach
  {
    const sx = sett.x + 2;
    const sy = sett.y + r - 2;
    const lx = sx - x0;
    const ly = sy - y0;
    if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
      const nearestOther = macro.settlements
        .filter((o) => o.id !== sett.id)
        .sort((a, b) => Math.hypot(a.x - sett.x, a.y - sett.y) - Math.hypot(b.x - sett.x, b.y - sett.y))[0];
      let signText = `${sett.name.toUpperCase()} (${sett.kind.toUpperCase()})`;
      let shortLabel = sett.name.toUpperCase().slice(0, 12);
      if (nearestOther) {
        const dx = nearestOther.x - sett.x;
        const dy = nearestOther.y - sett.y;
        const dir =
          Math.abs(dx) > Math.abs(dy)
            ? dx > 0
              ? 'EAST'
              : 'WEST'
            : dy > 0
              ? 'SOUTH'
              : 'NORTH';
        const dist = Math.round(Math.hypot(dx, dy));
        signText += ` | ${nearestOther.name.toUpperCase()}: ${dist}m ${dir}`;
        shortLabel = `SIGN: ${dir}`;
      }
      setTile(lx, ly, 'signpost', GLYPH_TABLES.signpost, 14, 0, false, false);
      signposts.set(ly * S + lx, signText);
      pushStamp(`sg_${sett.id}`, 'signpost', sx, sy, 0, settStyle, shortLabel);
    }
  }

  // Place buildings along quadrants facing central street
  type BSpec = {
    kind: BuildingFootprint['kind'];
    name: string;
    dx: number;
    dy: number;
    w: number;
    h: number;
    door: 'south' | 'north' | 'west' | 'east';
  };
  const specs: BSpec[] = [];

  if (sett.kind === 'bandit_camp' || sett.kind === 'caravan_camp') {
    const spots = [
      [-4, -3],
      [3, -3],
      [-4, 3],
      [3, 3],
    ];
    for (let si = 0; si < spots.length; si++) {
      const [dx, dy] = spots[si]!;
      const wx = sett.x + dx!;
      const wy = sett.y + dy!;
      const lx = wx - x0;
      const ly = wy - y0;
      if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
        setTile(lx, ly, 'crate', '■', 6, 0, false, false);
        pushStamp(`tnt_${sett.id}_${si}`, 'tent', wx, wy, sett.seed + si, settStyle);
      }
    }
    return;
  }

  if (sett.hasInn) {
    specs.push({ kind: 'inn', name: `${sett.name} Inn`, dx: -11, dy: -10, w: 9, h: 7, door: 'south' });
  }
  if (sett.hasSmith) {
    specs.push({ kind: 'smithy', name: `${sett.name} Forge`, dx: 3, dy: -10, w: 8, h: 7, door: 'south' });
  } else {
    specs.push({ kind: 'shop', name: `${sett.name} Goods`, dx: 3, dy: -10, w: 8, h: 7, door: 'south' });
  }
  if (sett.hasAlchemist) {
    specs.push({ kind: 'alchemist', name: `${sett.name} Alchemist`, dx: -11, dy: 3, w: 8, h: 7, door: 'north' });
  } else {
    specs.push({ kind: 'house', name: 'Villager Home', dx: -11, dy: 3, w: 8, h: 7, door: 'north' });
  }
  if (sett.kind === 'castle' || sett.kind === 'capital') {
    specs.push({ kind: 'keep', name: `${sett.name} Keep`, dx: 3, dy: 3, w: 12, h: 12, door: 'north' });
  } else if (sett.hasGuild) {
    specs.push({ kind: 'guild', name: `${sett.name} Guildhall`, dx: 3, dy: 3, w: 9, h: 7, door: 'north' });
  } else if (sett.hasTemple) {
    specs.push({ kind: 'temple', name: `${sett.name} Shrine`, dx: 3, dy: 3, w: 9, h: 7, door: 'north' });
  } else {
    specs.push({ kind: 'house', name: 'Cottage', dx: 3, dy: 3, w: 7, h: 6, door: 'north' });
  }

  // Extra houses for bigger settlements
  if (r >= 16) {
    specs.push({ kind: 'house', name: 'Townhouse', dx: -17, dy: -9, w: 5, h: 6, door: 'east' });
    specs.push({ kind: 'shop', name: `${sett.name} Market`, dx: 12, dy: -9, w: 6, h: 6, door: 'west' });
  }

  // Stamp generated buildings into chunk
  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i]!;
    const bx0 = sett.x + sp.dx;
    const by0 = sett.y + sp.dy;
    if (bx0 + sp.w < x0 || bx0 >= x0 + S || by0 + sp.h < y0 || by0 >= y0 + S) continue;

    const gen = generateBuildingInterior(
      sett.seed + i * 131 + Math.floor(rng() * 10),
      sp.kind,
      sp.name,
      bx0,
      by0,
      sp.w,
      sp.h,
      sp.door
    );
    buildings.push(gen.footprint);

    for (let iy = 0; iy < sp.h; iy++) {
      for (let ix = 0; ix < sp.w; ix++) {
        const lx = bx0 + ix - x0;
        const ly = by0 + iy - y0;
        if (lx < 0 || lx >= S || ly < 0 || ly >= S) continue;
        const cell = gen.cells[iy * sp.w + ix]!;
        const isBorder = ix === 0 || ix === sp.w - 1 || iy === 0 || iy === sp.h - 1;
        const extra = FLAG_INDOOR | (!isBorder || cell.kind === 'door_closed' ? FLAG_ROOF : 0);
        setTile(lx, ly, cell.kind, cell.glyph, cell.fg, cell.bg, cell.walkable, cell.blocksSight, extra);
        buildingMap.set(ly * S + lx, gen.footprint.id);
      }
    }
  }

  // Docks & moored boat at port settlements
  if (sett.hasPort) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = r - 1; dy <= r + 3; dy++) {
        const lx = sett.x + dx - x0;
        const ly = sett.y + dy - y0;
        if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
          setTile(lx, ly, 'bridge', '═', 6, 0, true, false);
        }
      }
    }
    if (sett.x >= x0 && sett.x < x0 + S && sett.y + r + 1 >= y0 && sett.y + r + 1 < y0 + S) {
      pushStamp(`dk_${sett.id}`, 'dock', sett.x, sett.y + r + 1, sett.seed, settStyle);
    }
    if (sett.x + 3 >= x0 && sett.x + 3 < x0 + S && sett.y + r + 3 >= y0 && sett.y + r + 3 < y0 + S) {
      pushStamp(`bt_${sett.id}`, 'boat', sett.x + 3, sett.y + r + 3, sett.seed, settStyle);
    }
  }

  // Farm crop rows
  if (sett.kind === 'farm' || sett.kind === 'village' || sett.kind === 'hamlet') {
    for (let fy = sett.y + 5; fy <= sett.y + 9; fy++) {
      for (let fx = sett.x - 10; fx <= sett.x - 4; fx++) {
        const lx = fx - x0;
        const ly = fy - y0;
        if (lx >= 0 && lx < S && ly >= 0 && ly < S) {
          setTile(lx, ly, 'crop', (fx + fy) % 2 === 0 ? '|' : '¦', 14, 0, true, false);
        }
      }
    }
  }
}
