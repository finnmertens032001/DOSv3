/**
 * ============================================================================
 * CRYPT OF ECHOES III — 2.5D METATILE CP437 VIEWPORT RENDERER
 * Supports 1x1, 3x3, 4x4 (default), and 6x6 metatile scales across 80x50,
 * 132x50, 120x75 (default, 2x2 HUD), and 160x100 (2x2 HUD) VGA grids.
 *  - Baked static cell chunks via 60 MB LRU VisualCellCache (progressive)
 *  - Smooth cell-stepped camera anchored on player (posX * tw, posY * th)
 *  - No outdoor circular view-radius cutoff; dungeons keep LoS + fog-of-war
 *  - Clean roof-lift revealing full thick-walled furnished building interiors
 *  - Cutaway outline (fg=8, bg=0) for tall overhanging cells south of player
 *  - 2x3 player sprite with bright '^' core + 3-frame directional swing arc
 *  - Multi-cell creatures (2x1..7x5) with walk frames & nearby name plates
 *  - 1.5 Hz animated water, wade ripples, grass collision wake, fire, smoke
 *  - Crisp 1x1 cell-per-tile [TAB] minimap & scale/viewport debug telemetry
 * ============================================================================
 */

import { vgaColorLuminance } from '../../engine/cp437Fonts';
import type { TextCellBuffer } from '../../engine/textMode';
import {
  BIOME_TABLE,
  CRYPT3_DISPLAY_MODES,
  GLYPH_TABLES,
  PLAYER_CONFIG,
  RENDER_SCALE_CONFIG,
  TILE_SCALES,
  WORLD_GEN_PARAMS,
  type Crypt3DisplayModeSpec,
  type TileScaleId,
} from './config';
import {
  FLAG_CANOPY,
  TILE_KINDS,
  TILE_KIND_INDEX,
  type ChunkManager,
} from './chunkGen';
import {
  CELL_FLAG_FIRE,
  CELL_FLAG_FOUNTAIN,
  CELL_FLAG_GRASS,
  CELL_FLAG_SHALLOW,
  CELL_FLAG_TALL,
  CELL_FLAG_WATER,
  VisualCellCache,
  charFromCode,
  type BakedVisualGrid,
} from './metatileBake';
import { hash2D, toCp437DisplayString } from './prng';
import {
  STRUCTURE_STYLES,
  getCampfireMaster,
  getChestMaster,
  getCreatureSprite,
  getFountainMaster,
  getFurnitureMaster,
  getItemSparkleCell,
  getPlayerSprite,
  resolveSettlementStyle,
  scaleSpriteTemplate,
  type SpriteTemplate,
} from './sprites';
import type {
  BuildingFootprint,
  ChunkData,
  DungeonFloorData,
  GameOptions,
  MacroWorldData,
  PlayerState,
  Projectile,
  WeatherType,
  WorldDeltaState,
  WorldEntity,
} from './types';
import { BIOME_ORDER, getMacroBiomeAt, getMacroRealmAt } from './worldMacro';
import type { DerivedCombatStats } from './combat';

export interface RenderPlayState {
  macro: MacroWorldData;
  chunks: ChunkManager;
  dungeonFloor: DungeonFloorData | null;
  player: PlayerState;
  derived: DerivedCombatStats;
  entities: WorldEntity[];
  projectiles: Projectile[];
  delta: WorldDeltaState;
  exploredChunks: Map<string, Set<number>>;
  simTimeSec: number;
  weather: WeatherType;
  options: GameOptions;
  messages: string[];
  showMinimap: boolean;
  showDebug: boolean;
  fps: number;
  bannerText: string;
  grassTrail?: ReadonlyArray<{ x: number; y: number }>;
  visualCache?: VisualCellCache;
  hudBuf?: TextCellBuffer;
  displaySpec?: Crypt3DisplayModeSpec;
}

const standaloneVisualCache = new VisualCellCache();

export function getCellAspect(cols: number, rows: number): number {
  return (4 * rows) / (3 * cols);
}

function stepNightFg(fg: number): number {
  if (fg === 15 || fg === 14) return 7;
  if (fg === 10 || fg === 11 || fg === 12 || fg === 13) return 8;
  if (fg === 9) return 1;
  return 8;
}

function stepNightBg(bg: number): number {
  if (bg === 1) return 0;
  return 0;
}

function drawMeterBar(
  buf: TextCellBuffer,
  x: number,
  y: number,
  label: string,
  cur: number,
  max: number,
  barWidth: number,
  fg: number
): number {
  const ratio = max > 0 ? Math.max(0, Math.min(1, cur / max)) : 0;
  const filled = Math.round(ratio * barWidth);
  buf.text(x, y, `${label}:`, 15, 0);
  let cx = x + label.length + 1;
  for (let i = 0; i < barWidth; i++) {
    buf.put(cx + i, y, i < filled ? '█' : '░', i < filled ? fg : 8, 0);
  }
  cx += barWidth;
  const numStr = `${Math.ceil(cur)}/${max}`;
  buf.text(cx + 1, y, numStr, fg, 0);
  return cx + 2 + numStr.length;
}

function stampSpriteOnViewport(
  buf: TextCellBuffer,
  mapTop: number,
  mapBottom: number,
  vx0: number,
  vy0: number,
  tpl: SpriteTemplate,
  opts?: {
    overrideFg?: number;
    overrideBg?: number;
    darkHalo?: boolean;
  }
): void {
  const cols = buf.mode.cols;
  for (let sy = 0; sy < tpl.h; sy++) {
    const py = vy0 + sy;
    if (py < mapTop || py >= mapBottom) continue;
    for (let sx = 0; sx < tpl.w; sx++) {
      const px = vx0 + sx;
      if (px < 0 || px >= cols) continue;
      const cell = tpl.cells[sy * tpl.w + sx]!;
      if (cell.alpha) continue;
      const fg = opts?.overrideFg !== undefined ? opts.overrideFg : cell.fg;
      const bg = opts?.overrideBg !== undefined ? opts.overrideBg : opts?.darkHalo ? 0 : cell.bg;
      buf.put(px, py, cell.ch, fg, bg);
    }
  }
}

export function renderGameplayScreen(buf: TextCellBuffer, state: RenderPlayState): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const spec = state.displaySpec ?? CRYPT3_DISPLAY_MODES[state.options.displayMode] ?? CRYPT3_DISPLAY_MODES['120x75'];
  const hudTopRows = state.displaySpec ? spec.hudTopRows : rows > 55 ? 2 : 1;
  const hudBottomRows = state.displaySpec ? spec.hudBottomRows : rows > 55 ? 6 : 3;
  const mapTop = hudTopRows;
  const mapBottom = rows - hudBottomRows;
  const mapH = Math.max(10, mapBottom - mapTop);

  const scaleId: TileScaleId = state.options.tileScale ?? RENDER_SCALE_CONFIG.defaultTileScale;
  const scaleSpec = TILE_SCALES[scaleId] ?? TILE_SCALES['4x4'];
  const tw = scaleSpec.tw;
  const th = scaleSpec.th;

  const centerCol = Math.floor(cols / 2);
  const centerRow = mapTop + Math.floor(mapH / 2);
  const aspect = getCellAspect(cols, rows);
  const visColsTiles = Math.max(1, Math.round(cols / tw));
  const visRowsTiles = Math.max(1, Math.round(mapH / th));

  const px = state.player.x;
  const py = state.player.y;
  const pPosX = state.player.posX ?? px + 0.5;
  const pPosY = state.player.posY ?? py + 0.5;
  const camCellX = Math.floor(pPosX * tw);
  const camCellY = Math.floor(pPosY * th);
  const gx0 = camCellX - centerCol;
  const gy0 = camCellY - centerRow;

  const vCache = state.visualCache ?? standaloneVisualCache;
  const syncFallback = !state.visualCache;

  const dayFrac = (state.simTimeSec % PLAYER_CONFIG.dayLengthSimSeconds) / PLAYER_CONFIG.dayLengthSimSeconds;
  const simHours = Math.floor(dayFrac * 24);
  const simMins = Math.floor((dayFrac * 24 - simHours) * 60);
  const isNight = simHours < 6 || simHours >= 20;
  const isDusk = simHours === 6 || simHours === 19;

  const lightRadius = state.derived.lightRadius;
  const waterFrame = Math.floor(state.simTimeSec * RENDER_SCALE_CONFIG.waterAnimHz) % 2 as 0 | 1;
  const fireFrame = Math.floor(state.simTimeSec * RENDER_SCALE_CONFIG.fireAnimHz) % 2 as 0 | 1;
  const windTick = Math.floor(state.simTimeSec * RENDER_SCALE_CONFIG.windAnimHz);
  const sparkleTick = Math.floor(state.simTimeSec * RENDER_SCALE_CONFIG.sparkleAnimHz);

  // Determine active building (roof lift) and canopy cover at player tile
  const S = WORLD_GEN_PARAMS.chunkSize;
  let activeBuildingId: string | null = null;
  let activeBuildingFoot: BuildingFootprint | null = null;
  let activeBuildingStyle = STRUCTURE_STYLES.village;
  let underCanopy = false;
  if (!state.dungeonFloor) {
    const pcx = Math.floor(px / S);
    const pcy = Math.floor(py / S);
    const pChunk = state.chunks.getChunkSync(state.macro, pcx, pcy);
    if (pChunk) {
      const lx = px - pcx * S;
      const ly = py - pcy * S;
      const lIdx = ly * S + lx;
      activeBuildingId = pChunk.buildingMap.get(lIdx) ?? null;
      underCanopy = (pChunk.flags[lIdx]! & FLAG_CANOPY) !== 0;
      if (activeBuildingId) {
        activeBuildingFoot = pChunk.buildings.find((b) => b.id === activeBuildingId) ?? null;
        const sett = state.macro.settlements.find((s) => Math.hypot(s.x - px, s.y - py) <= s.radius + 8);
        const bId = getMacroBiomeAt(state.macro, px, py);
        activeBuildingStyle = STRUCTURE_STYLES[resolveSettlementStyle(sett?.kind ?? 'village', bId)];
      }
    }
  }

  // Visible firelight emitters (tile coords) for warm palette rings
  const fireSources: Array<{ x: number; y: number }> = [];
  const minVisTileX = Math.floor(gx0 / tw) - 1;
  const maxVisTileX = Math.floor((gx0 + cols) / tw) + 1;
  const minVisTileY = Math.floor(gy0 / th) - 1;
  const maxVisTileY = Math.floor((gy0 + mapH) / th) + 1;

  // Grass disturbance points (in global cells)
  const grassDisturbCells: Array<{ cx: number; cy: number }> = [{ cx: camCellX, cy: camCellY }];
  if (state.grassTrail) {
    for (const pt of state.grassTrail) {
      grassDisturbCells.push({ cx: Math.floor((pt.x + 0.5) * tw), cy: Math.floor((pt.y + 0.5) * th) });
    }
  }
  for (const e of state.entities) {
    if (e.alive && Math.abs(e.x - px) <= visColsTiles + 2 && Math.abs(e.y - py) <= visRowsTiles + 2) {
      grassDisturbCells.push({ cx: Math.floor((e.x + 0.5) * tw), cy: Math.floor((e.y + 0.5) * th) });
    }
  }

  const grassFlattened = new Map<number, { ch: string; fg: number; bg: number }>();
  const perturbRadius = Math.max(1, Math.floor(tw * 0.45));

  // Precompute LoS + fog-of-war in tile space for dungeons, and update outdoor explored chunks
  const df = state.dungeonFloor;
  let bakedDungeon: BakedVisualGrid | null = null;
  let dungeonVisibleTiles: Uint8Array | null = null;

  if (df) {
    bakedDungeon = vCache.getBakedDungeonSync(df, scaleId, tw, th);
    dungeonVisibleTiles = new Uint8Array(df.width * df.height);

    const hasDungeonLoS = (tx: number, ty: number): boolean => {
      const dx = tx - px;
      const dy = ty - py;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      if (steps <= 1) return true;
      for (let s = 1; s < steps; s++) {
        const rx = Math.round(px + (dx * s) / steps);
        const ry = Math.round(py + (dy * s) / steps);
        if (rx < 0 || rx >= df.width || ry < 0 || ry >= df.height) return false;
        const rIdx = ry * df.width + rx;
        let blocks = df.blocksSight[rIdx] !== 0;
        if (blocks) {
          const kName = TILE_KINDS[df.kind[rIdx]!] ?? 'wall';
          const dKey = `${df.dungeonId}:${df.floorIndex}:${rx},${ry}`;
          if (
            ((kName === 'door_closed' || kName === 'locked_door') && state.delta.openedDoors.includes(dKey)) ||
            (kName === 'secret_door' && state.delta.solvedSecrets.includes(dKey))
          ) {
            blocks = false;
          }
        }
        if (blocks) return false;
      }
      return true;
    };

    const yLo = Math.max(0, minVisTileY);
    const yHi = Math.min(df.height - 1, maxVisTileY);
    const xLo = Math.max(0, minVisTileX);
    const xHi = Math.min(df.width - 1, maxVisTileX);
    for (let ty = yLo; ty <= yHi; ty++) {
      for (let tx = xLo; tx <= xHi; tx++) {
        const dist = Math.hypot((tx - px) * aspect * (th / tw), ty - py);
        if (dist <= lightRadius && hasDungeonLoS(tx, ty)) {
          const idx = ty * df.width + tx;
          dungeonVisibleTiles[idx] = 1;
          df.explored[idx] = 1;
          const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
          if ((kName === 'hearth' || kName === 'campfire') && fireSources.length < 16) {
            fireSources.push({ x: tx, y: ty });
          }
        }
      }
    }
  } else {
    // Overworld: update exploredChunks around player for [M] world map (no view-radius cutoff on screen!)
    const maxExpR = Math.max(lightRadius, Math.ceil(Math.hypot(visColsTiles / 2, visRowsTiles / 2)));
    for (let ty = Math.max(0, minVisTileY); ty <= Math.min(state.macro.heightTiles - 1, maxVisTileY); ty++) {
      for (let tx = Math.max(0, minVisTileX); tx <= Math.min(state.macro.widthTiles - 1, maxVisTileX); tx++) {
        if (Math.hypot(tx - px, ty - py) <= maxExpR) {
          const cx = Math.floor(tx / S);
          const cy = Math.floor(ty / S);
          const key = `${cx},${cy}`;
          let set = state.exploredChunks.get(key);
          if (!set) {
            set = new Set<number>();
            state.exploredChunks.set(key, set);
          }
          set.add((ty - cy * S) * S + (tx - cx * S));
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // STAGE 1: BLIT BAKED STATIC CELLS + DYNAMIC WEATHER / WATER / FIRE / GRASS
  // -------------------------------------------------------------------------
  const pcx = Math.floor(px / S);
  const pcy = Math.floor(py / S);
  const visibleSmokeAnchors: Array<{ gx: number; gy: number }> = [];

  if (df && bakedDungeon) {
    for (let sy = mapTop; sy < mapBottom; sy++) {
      const gy = gy0 + (sy - mapTop);
      const ty = Math.floor(gy / th);
      for (let sx = 0; sx < cols; sx++) {
        const gx = gx0 + sx;
        const tx = Math.floor(gx / tw);
        if (tx < 0 || tx >= df.width || ty < 0 || ty >= df.height || gx < 0 || gy < 0) {
          buf.put(sx, sy, ' ', 0, 0);
          continue;
        }
        const tIdx = ty * df.width + tx;
        const vis = dungeonVisibleTiles![tIdx] === 1;
        const exp = vis || df.explored[tIdx] === 1;
        if (!exp) {
          buf.put(sx, sy, ' ', 0, 0);
          continue;
        }
        const bIdx = gy * bakedDungeon.cellW + gx;
        let ch = charFromCode(bakedDungeon.charCodes[bIdx]!);
        const packed = bakedDungeon.fgBg[bIdx]!;
        let fg = packed & 15;
        let bg = (packed >> 4) & 15;
        const cFlags = bakedDungeon.cellFlags[bIdx]!;

        if (!vis) {
          fg = 8;
          bg = 0;
        } else {
          if (cFlags & CELL_FLAG_WATER) {
            const ph = (hash2D(11, gx, gy) + waterFrame) % 2;
            ch = GLYPH_TABLES.waterFrames[ph]!;
          } else if (cFlags & CELL_FLAG_FIRE) {
            const ph = (hash2D(19, gx, gy) + fireFrame) % 2;
            ch = GLYPH_TABLES.fireFrames[ph]!;
            fg = ph === 0 ? 12 : 14;
          }
          // Cutaway outline for tall wall south of player
          if (
            (cFlags & CELL_FLAG_TALL) &&
            Math.abs(gx - camCellX) <= Math.max(1, Math.floor(tw * 0.75)) &&
            gy >= camCellY - 1 &&
            gy <= camCellY + th
          ) {
            ch = '·';
            fg = 8;
            bg = 0;
          }
        }
        buf.put(sx, sy, ch, fg, bg);
      }
    }

    // Dynamic dungeon door/chest/lever/trap deltas
    for (let ty = Math.max(0, minVisTileY); ty <= Math.min(df.height - 1, maxVisTileY); ty++) {
      for (let tx = Math.max(0, minVisTileX); tx <= Math.min(df.width - 1, maxVisTileX); tx++) {
        const idx = ty * df.width + tx;
        if (!dungeonVisibleTiles![idx]) continue;
        const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
        const dKey = `${df.dungeonId}:${df.floorIndex}:${tx},${ty}`;
        const sx0 = tx * tw - gx0;
        const sy0 = mapTop + (ty * th - gy0);
        if ((kName === 'door_closed' || kName === 'locked_door') && state.delta.openedDoors.includes(dKey)) {
          buf.fill(Math.max(0, sx0), Math.max(mapTop, sy0), tw, th, '.', 8, 0);
          const cx = sx0 + Math.floor(tw / 2);
          const cy = sy0 + Math.floor(th / 2);
          if (cx >= 0 && cx < cols && cy >= mapTop && cy < mapBottom) {
            buf.put(cx, cy, GLYPH_TABLES.doorOpen, kName === 'locked_door' ? 14 : 6, 0);
          }
        } else if (kName === 'gate_closed' && state.delta.flippedLevers.some((l) => l.startsWith(`${df.dungeonId}:${df.floorIndex}:`))) {
          buf.fill(Math.max(0, sx0), Math.max(mapTop, sy0), tw, th, '.', 10, 0);
        } else if (kName === 'chest_closed' && state.delta.lootedChests.includes(dKey)) {
          const tpl = scaleSpriteTemplate(getChestMaster(true), tw, th, idx);
          stampSpriteOnViewport(buf, mapTop, mapBottom, sx0, sy0 + th - tpl.h, tpl);
        } else if (kName === 'trap_hidden' && state.delta.triggeredTraps.includes(dKey)) {
          const cx = sx0 + Math.floor(tw / 2);
          const cy = sy0 + Math.floor(th / 2);
          if (cx >= 0 && cx < cols && cy >= mapTop && cy < mapBottom) buf.put(cx, cy, '^', 12, 0);
        }
      }
    }
  } else {
    // Overworld chunked cell render (NO circular view-radius cutoff!)
    const chunkCellW = S * tw;
    const chunkCellH = S * th;
    const cxMin = Math.floor(gx0 / chunkCellW);
    const cxMax = Math.floor((gx0 + cols - 1) / chunkCellW);
    const cyMin = Math.floor(gy0 / chunkCellH);
    const cyMax = Math.floor((gy0 + mapH - 1) / chunkCellH);

    // Build chunk lookup for visible chunks
    const chunkGrid = new Map<string, { chunk: ChunkData; baked: BakedVisualGrid | null }>();
    for (let cy = cyMin; cy <= cyMax; cy++) {
      for (let cx = cxMin; cx <= cxMax; cx++) {
        if (cx < 0 || cy < 0 || cx * S >= state.macro.widthTiles || cy * S >= state.macro.heightTiles) continue;
        const ch = state.chunks.requestChunk(state.macro, cx, cy, pcx, pcy);
        if (!ch) continue;
        const baked = syncFallback
          ? vCache.getBakedChunkSync(state.macro, state.chunks, ch, scaleId, tw, th)
          : vCache.requestBakedChunk(state.macro, state.chunks, ch, scaleId, tw, th, pcx, pcy);
        chunkGrid.set(`${cx},${cy}`, { chunk: ch, baked });
        if (baked) {
          for (const anc of baked.smokeAnchors) {
            if (anc.gx >= gx0 && anc.gx < gx0 + cols && anc.gy >= gy0 && anc.gy < gy0 + mapH) {
              visibleSmokeAnchors.push(anc);
            }
          }
          // Scan visible fire cells quickly from fireIndices
          for (let fi = 0; fi < baked.fireIndices.length && fireSources.length < 16; fi++) {
            const cIdx = baked.fireIndices[fi]!;
            const lyCell = Math.floor(cIdx / chunkCellW);
            const lxCell = cIdx - lyCell * chunkCellW;
            const fgx = cx * chunkCellW + lxCell;
            const fgy = cy * chunkCellH + lyCell;
            if (fgx >= gx0 && fgx < gx0 + cols && fgy >= gy0 && fgy < gy0 + mapH) {
              fireSources.push({ x: Math.floor(fgx / tw), y: Math.floor(fgy / th) });
            }
          }
        }
      }
    }

    // Blit baked static cells
    for (let sy = mapTop; sy < mapBottom; sy++) {
      const gy = gy0 + (sy - mapTop);
      const ty = Math.floor(gy / th);
      const cy = Math.floor(ty / S);
      const ly = ty - cy * S;
      const cellLocalY = gy - ty * th;
      const bRowY = ly * th + cellLocalY;

      for (let sx = 0; sx < cols; sx++) {
        const gx = gx0 + sx;
        const tx = Math.floor(gx / tw);
        if (tx < 0 || tx >= state.macro.widthTiles || ty < 0 || ty >= state.macro.heightTiles || gx < 0 || gy < 0) {
          buf.put(sx, sy, ' ', 0, 0);
          continue;
        }
        const cx = Math.floor(tx / S);
        const entry = chunkGrid.get(`${cx},${cy}`);
        if (!entry || !entry.baked) {
          // Chunk/metatile cache still forming — preserve previous cell to prevent blank flicker
          continue;
        }
        const lx = tx - cx * S;
        const cellLocalX = gx - tx * tw;
        const bColX = lx * tw + cellLocalX;
        const bIdx = bRowY * entry.baked.cellW + bColX;
        const tIdx = ly * S + lx;

        let ch = charFromCode(entry.baked.charCodes[bIdx]!);
        const packed = entry.baked.fgBg[bIdx]!;
        let fg = packed & 15;
        let bg = (packed >> 4) & 15;
        const cFlags = entry.baked.cellFlags[bIdx]!;
        const kName = TILE_KINDS[entry.chunk.kind[tIdx]!] ?? 'ground';

        // Animated water (1.5 Hz)
        if (cFlags & CELL_FLAG_WATER) {
          const ph = (hash2D(11, gx, gy) + waterFrame) % 2;
          if (ch === '~' || ch === '≈') {
            ch = GLYPH_TABLES.waterFrames[ph]!;
          }
        } else if (cFlags & CELL_FLAG_GRASS) {
          // Grass collision / parting wake & wind sway
          let minDist = 99;
          let nearDx = 0;
          for (const d of grassDisturbCells) {
            const md = Math.max(Math.abs(gx - d.cx), Math.abs(gy - d.cy));
            if (md < minDist) {
              minDist = md;
              nearDx = gx - d.cx;
            }
          }
          if (minDist <= Math.max(0, perturbRadius - 1)) {
            const thH = hash2D(43, gx, gy);
            ch = GLYPH_TABLES.grassFlattenedPool[thH % GLYPH_TABLES.grassFlattenedPool.length]!;
            fg = 8;
            grassFlattened.set(sy * cols + sx, { ch, fg, bg });
          } else if (minDist <= perturbRadius + 1) {
            ch = nearDx < 0 ? '\\' : nearDx > 0 ? '/' : ',';
            fg = 10;
          } else {
            const wh = hash2D(37, gx, gy);
            if ((wh + windTick) % 9 === 0) {
              ch = ch === '"' ? "'" : ch === ';' ? ',' : ch;
            }
          }
        }

        // Day/night + torch/firelight stepping (no distance cutoff!)
        if (isNight || isDusk || state.weather === 'thunder') {
          const distTiles = Math.hypot((tx - px) * aspect, ty - py);
          const nearTorch = Boolean(state.player.equipped.light) && distTiles <= lightRadius * 0.85;
          if (!nearTorch && (isNight || state.weather === 'thunder')) {
            const bId = BIOME_ORDER[entry.chunk.biome[tIdx]!] ?? 'plains';
            fg = kName === 'ground' ? BIOME_TABLE[bId].nightFg : stepNightFg(fg);
            bg = stepNightBg(bg);
          }
        }

        if (
          fireSources.length > 0 &&
          !(cFlags & CELL_FLAG_FIRE) &&
          kName !== 'lava' &&
          (fg === 8 || fg === 7 || fg === 6 || fg === 2 || fg === 3)
        ) {
          let bestFire = 99;
          for (const fs of fireSources) {
            const fd = Math.hypot((tx - fs.x) * aspect, ty - fs.y);
            if (fd < bestFire) bestFire = fd;
          }
          if (bestFire <= 2.2) fg = 14;
          else if (bestFire <= 4.0) fg = 6;
        }

        // Canopy reveal when player walks under a giant tree canopy
        if (underCanopy && (entry.chunk.flags[tIdx]! & FLAG_CANOPY) !== 0) {
          const dTiles = Math.hypot(tx - px, ty - py);
          if (dTiles <= 2.4) {
            ch = (hash2D(301, gx, gy) % 4 === 0) ? ',' : '.';
            fg = 2;
            bg = 0;
          }
        }

        // Cutaway outline (fg=8, bg=0) for tall overhanging cells around/south of player
        if (
          (cFlags & CELL_FLAG_TALL) &&
          !(activeBuildingId && entry.chunk.buildingMap.get(tIdx) === activeBuildingId) &&
          Math.abs(gx - camCellX) <= Math.max(1, tw) &&
          gy >= camCellY - 1 &&
          gy <= camCellY + th + 1
        ) {
          ch = '·';
          fg = 8;
          bg = 0;
        }

        // Outdoor weather glyph overlay
        if (
          !activeBuildingId &&
          state.options.weatherEnabled &&
          state.weather !== 'clear' &&
          (tx !== px || ty !== py)
        ) {
          const tick = Math.floor(state.simTimeSec * 7);
          const wh = hash2D(9001, gx + tick, gy - tick * 2);
          if (state.weather === 'rain' || state.weather === 'thunder') {
            if (wh % 37 === 0) {
              ch = "'";
              fg = 11;
            }
          } else if (state.weather === 'snow') {
            if (wh % 29 === 0) {
              ch = '*';
              fg = 15;
            }
          } else if (state.weather === 'sandstorm') {
            if (wh % 23 === 0) {
              ch = '~';
              fg = 14;
            }
          } else if (state.weather === 'fog') {
            if (wh % 21 === 0) {
              ch = ':';
              fg = 7;
            }
          }
        }

        buf.put(sx, sy, ch, fg, bg);
      }
    }

    // Animated campfires, fountains & tile deltas (opened doors / looted chests)
    for (let ty = Math.max(0, minVisTileY); ty <= Math.min(state.macro.heightTiles - 1, maxVisTileY); ty++) {
      for (let tx = Math.max(0, minVisTileX); tx <= Math.min(state.macro.widthTiles - 1, maxVisTileX); tx++) {
        const cx = Math.floor(tx / S);
        const cy = Math.floor(ty / S);
        const entry = chunkGrid.get(`${cx},${cy}`);
        if (!entry || !entry.baked) continue;
        const lx = tx - cx * S;
        const ly = ty - cy * S;
        const tIdx = ly * S + lx;
        const kName = TILE_KINDS[entry.chunk.kind[tIdx]!] ?? 'ground';
        const sx0 = tx * tw - gx0;
        const sy0 = mapTop + (ty * th - gy0);

        if (kName === 'campfire' || kName === 'hearth') {
          const tpl = scaleSpriteTemplate(
            kName === 'hearth' ? getFurnitureMaster('hearth', fireFrame) : getCampfireMaster(fireFrame),
            tw,
            th,
            tIdx
          );
          stampSpriteOnViewport(buf, mapTop, mapBottom, sx0, sy0 + th - tpl.h, tpl);
        } else if (kName === 'fountain') {
          const tpl = scaleSpriteTemplate(getFountainMaster(waterFrame), tw, th, tIdx);
          stampSpriteOnViewport(buf, mapTop, mapBottom, sx0, sy0 + th - tpl.h, tpl);
        } else if (kName === 'door_closed') {
          const ovKey = `overworld:${tx},${ty}`;
          if (state.delta.openedDoors.includes(ovKey)) {
            buf.fill(Math.max(0, sx0), Math.max(mapTop, sy0), tw, th, '.', 8, 0);
            const midX = sx0 + Math.floor(tw / 2);
            const midY = sy0 + Math.floor(th / 2);
            if (midX >= 0 && midX < cols && midY >= mapTop && midY < mapBottom) {
              buf.put(midX, midY, GLYPH_TABLES.doorOpen, 6, 0);
            }
          }
        } else if (kName === 'chest_closed') {
          const ovKey = `overworld:${tx},${ty}`;
          if (state.delta.lootedChests.includes(ovKey)) {
            const tpl = scaleSpriteTemplate(getChestMaster(true), tw, th, tIdx);
            stampSpriteOnViewport(buf, mapTop, mapBottom, sx0, sy0 + th - tpl.h, tpl);
          }
        }
      }
    }

    // BUILDING ROOF LIFT: reveal full thick-walled furnished interior with no radius/fog!
    if (activeBuildingId) {
      const bf = activeBuildingFoot;
      const st = activeBuildingStyle;
      const bxLo = bf ? Math.max(0, bf.x0) : Math.max(0, minVisTileX);
      const bxHi = bf ? Math.min(state.macro.widthTiles - 1, bf.x0 + bf.w - 1) : Math.min(state.macro.widthTiles - 1, maxVisTileX);
      const byLo = bf ? Math.max(0, bf.y0) : Math.max(0, minVisTileY);
      const byHi = bf ? Math.min(state.macro.heightTiles - 1, bf.y0 + bf.h - 1) : Math.min(state.macro.heightTiles - 1, maxVisTileY);

      for (let ty = byLo; ty <= byHi; ty++) {
        for (let tx = bxLo; tx <= bxHi; tx++) {
          const cx = Math.floor(tx / S);
          const cy = Math.floor(ty / S);
          const entry = chunkGrid.get(`${cx},${cy}`);
          if (!entry) continue;
          const lx = tx - cx * S;
          const ly = ty - cy * S;
          const tIdx = ly * S + lx;
          if (entry.chunk.buildingMap.get(tIdx) !== activeBuildingId) continue;
          const kName = TILE_KINDS[entry.chunk.kind[tIdx]!] ?? 'floor_wood';
          const sx0 = tx * tw - gx0;
          const sy0 = mapTop + (ty * th - gy0);
          const thHash = hash2D(state.macro.seed ^ 0x551, tx, ty);

          // Floor base first
          for (let cyOff = 0; cyOff < th; cyOff++) {
            const pyCell = sy0 + cyOff;
            if (pyCell < mapTop || pyCell >= mapBottom) continue;
            for (let cxOff = 0; cxOff < tw; cxOff++) {
              const pxCell = sx0 + cxOff;
              if (pxCell < 0 || pxCell >= cols) continue;
              const chH = hash2D(991, tx * tw + cxOff, ty * th + cyOff);
              if (kName === 'carpet') {
                const edge = cxOff === 0 || cyOff === 0;
                buf.put(pxCell, pyCell, edge ? '═' : '░', st.carpetFg, st.carpetBg);
              } else if (kName === 'floor_stone') {
                buf.put(pxCell, pyCell, chH % 6 === 0 ? '.' : ' ', st.floorStoneFg, st.floorBg);
              } else if (kName === 'wall') {
                const rim = cyOff === 0;
                const wCh = rim ? st.wallRimGlyphs[chH % st.wallRimGlyphs.length]! : st.wallFaceGlyphs[chH % st.wallFaceGlyphs.length]!;
                buf.put(pxCell, pyCell, wCh, rim ? st.wallTopFg : st.wallFaceFg, rim ? st.wallTopBg : st.wallFaceBg);
              } else if (kName === 'window') {
                const mid = cyOff === Math.floor(th / 2) || (tw >= 3 && cxOff >= 1 && cxOff <= tw - 2 && cyOff > 0 && cyOff < th - 1);
                buf.put(pxCell, pyCell, mid ? '▒' : '▓', mid ? st.windowLitFg : st.wallFaceFg, mid ? st.windowLitBg : st.wallFaceBg);
              } else if (kName === 'bars') {
                buf.put(pxCell, pyCell, cxOff % 2 === 0 ? '║' : '╪', 8, 0);
              } else {
                const plank = tw >= 3 && cyOff % 2 === 0 ? '─' : chH % 9 === 0 ? '.' : ' ';
                buf.put(pxCell, pyCell, plank, st.floorWoodFg, st.floorBg);
              }
            }
          }

          // Furniture on tile
          if (kName === 'door_closed' && !state.delta.openedDoors.includes(`overworld:${tx},${ty}`)) {
            const cxM = sx0 + Math.floor(tw / 2);
            const cyM = sy0 + Math.floor(th / 2);
            if (cxM >= 0 && cxM < cols && cyM >= mapTop && cyM < mapBottom) {
              buf.put(cxM, cyM, '+', st.doorFg, st.doorBg);
            }
          } else if (
            kName === 'bed' ||
            kName === 'table' ||
            kName === 'chair' ||
            kName === 'barrel' ||
            kName === 'crate' ||
            kName === 'shelf' ||
            kName === 'cauldron' ||
            kName === 'plant' ||
            kName === 'hearth' ||
            kName === 'anvil' ||
            kName === 'altar' ||
            kName === 'board' ||
            kName === 'counter'
          ) {
            const tpl = scaleSpriteTemplate(
              getFurnitureMaster(kName, kName === 'hearth' || kName === 'cauldron' ? fireFrame : 0),
              tw,
              th,
              thHash
            );
            stampSpriteOnViewport(buf, mapTop, mapBottom, sx0, sy0 + th - tpl.h, tpl);
          } else if (kName === 'chest_closed' || kName === 'chest_open') {
            const looted = state.delta.lootedChests.includes(`overworld:${tx},${ty}`);
            const tpl = scaleSpriteTemplate(getChestMaster(looted || kName === 'chest_open'), tw, th, thHash);
            stampSpriteOnViewport(buf, mapTop, mapBottom, sx0, sy0 + th - tpl.h, tpl);
          }
        }
      }
    }

    // Chimney smoke drifting NE
    const smokeTick = Math.floor(state.simTimeSec * 2.2);
    for (const anc of visibleSmokeAnchors) {
      for (let p = 0; p < 3; p++) {
        const drift = (smokeTick + p) % 4;
        const sx = anc.gx - gx0 + drift;
        const sy = mapTop + (anc.gy - gy0) - drift;
        if (sx >= 0 && sx < cols && sy >= mapTop && sy < mapBottom) {
          buf.put(sx, sy, drift === 0 ? '°' : drift === 1 ? '·' : '░', drift < 2 ? 7 : 8, 0);
        }
      }
    }

    // Player wade ripples in shallows/ford
    const pChunkEntry = chunkGrid.get(`${pcx},${pcy}`);
    if (pChunkEntry) {
      const pTileIdx = (py - pcy * S) * S + (px - pcx * S);
      const pKind = TILE_KINDS[pChunkEntry.chunk.kind[pTileIdx]!] ?? 'ground';
      if (pKind === 'shallows' || pKind === 'ford') {
        const rRad = (Math.floor(state.simTimeSec * 2.5) % 2) + 1;
        for (let rdy = -rRad; rdy <= rRad; rdy++) {
          for (let rdx = -rRad; rdx <= rRad; rdx++) {
            const distR = Math.abs(rdx) + Math.abs(rdy);
            if (distR === rRad || distR === rRad + 1) {
              const rx = centerCol + rdx;
              const ry = centerRow + rdy;
              if (rx >= 0 && rx < cols && ry >= mapTop && ry < mapBottom) {
                buf.put(rx, ry, rRad === 1 ? '○' : '~', 11, 3);
              }
            }
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // STAGE 2: GROUND LOOT (sparkle), PROJECTILES (trailing), CREATURES + PLATES
  // -------------------------------------------------------------------------
  const locKey = df ? `${df.dungeonId}:${df.floorIndex}` : 'overworld';
  for (const gl of state.delta.groundLoot) {
    if (gl.locationKey !== locKey) continue;
    if (df && !dungeonVisibleTiles?.[gl.y * df.width + gl.x]) continue;
    const sx = Math.floor((gl.x + 0.5) * tw) - gx0;
    const sy = mapTop + Math.floor((gl.y + 0.5) * th) - gy0;
    if (sx < 0 || sx >= cols || sy < mapTop || sy >= mapBottom) continue;
    const baseCh = gl.gold ? '$' : gl.item?.glyph ?? '*';
    const baseFg = gl.gold ? 14 : gl.item?.fg ?? 15;
    const sp = getItemSparkleCell(baseFg, baseCh, sparkleTick + gl.x + gl.y);
    buf.put(sx, sy, sp.ch, sp.fg, 0);
    if (tw >= 3 && sx + 1 < cols && (sparkleTick + gl.x) % 2 === 0) {
      buf.put(sx + 1, sy, '·', 14, 0);
    }
  }

  // Projectiles + trailing cells
  for (const p of state.projectiles) {
    const pxCell = Math.floor((p.x + 0.5) * tw) - gx0;
    const pyCell = mapTop + Math.floor((p.y + 0.5) * th) - gy0;
    if (pxCell >= 0 && pxCell < cols && pyCell >= mapTop && pyCell < mapBottom) {
      buf.put(pxCell, pyCell, p.glyph, p.fg, 0);
    }
    const tx1 = pxCell - Math.sign(p.dx);
    const ty1 = pyCell - Math.sign(p.dy);
    if (tx1 >= 0 && tx1 < cols && ty1 >= mapTop && ty1 < mapBottom) {
      buf.put(tx1, ty1, '·', p.fg === 15 ? 7 : 3, 0);
    }
  }

  // Depth-sorted visible creatures & NPCs
  const visEntities = state.entities
    .filter((e) => {
      if (!e.alive) return false;
      if (df && !dungeonVisibleTiles?.[e.y * df.width + e.x]) return false;
      return Math.abs(e.x - px) <= Math.ceil(visColsTiles / 2) + 3 && Math.abs(e.y - py) <= Math.ceil(visRowsTiles / 2) + 3;
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const namePlates: Array<{ sx: number; sy: number; text: string; fg: number }> = [];
  for (const e of visEntities) {
    const eCellX = Math.floor((e.x + 0.5) * tw) - gx0;
    const eCellY = mapTop + Math.floor((e.y + 0.5) * th) - gy0;
    const walkFrame = ((Math.floor(state.simTimeSec * 4) + e.x + e.y) % 2) as 0 | 1;
    const tpl = getCreatureSprite(e.kind, e.name, e.npcRole, e.hostile, e.fg, walkFrame, tw, th, e.glyph);
    const x0 = eCellX - Math.floor(tpl.w / 2);
    const y0 = eCellY - tpl.originY;
    const overrideFg = e.hitFlashTimer > 0 ? 15 : e.telegraphTimer > 0 ? 14 : undefined;
    const overrideBg = e.hitFlashTimer > 0 || e.telegraphTimer > 0 ? 4 : undefined;
    stampSpriteOnViewport(buf, mapTop, mapBottom, x0, y0, tpl, {
      overrideFg,
      overrideBg,
      darkHalo: tw >= 3,
    });

    const distToPlayer = Math.hypot(e.x - px, e.y - py);
    if (tw >= 3 && (distToPlayer <= 3.5 || (e.kind === 'boss' && distToPlayer <= 7))) {
      const label = e.name.slice(0, 14);
      namePlates.push({
        sx: eCellX - Math.floor(label.length / 2),
        sy: y0 - 1,
        text: label,
        fg: e.hostile ? 12 : e.kind === 'boss' ? 14 : 15,
      });
    }
  }

  for (const np of namePlates) {
    if (np.sy < mapTop || np.sy >= mapBottom) continue;
    for (let i = 0; i < np.text.length; i++) {
      const nx = np.sx + i;
      if (nx >= 0 && nx < cols) {
        buf.put(nx, np.sy, np.text[i]!, np.fg, 0);
      }
    }
  }

  // -------------------------------------------------------------------------
  // STAGE 3: PLAYER SPRITE (2x3 @ 4x4, centered '^' core, dark margin, swing)
  // -------------------------------------------------------------------------
  const pWalkFrame = ((camCellX + camCellY) % 2) as 0 | 1;
  const pTpl = getPlayerSprite(state.player.colorVga, pWalkFrame, tw, th);
  const coreIdx = pTpl.cells.findIndex((c) => c.ch === '^');
  const coreRelX = coreIdx >= 0 ? coreIdx % pTpl.w : Math.floor(pTpl.w / 2);
  const coreRelY = coreIdx >= 0 ? Math.floor(coreIdx / pTpl.w) : Math.floor(pTpl.h / 2);
  const pOriginX = centerCol - coreRelX;
  const pOriginY = centerRow - coreRelY;

  // 1-cell dark margin directly behind player body when metatile >= 3x3
  if (tw >= 3) {
    for (let dy = -1; dy <= pTpl.h; dy++) {
      const my = pOriginY + dy;
      if (my < mapTop || my >= mapBottom) continue;
      for (let dx = -1; dx <= pTpl.w; dx++) {
        const mx = pOriginX + dx;
        if (mx < 0 || mx >= cols) continue;
        if (dx === -1 || dx === pTpl.w || dy === -1 || dy === pTpl.h) {
          const existing = buf.chars[my * cols + mx];
          if (existing === ' ' || existing === '.' || existing === ',' || existing === '"') {
            buf.put(mx, my, existing, 8, 0);
          }
        }
      }
    }
  }

  stampSpriteOnViewport(buf, mapTop, mapBottom, pOriginX, pOriginY, pTpl, { darkHalo: true });
  // Guarantee bright '^' core at exact viewport center
  buf.put(centerCol, centerRow, GLYPH_TABLES.player, state.player.colorVga, 0);

  // 2-3 frame directional combat swing arc
  if (state.player.swingAnimTimer > 0) {
    const sdx = state.player.swingDirX;
    const sdy = state.player.swingDirY;
    const norm = Math.max(0, Math.min(1, state.player.swingAnimTimer / 0.18));
    const frame = norm > 0.66 ? 0 : norm > 0.33 ? 1 : 2;
    if (tw === 1 && th === 1) {
      const fx = centerCol + sdx;
      const fy = centerRow + sdy;
      if (fx >= 0 && fx < cols && fy >= mapTop && fy < mapBottom) {
        const swingCh = sdx !== 0 && sdy === 0 ? '|' : sdy !== 0 && sdx === 0 ? '-' : '/';
        buf.put(fx, fy, swingCh, frame === 1 ? 14 : 15, 0);
      }
    } else {
      const reach = Math.max(2, Math.floor(tw * 0.85));
      const perpX = -sdy;
      const perpY = sdx;
      const arcOffsets = frame === 0 ? [-1, 0] : frame === 1 ? [-1, 0, 1] : [0, 1];
      for (const aOff of arcOffsets) {
        const ax = centerCol + sdx * reach + perpX * aOff;
        const ay = centerRow + sdy * reach + perpY * aOff;
        if (ax >= 0 && ax < cols && ay >= mapTop && ay < mapBottom) {
          const glyph = sdx !== 0 && sdy === 0 ? (aOff === 0 ? ')' : aOff < 0 ? '/' : '\\') : sdy !== 0 && sdx === 0 ? (aOff === 0 ? '-' : '/') : '*';
          buf.put(ax, ay, glyph, frame === 1 ? 15 : 14, 0);
        }
      }
    }
  }

  // Optional [TAB] Corner Minimap (1 cell per tile or 2x2 tiles at HUGE)
  if (state.showMinimap) {
    drawCornerMinimap(buf, state, cols, mapTop, scaleId);
  }

  // Render Top/Bottom HUD + Debug Telemetry onto hudBuf (2x2 scaled UI) or buf (1x1)
  const hudTarget = state.hudBuf ?? buf;
  renderGameplayHud(hudTarget, state, visColsTiles, visRowsTiles);

  if (state.options.monochromeCheck) {
    applyMonochromePreview(buf);
    if (state.hudBuf) applyMonochromePreview(state.hudBuf);
  }
}

export function renderGameplayHud(
  buf: TextCellBuffer,
  state: RenderPlayState,
  visColsTiles: number,
  visRowsTiles: number
): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const px = state.player.x;
  const py = state.player.y;
  const scaleId: TileScaleId = state.options.tileScale ?? RENDER_SCALE_CONFIG.defaultTileScale;
  const vCache = state.visualCache ?? standaloneVisualCache;

  const dayFrac = (state.simTimeSec % PLAYER_CONFIG.dayLengthSimSeconds) / PLAYER_CONFIG.dayLengthSimSeconds;
  const simHours = Math.floor(dayFrac * 24);
  const simMins = Math.floor((dayFrac * 24 - simHours) * 60);

  // TOP HUD LINE (row 0)
  const biomeId = getMacroBiomeAt(state.macro, px, py);
  const realm = getMacroRealmAt(state.macro, px, py);
  const nearSett = state.macro.settlements.find((s) => Math.hypot(s.x - px, s.y - py) <= s.radius + 3);
  const locName = state.dungeonFloor
    ? `${state.macro.dungeons.find((d) => d.id === state.dungeonFloor!.dungeonId)?.name ?? 'DUNGEON'} F${state.dungeonFloor.floorIndex + 1}`
    : nearSett
      ? `${nearSett.name.toUpperCase()} (${nearSett.kind.toUpperCase()})`
      : BIOME_TABLE[biomeId].name;
  const realmName = realm ? realm.name.toUpperCase() : 'OPEN SEA';
  const compass =
    state.player.facingY < 0
      ? 'N'
      : state.player.facingY > 0
        ? 'S'
        : state.player.facingX > 0
          ? 'E'
          : 'W';
  const timeStr = `${String(simHours).padStart(2, '0')}:${String(simMins).padStart(2, '0')}`;
  const wGlyph = GLYPH_TABLES.weather[state.weather];
  const formingTag = state.chunks.getQueueLength() > 0 || vCache.getQueueLength() > 0 ? ' [FORMING]' : '';

  buf.fill(0, 0, cols, 1, ' ', 15, 1);
  const topLeft = ` ${locName} | ${realmName}${formingTag}`;
  const topRight = `[${compass}] ${timeStr} ${wGlyph} ${scaleId} `;
  buf.text(0, 0, topLeft.slice(0, Math.max(8, cols - topRight.length - 1)), 15, 1);
  buf.text(Math.max(0, cols - topRight.length), 0, topRight, 14, 1);

  // BOTTOM BLOCK (rows - 3 .. rows - 1): bars + 2 message lines
  const barW = cols < 70 ? 6 : 10;
  buf.fill(0, rows - 3, cols, 3, ' ', 7, 0);
  let bx = 1;
  bx = drawMeterBar(buf, bx, rows - 3, 'HP', state.player.hp, state.derived.maxHp, barW, 12);
  bx = drawMeterBar(buf, bx, rows - 3, 'EP', state.player.ep, state.derived.maxEp, Math.max(5, barW - 2), 11);
  if (cols >= 68) {
    bx = drawMeterBar(buf, bx, rows - 3, 'FD', state.player.food, 100, 6, 14);
  }
  const rightMeta = cols < 70
    ? `LV${state.player.level} ${state.player.gold}g [I][C][V][H]`
    : `LV${state.player.level} ${state.player.gold}g [I][C][J][M][V][H]`;
  if (cols - rightMeta.length - 1 > bx) {
    buf.text(cols - rightMeta.length - 1, rows - 3, rightMeta, 7, 0);
  }

  const m1 = state.bannerText || state.messages[state.messages.length - 2] || '';
  const m2 = state.messages[state.messages.length - 1] || '';
  buf.text(1, rows - 2, toCp437DisplayString(m1).slice(0, cols - 2), state.bannerText ? 14 : 7, 0);
  buf.text(1, rows - 1, toCp437DisplayString(m2).slice(0, cols - 2), 15, 0);

  // Hidden Debug Overlay
  if (state.showDebug) {
    const dx = 1;
    const dy = 2;
    const dw = Math.min(48, cols - 2);
    buf.fill(dx, dy, dw, 9, ' ', 15, 1);
    buf.box(dx, dy, dw, 9, { fg: 14, bg: 1, title: 'DEBUG TELEMETRY' });
    buf.text(dx + 2, dy + 2, `FPS:${Math.round(state.fps)} SCALE:${scaleId} VIS:${visColsTiles}x${visRowsTiles}`, 15, 1);
    buf.text(dx + 2, dy + 3, `CHUNKS:${state.chunks.getLoadedCount()} BAKED:${vCache.getLoadedCount()} ENT:${state.entities.length}`, 15, 1);
    buf.text(
      dx + 2,
      dy + 4,
      `CACHE:${(vCache.totalBytes / 1048576).toFixed(1)}MB Q:${state.chunks.getQueueLength()}+${vCache.getQueueLength()}`,
      15,
      1
    );
    buf.text(dx + 2, dy + 5, `SEED:${state.macro.seed} POS:(${px},${py})`, 14, 1);
    buf.text(dx + 2, dy + 6, `BIOME:${biomeId} MODE:${state.options.displayMode}`, 11, 1);
  }
}

function drawCornerMinimap(
  buf: TextCellBuffer,
  state: RenderPlayState,
  cols: number,
  mapTop: number,
  _scaleId: TileScaleId
): void {
  const mw = cols >= 140 ? 27 : 21;
  const mh = cols >= 140 ? 15 : 11;
  const stepTiles = state.options.displayMode === '160x100' ? 2 : 1;
  const x0 = cols - mw - 1;
  const y0 = mapTop + 1;
  buf.box(x0, y0, mw, mh, { fg: 15, bg: 0, title: 'MINIMAP' });
  const halfW = Math.floor((mw - 2) / 2);
  const halfH = Math.floor((mh - 2) / 2);
  const S = WORLD_GEN_PARAMS.chunkSize;

  for (let dy = -halfH; dy <= halfH; dy++) {
    for (let dx = -halfW; dx <= halfW; dx++) {
      const wx = state.player.x + dx * stepTiles;
      const wy = state.player.y + dy * stepTiles;
      const sx = x0 + 1 + halfW + dx;
      const sy = y0 + 1 + halfH + dy;
      if (dx === 0 && dy === 0) {
        buf.put(sx, sy, '^', state.player.colorVga, 0);
        continue;
      }
      if (state.dungeonFloor) {
        const df = state.dungeonFloor;
        if (wx >= 0 && wx < df.width && wy >= 0 && wy < df.height && df.explored[wy * df.width + wx]) {
          buf.put(sx, sy, df.walkable[wy * df.width + wx] ? '.' : '#', 7, 0);
        } else {
          buf.put(sx, sy, ' ', 0, 0);
        }
      } else {
        const cx = Math.floor(wx / S);
        const cy = Math.floor(wy / S);
        const ch = state.chunks.getChunkSync(state.macro, cx, cy);
        if (ch && wx >= 0 && wy >= 0 && wx < state.macro.widthTiles && wy < state.macro.heightTiles) {
          const lx = wx - cx * S;
          const ly = wy - cy * S;
          const k = ch.kind[ly * S + lx]!;
          if (k === TILE_KIND_INDEX['water'] || k === TILE_KIND_INDEX['deep_water']) {
            buf.put(sx, sy, '~', 9, 1);
          } else if (k === TILE_KIND_INDEX['shallows'] || k === TILE_KIND_INDEX['ford']) {
            buf.put(sx, sy, '~', 11, 3);
          } else if (k === TILE_KIND_INDEX['road'] || k === TILE_KIND_INDEX['bridge']) {
            buf.put(sx, sy, '=', 14, 0);
          } else if (k === TILE_KIND_INDEX['wall']) {
            buf.put(sx, sy, '■', 15, 0);
          } else {
            buf.put(sx, sy, ch.glyph[ly * S + lx]!, ch.fg[ly * S + lx]!, 0);
          }
        } else {
          const bId = getMacroBiomeAt(state.macro, wx, wy);
          const bDef = BIOME_TABLE[bId];
          buf.put(sx, sy, bDef.previewGlyph, bDef.previewFg, 0);
        }
      }
    }
  }
}

export function applyMonochromePreview(buf: TextCellBuffer): void {
  const n = buf.chars.length;
  for (let i = 0; i < n; i++) {
    const fL = vgaColorLuminance(buf.fgs[i]!);
    const bL = vgaColorLuminance(buf.bgs[i]!);
    buf.fgs[i] = fL > 190 ? 15 : fL > 110 ? 7 : fL > 40 ? 8 : 0;
    buf.bgs[i] = bL > 150 ? 7 : bL > 60 ? 8 : 0;
  }
}
