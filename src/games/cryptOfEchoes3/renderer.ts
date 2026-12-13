/**
 * ============================================================================
 * CRYPT OF ECHOES III — TRUE MS-DOS CP437 1x1 VIEWPORT RENDERER
 * Pure 1-tile = 1-character-cell rendering in 132x50 (default), 132x60, or
 * 80x50 IBM VGA 8x8 text mode.
 *  - Pure black (0) background on the entire map (UI windows & selections only)
 *  - Double-line CP437 outer frame with centered embedded header title
 *  - Sparse (10-25%) ground glyphs so 75-90% clean black space makes actors pop
 *  - Animated water, shore foam, river flow arrows, roads, cobblestone, farms
 *  - North-to-south multi-cell ASCII stamps (trees, bridges, signs, fountains)
 *  - Clean roof-lift revealing furnished interiors when stepping inside
 *  - Hue-stepping day/night, weather & torchlight (no glow, blur, or FoW circle)
 *  - 3-row bottom MS-DOS HUD with FRONT: inspection & scrollable Log:
 * ============================================================================
 */

import { vgaColorLuminance } from '../../engine/cp437Fonts';
import type { TextCellBuffer } from '../../engine/textMode';
import { getDungeonThemePalette } from './caves';
import {
  BIOME_TABLE,
  DISPLAY_MODE_DEFAULTS,
  GLYPH_TABLES,
  PLAYER_CONFIG,
  SPARSE_GROUND_STYLES,
  WORLD_GEN_PARAMS,
  stepVgaTone,
  type BiomeId,
} from './config';
import {
  FLAG_CANOPY,
  TILE_KINDS,
  TILE_KIND_INDEX,
  type ChunkManager,
} from './chunkGen';
import { hash2D, hash2DFloat, toCp437DisplayString } from './prng';
import {
  getStampTemplate,
  resolveRoleColor,
  resolveStructureStyle,
} from './stamps';
import type {
  BuildingFootprint,
  ChunkData,
  ChunkStampInstance,
  DungeonFloorData,
  GameOptions,
  MacroWorldData,
  PlayerState,
  Projectile,
  WeatherType,
  WorldDeltaState,
  WorldEntity,
} from './types';
import { BIOME_ORDER, getMacroBiomeAt, getMacroRealmAt, sampleMacroBilinear } from './worldMacro';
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
  logOffset?: number;
  showMinimap: boolean;
  showDebug: boolean;
  fps: number;
  bannerText: string;
}

export function getCellAspect(cols: number, rows: number): number {
  return (4 * rows) / (3 * cols);
}

function getBuildingShortTag(kind: BuildingFootprint['kind']): string {
  switch (kind) {
    case 'inn':
      return 'INN';
    case 'smithy':
      return 'SMITHY';
    case 'alchemist':
      return 'ALCHEMIST';
    case 'shop':
      return 'SHOP';
    case 'temple':
      return 'SHRINE';
    case 'guild':
      return 'GUILD';
    case 'keep':
      return 'KEEP';
    case 'barn':
      return 'BARN';
    case 'warehouse':
      return 'DEPOT';
    default:
      return 'HOME';
  }
}

function formatTime12h(simHours: number, simMins: number): string {
  const ampm = simHours >= 12 ? 'PM' : 'AM';
  const h12 = simHours % 12 === 0 ? 12 : simHours % 12;
  return `${h12}:${String(simMins).padStart(2, '0')} ${ampm}`;
}

function getCompassName(dx: number, dy: number): string {
  if (dy < 0 && dx === 0) return 'NORTH';
  if (dy > 0 && dx === 0) return 'SOUTH';
  if (dx > 0 && dy === 0) return 'EAST';
  if (dx < 0 && dy === 0) return 'WEST';
  if (dy < 0 && dx > 0) return 'NE';
  if (dy < 0 && dx < 0) return 'NW';
  if (dy > 0 && dx > 0) return 'SE';
  if (dy > 0 && dx < 0) return 'SW';
  return 'SOUTH';
}

function describeTileAhead(state: RenderPlayState): string {
  const fx = state.player.x + state.player.facingX;
  const fy = state.player.y + state.player.facingY;

  const ent = state.entities.find((e) => e.alive && e.x === fx && e.y === fy);
  if (ent) return `${ent.name}${ent.hostile ? ' (HOSTILE)' : ''}`;

  const df = state.dungeonFloor;
  if (df) {
    if (fx < 0 || fx >= df.width || fy < 0 || fy >= df.height) return 'SOLID STONE';
    const kName = TILE_KINDS[df.kind[fy * df.width + fx]!] ?? 'wall';
    const dKey = `${df.dungeonId}:${df.floorIndex}:${fx},${fy}`;
    if (kName === 'door_closed' && !state.delta.openedDoors.includes(dKey)) return 'CLOSED DOOR [E]';
    if (kName === 'locked_door' && !state.delta.openedDoors.includes(dKey)) return 'LOCKED DOOR [KEY]';
    if (kName === 'chest_closed' && !state.delta.lootedChests.includes(dKey)) return 'TREASURE CHEST [E]';
    if (kName === 'lever_off' && !state.delta.flippedLevers.includes(dKey)) return 'IRON LEVER [E]';
    if (kName === 'stairs_up') return 'STAIRS UP [E]';
    if (kName === 'stairs_down') return 'STAIRS DOWN [E]';
    if (kName === 'wall') return 'STONE WALL';
    if (kName === 'water') return 'DARK WATER';
    if (kName === 'lava') return 'MOLTEN LAVA';
    if (kName === 'chasm') return 'DEEP CHASM';
    return 'STONE FLOOR';
  }

  if (fx < 0 || fx >= state.macro.widthTiles || fy < 0 || fy >= state.macro.heightTiles) return 'OPEN SEA';
  const S = WORLD_GEN_PARAMS.chunkSize;
  const cx = Math.floor(fx / S);
  const cy = Math.floor(fy / S);
  const ch = state.chunks.getChunkSync(state.macro, cx, cy);
  if (!ch) return 'WILDERNESS';
  const lx = fx - cx * S;
  const ly = fy - cy * S;
  const kName = TILE_KINDS[ch.kind[ly * S + lx]!] ?? 'ground';
  switch (kName) {
    case 'dungeon_entrance':
      return 'DUNGEON ENTRANCE [E]';
    case 'door_closed':
      return state.delta.openedDoors.includes(`overworld:${fx},${fy}`) ? 'OPEN DOORWAY' : 'DOOR [E]';
    case 'chest_closed':
      return state.delta.lootedChests.includes(`overworld:${fx},${fy}`) ? 'EMPTY CHEST' : 'CHEST [E]';
    case 'signpost':
      return 'SIGNPOST [E]';
    case 'board':
      return 'QUEST BOARD [E]';
    case 'bed':
      return 'INN BED [E]';
    case 'hearth':
    case 'campfire':
      return 'FIRE HEARTH [E]';
    case 'bridge':
      return 'RIVER BRIDGE';
    case 'ford':
      return 'STREAM FORD';
    case 'shallows':
      return 'SHALLOW WATER';
    case 'water':
    case 'deep_water':
      return 'DEEP WATER';
    case 'road':
      return 'TRAIL / STREET';
    case 'tree':
    case 'giant_trunk':
      return 'TREE TRUNK';
    case 'cliff':
      return 'MOUNTAIN CLIFF';
    case 'well':
      return 'STONE WELL';
    case 'fountain':
      return 'TOWN FOUNTAIN';
    case 'wall':
      return 'WALL';
    default:
      return BIOME_TABLE[getMacroBiomeAt(state.macro, fx, fy)].name;
  }
}

export function renderGameplayScreen(buf: TextCellBuffer, state: RenderPlayState): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  buf.clear(7, 0, ' ');

  const mapLeft = 1;
  const mapRight = cols - 1;
  const mapTop = 1;
  const mapBottom = rows - 4;
  const mapW = Math.max(10, mapRight - mapLeft);
  const mapH = Math.max(10, mapBottom - mapTop);

  const centerCol = mapLeft + Math.floor(mapW / 2);
  const centerRow = mapTop + Math.floor(mapH / 2);
  const px = state.player.x;
  const py = state.player.y;
  const wx0 = px - (centerCol - mapLeft);
  const wy0 = py - (centerRow - mapTop);

  const dayFrac = (state.simTimeSec % PLAYER_CONFIG.dayLengthSimSeconds) / PLAYER_CONFIG.dayLengthSimSeconds;
  const simHours = Math.floor(dayFrac * 24);
  const simMins = Math.floor((dayFrac * 24 - simHours) * 60);
  const dayNum = Math.floor(state.simTimeSec / PLAYER_CONFIG.dayLengthSimSeconds) + 1;
  const isNight = simHours < 6 || simHours >= 20;
  const isDusk = simHours === 6 || simHours === 19;

  const waterFrame = Math.floor(state.simTimeSec * DISPLAY_MODE_DEFAULTS.waterAnimHz) % 2;
  const fireFrame = Math.floor(state.simTimeSec * DISPLAY_MODE_DEFAULTS.fireAnimHz) % 2;
  const windTick = Math.floor(state.simTimeSec * DISPLAY_MODE_DEFAULTS.windAnimHz);
  const sparkleTick = Math.floor(state.simTimeSec * DISPLAY_MODE_DEFAULTS.sparkleAnimHz);
  const smokeTick = Math.floor(state.simTimeSec * DISPLAY_MODE_DEFAULTS.smokeAnimHz);
  const aspect = getCellAspect(cols, rows);
  const lightRadius = state.derived.lightRadius;

  const S = WORLD_GEN_PARAMS.chunkSize;
  const df = state.dungeonFloor;
  const fireSources: Array<{ x: number; y: number }> = [];
  let activeBuildingId: string | null = null;
  let activeBuildingFoot: BuildingFootprint | null = null;
  let underCanopy = false;
  let dungeonVisibleTiles: Uint8Array | null = null;

  // -------------------------------------------------------------------------
  // 1. OUTER DOUBLE-LINE CP437 FRAME + EMBEDDED TITLE
  // -------------------------------------------------------------------------
  buf.put(0, 0, '╔', 8, 0);
  buf.put(cols - 1, 0, '╗', 8, 0);
  buf.put(0, rows - 4, '╚', 8, 0);
  buf.put(cols - 1, rows - 4, '╝', 8, 0);
  for (let c = 1; c < cols - 1; c++) {
    buf.put(c, 0, '═', 8, 0);
    buf.put(c, rows - 4, '═', 8, 0);
  }
  for (let r = 1; r < rows - 4; r++) {
    buf.put(0, r, '║', 8, 0);
    buf.put(cols - 1, r, '║', 8, 0);
  }

  const nearSett = !df
    ? state.macro.settlements.find((s) => Math.hypot(s.x - px, s.y - py) <= s.radius + 4)
    : undefined;
  const biomeId = getMacroBiomeAt(state.macro, px, py);
  const biomeDef = BIOME_TABLE[biomeId];
  const realm = getMacroRealmAt(state.macro, px, py);
  const time12 = formatTime12h(simHours, simMins);

  // Check active building / canopy before building title
  if (!df) {
    const pcx = Math.floor(px / S);
    const pcy = Math.floor(py / S);
    const pChunk = state.chunks.getChunkSync(state.macro, pcx, pcy);
    if (pChunk) {
      const lIdx = (py - pcy * S) * S + (px - pcx * S);
      activeBuildingId = pChunk.buildingMap.get(lIdx) ?? null;
      underCanopy = (pChunk.flags[lIdx]! & FLAG_CANOPY) !== 0;
      if (activeBuildingId) {
        activeBuildingFoot = pChunk.buildings.find((b) => b.id === activeBuildingId) ?? null;
      }
    }
  }

  let headerText = '';
  let statusSeg = '';
  let statusFg = 10;
  if (df) {
    const dgEnt = state.macro.dungeons.find((d) => d.id === df.dungeonId);
    headerText = ` ${dgEnt?.name.toUpperCase() ?? 'THE CRYPT'} | Depth: Level ${df.floorIndex + 1} | `;
    statusSeg = `${df.theme.replace(/_/g, ' ').toUpperCase()} `;
    statusFg = 14;
  } else if (nearSett) {
    const bTag = activeBuildingFoot ? ` [${activeBuildingFoot.name.toUpperCase()}]` : '';
    headerText = ` ${nearSett.kind.toUpperCase()} OF ${nearSett.name.toUpperCase()}${bTag} | Day ${dayNum} - ${time12} | Peace Level: `;
    const fine = realm ? state.player.bountyFines[realm.id] ?? 0 : 0;
    statusSeg = fine > 0 ? 'Wanted ' : nearSett.kind === 'bandit_camp' ? 'Hostile ' : 'High ';
    statusFg = fine > 0 || nearSett.kind === 'bandit_camp' ? 12 : 10;
  } else {
    headerText = ` ${biomeDef.name} | Day ${dayNum} - ${time12} | Danger: `;
    statusSeg = biomeDef.dangerBase >= 5 ? 'High ' : biomeDef.dangerBase >= 3 ? 'Moderate ' : 'Low ';
    statusFg = biomeDef.dangerBase >= 5 ? 12 : biomeDef.dangerBase >= 3 ? 14 : 10;
  }
  const fullHeader = `${headerText}${statusSeg}`;
  const titleMaxW = cols - 6;
  const clippedHeader = fullHeader.slice(0, titleMaxW);
  const titleStartX = Math.max(2, Math.floor((cols - clippedHeader.length) / 2));
  const statusRelStart = headerText.length;
  for (let i = 0; i < clippedHeader.length; i++) {
    const isStatus = i >= statusRelStart;
    buf.put(titleStartX + i, 0, clippedHeader[i]!, isStatus ? statusFg : 15, 0);
  }

  // -------------------------------------------------------------------------
  // 2. DUNGEON OR OVERWORLD MAP PASS (BLACK BACKGROUND EVERYWHERE)
  // -------------------------------------------------------------------------
  if (df) {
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

    const yLo = Math.max(0, wy0);
    const yHi = Math.min(df.height - 1, wy0 + mapH - 1);
    const xLo = Math.max(0, wx0);
    const xHi = Math.min(df.width - 1, wx0 + mapW - 1);
    for (let ty = yLo; ty <= yHi; ty++) {
      for (let tx = xLo; tx <= xHi; tx++) {
        const dist = Math.hypot((tx - px) * aspect, ty - py);
        if (dist <= lightRadius && hasDungeonLoS(tx, ty)) {
          const idx = ty * df.width + tx;
          dungeonVisibleTiles[idx] = 1;
          df.explored[idx] = 1;
          const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
          if (
            kName === 'hearth' ||
            kName === 'campfire' ||
            kName === 'altar' ||
            (kName === 'wall' && hash2D(313, tx, ty) % 19 === 0 && ty + 1 < df.height && df.walkable[(ty + 1) * df.width + tx])
          ) {
            if (fireSources.length < 24) fireSources.push({ x: tx, y: ty });
          }
        }
      }
    }

    const pal = getDungeonThemePalette(df.theme);
    for (let vy = mapTop; vy < mapBottom; vy++) {
      const ty = wy0 + (vy - mapTop);
      for (let vx = mapLeft; vx < mapRight; vx++) {
        const tx = wx0 + (vx - mapLeft);
        if (tx < 0 || tx >= df.width || ty < 0 || ty >= df.height) continue;
        const idx = ty * df.width + tx;
        const vis = dungeonVisibleTiles[idx] === 1;
        const exp = vis || df.explored[idx] === 1;
        if (!exp) continue;

        const kName = TILE_KINDS[df.kind[idx]!] ?? 'wall';
        const dKey = `${df.dungeonId}:${df.floorIndex}:${tx},${ty}`;
        let ch = df.glyph[idx] ?? ' ';
        let fg = df.fg[idx] ?? 7;

        if (kName === 'wall') {
          const th = hash2D(404, tx, ty);
          const southOpen = ty + 1 < df.height && df.walkable[(ty + 1) * df.width + tx] === 1;
          if (vis && southOpen && th % 19 === 0) {
            // Wall torch mounted on south-facing corridor/room wall
            ch = fireFrame === 0 ? '☼' : '*';
            fg = fireFrame === 0 ? 14 : 12;
          } else if (southOpen) {
            ch = th % 3 === 0 ? '%' : th % 2 === 0 ? 'X' : '#';
            fg = pal.cliffFg;
          } else {
            ch = GLYPH_TABLES.dungeonWallPool[th % GLYPH_TABLES.dungeonWallPool.length]!;
            fg = pal.rockFg;
          }
        } else if (kName === 'floor_stone' || kName === 'trap_hidden') {
          if (kName === 'trap_hidden' && state.delta.triggeredTraps.includes(dKey)) {
            ch = '^';
            fg = 12;
          } else {
            const fh = hash2DFloat(505, tx, ty);
            if (fh < 0.35) {
              ch = GLYPH_TABLES.dungeonFloorPool[hash2D(506, tx, ty) % GLYPH_TABLES.dungeonFloorPool.length]!;
              fg = pal.floorFg;
            } else {
              ch = ' ';
              fg = 0;
            }
          }
        } else if (kName === 'water' || kName === 'lava') {
          const ph = (hash2D(11, tx, ty) + waterFrame) % 2;
          ch = GLYPH_TABLES.waterFrames[ph]!;
          fg = kName === 'lava' ? (ph === 0 ? 12 : 14) : (ph === 0 ? 9 : 11);
        } else if ((kName === 'door_closed' || kName === 'locked_door') && state.delta.openedDoors.includes(dKey)) {
          ch = GLYPH_TABLES.doorOpen;
          fg = kName === 'locked_door' ? 14 : 6;
        } else if (kName === 'gate_closed' && state.delta.flippedLevers.some((l) => l.startsWith(`${df.dungeonId}:${df.floorIndex}:`))) {
          ch = '.';
          fg = 10;
        } else if (kName === 'chest_closed' && state.delta.lootedChests.includes(dKey)) {
          ch = GLYPH_TABLES.chestOpen;
          fg = 7;
        } else if (kName === 'secret_door' && state.delta.solvedSecrets.includes(dKey)) {
          ch = GLYPH_TABLES.doorOpen;
          fg = 13;
        } else if (kName === 'lever_off' && state.delta.flippedLevers.includes(dKey)) {
          ch = '\\';
          fg = 10;
        } else if (kName === 'campfire' || kName === 'hearth') {
          ch = fireFrame === 0 ? '*' : '☼';
          fg = fireFrame === 0 ? 12 : 14;
        }

        if (!vis) {
          fg = 8;
        } else if (fireSources.length > 0 && ch !== ' ' && kName !== 'lava' && kName !== 'stairs_up' && kName !== 'stairs_down') {
          let nearF = 99;
          for (const fs of fireSources) {
            const fd = Math.hypot((tx - fs.x) * aspect, ty - fs.y);
            if (fd < nearF) nearF = fd;
          }
          if (nearF <= 3.2) {
            fg = fg === 8 ? 6 : stepVgaTone(fg, 1);
            if (fg === 7 && nearF <= 2.0) fg = 14;
          } else if (nearF > 6.5) {
            fg = stepVgaTone(fg, -1);
          }
        }
        buf.put(vx, vy, ch, fg, 0);
      }
    }
  } else {
    // -----------------------------------------------------------------------
    // OVERWORLD PASS: NO VIEW RADIUS CUTOFF, BLACK BG EVERYWHERE, STAMPS + ROOFS
    // -----------------------------------------------------------------------
    const cxMin = Math.floor((wx0 - 12) / S);
    const cxMax = Math.floor((wx0 + mapW + 12) / S);
    const cyMin = Math.floor((wy0 - 8) / S);
    const cyMax = Math.floor((wy0 + mapH + 8) / S);
    const visibleChunks = new Map<string, ChunkData>();
    const visibleStamps: ChunkStampInstance[] = [];
    const seenBuildings = new Map<string, { b: BuildingFootprint; chunk: ChunkData }>();
    const settlementBounds = state.macro.settlements.filter(
      (s) => s.x + s.radius + 4 >= wx0 && s.x - s.radius - 4 <= wx0 + mapW && s.y + s.radius + 4 >= wy0 && s.y - s.radius - 4 <= wy0 + mapH
    );

    for (let cy = cyMin; cy <= cyMax; cy++) {
      for (let cx = cxMin; cx <= cxMax; cx++) {
        if (cx < 0 || cy < 0 || cx * S >= state.macro.widthTiles || cy * S >= state.macro.heightTiles) continue;
        const ch = state.chunks.getChunkSync(state.macro, cx, cy);
        if (!ch) continue;
        visibleChunks.set(`${cx},${cy}`, ch);
        for (const b of ch.buildings) {
          if (!seenBuildings.has(b.id)) seenBuildings.set(b.id, { b, chunk: ch });
        }
        if (ch.stamps) {
          for (const st of ch.stamps) {
            if (st.wx >= wx0 - 12 && st.wx <= wx0 + mapW + 12 && st.wy >= wy0 - 8 && st.wy <= wy0 + mapH + 8) {
              visibleStamps.push(st);
            }
          }
        }
      }
    }

    // Update [M] World Map exploration for visible viewport
    for (let ty = Math.max(0, wy0); ty < Math.min(state.macro.heightTiles, wy0 + mapH); ty++) {
      const cy = Math.floor(ty / S);
      const ly = ty - cy * S;
      for (let tx = Math.max(0, wx0); tx < Math.min(state.macro.widthTiles, wx0 + mapW); tx++) {
        const cx = Math.floor(tx / S);
        const key = `${cx},${cy}`;
        let set = state.exploredChunks.get(key);
        if (!set) {
          set = new Set<number>();
          state.exploredChunks.set(key, set);
        }
        set.add(ly * S + (tx - cx * S));
      }
    }

    const getChunkTileKind = (tx: number, ty: number): string => {
      if (tx < 0 || ty < 0 || tx >= state.macro.widthTiles || ty >= state.macro.heightTiles) return 'deep_water';
      const cx = Math.floor(tx / S);
      const cy = Math.floor(ty / S);
      const ch = visibleChunks.get(`${cx},${cy}`);
      if (!ch) return 'ground';
      return TILE_KINDS[ch.kind[(ty - cy * S) * S + (tx - cx * S)]!] ?? 'ground';
    };

    // Pass A: Base ground, water, rivers, roads, fences, cliffs, trees (fallback)
    for (let vy = mapTop; vy < mapBottom; vy++) {
      const ty = wy0 + (vy - mapTop);
      for (let vx = mapLeft; vx < mapRight; vx++) {
        const tx = wx0 + (vx - mapLeft);
        if (tx < 0 || ty < 0 || tx >= state.macro.widthTiles || ty >= state.macro.heightTiles) {
          const ph = (hash2D(11, tx, ty) + waterFrame) % 2;
          buf.put(vx, vy, hash2DFloat(13, tx, ty) < 0.7 ? GLYPH_TABLES.waterFrames[ph]! : ' ', ph === 0 ? 9 : 1, 0);
          continue;
        }
        const cx = Math.floor(tx / S);
        const cy = Math.floor(ty / S);
        const chData = visibleChunks.get(`${cx},${cy}`);
        if (!chData) continue;

        const lx = tx - cx * S;
        const ly = ty - cy * S;
        const tIdx = ly * S + lx;
        const kName = TILE_KINDS[chData.kind[tIdx]!] ?? 'ground';
        const bId: BiomeId = BIOME_ORDER[chData.biome[tIdx]!] ?? 'plains';
        const bDef = BIOME_TABLE[bId];
        const th = hash2D(state.macro.seed ^ 0x404, tx, ty);
        const hf = hash2DFloat(state.macro.seed ^ 0x505, tx, ty);

        // Skip interior tiles for buildings (handled cleanly in Pass B)
        if (chData.buildingMap.has(tIdx)) continue;

        if (kName === 'deep_water' || kName === 'water' || kName === 'shallows') {
          if (bId === 'glacier' || (bId === 'frozen_plains' && kName === 'shallows')) {
            buf.put(vx, vy, hf < 0.35 ? (th % 2 === 0 ? '=' : '*') : ' ', th % 3 === 0 ? 15 : 11, 0);
            continue;
          }
          const nearLand =
            !getChunkTileKind(tx - 1, ty).includes('water') ||
            !getChunkTileKind(tx + 1, ty).includes('water') ||
            !getChunkTileKind(tx, ty - 1).includes('water') ||
            !getChunkTileKind(tx, ty + 1).includes('water');
          if (nearLand && th % 3 === 0) {
            buf.put(vx, vy, th % 2 === 0 ? '.' : "'", kName === 'shallows' ? 15 : 11, 0);
            continue;
          }
          // Check macro river flow direction arrow
          const mx = Math.min(state.macro.mw - 1, Math.max(0, Math.floor(tx / state.macro.sampleStep)));
          const my = Math.min(state.macro.mh - 1, Math.max(0, Math.floor(ty / state.macro.sampleStep)));
          const rf = state.macro.riverFlow[my * state.macro.mw + mx] ?? 0;
          if (rf >= 6 && th % 9 === 0) {
            const gx = sampleMacroBilinear(state.macro, state.macro.elevation, tx + 2, ty) - sampleMacroBilinear(state.macro, state.macro.elevation, tx - 2, ty);
            const gy = sampleMacroBilinear(state.macro, state.macro.elevation, tx, ty + 2) - sampleMacroBilinear(state.macro, state.macro.elevation, tx, ty - 2);
            const flowCh = Math.abs(gx) > Math.abs(gy) ? (gx < 0 ? '>' : '<') : gy < 0 ? 'v' : '^';
            buf.put(vx, vy, flowCh, 11, 0);
            continue;
          }
          if (hf < 0.7) {
            const ph = (hash2D(11, tx, ty) + waterFrame) % 2;
            const wCh = GLYPH_TABLES.waterFrames[ph]!;
            const wFg = kName === 'deep_water' ? (ph === 0 ? 9 : 1) : kName === 'shallows' ? 11 : (ph === 0 ? 11 : 3);
            buf.put(vx, vy, wCh, wFg, 0);
          }
          continue;
        }

        if (kName === 'ford') {
          buf.put(vx, vy, (tx + ty + waterFrame) % 2 === 0 ? '~' : '=', 11, 0);
          continue;
        }
        if (kName === 'bridge') {
          buf.put(vx, vy, '=', 6, 0);
          continue;
        }
        if (kName === 'road') {
          const inSett = settlementBounds.some((s) => Math.hypot(tx - s.x, ty - s.y) <= s.radius + 1);
          if (inSett) {
            const cobCh = hf < 0.28 ? ':' : hf < 0.44 ? '.' : hf < 0.5 ? 'o' : ' ';
            buf.put(vx, vy, cobCh, th % 4 === 0 ? 7 : 8, 0);
          } else {
            const isTrack = (tx + ty) % 3 === 0 || th % 3 === 0;
            const rCh = isTrack ? (th % 2 === 0 ? '=' : ':') : hf < 0.14 ? (th % 2 === 0 ? ',' : '.') : ' ';
            buf.put(vx, vy, rCh, th % 4 === 0 ? 8 : 6, 0);
          }
          continue;
        }
        if (kName === 'crop') {
          buf.put(vx, vy, (tx + ty) % 2 === 0 ? '|' : '¦', 14, 0);
          continue;
        }
        if (kName === 'cliff') {
          const elev = sampleMacroBilinear(state.macro, state.macro.elevation, tx, ty);
          const southOpen = getChunkTileKind(tx, ty + 1) !== 'cliff';
          if (bId === 'volcanic') {
            buf.put(vx, vy, southOpen ? '|' : '^', th % 2 === 0 ? 4 : 12, 0);
          } else if (elev > state.macro.seaLevel + 0.4) {
            buf.put(vx, vy, th % 3 === 0 ? '*' : '^', 15, 0);
          } else if (southOpen) {
            buf.put(vx, vy, th % 2 === 0 ? '|' : '¦', 8, 0);
          } else {
            const pool = ['/', '\\', 'A', 'M', '^'];
            buf.put(vx, vy, pool[th % pool.length]!, th % 3 === 0 ? 15 : 7, 0);
          }
          continue;
        }
        if (kName === 'lava') {
          const ph = (hash2D(19, tx, ty) + fireFrame) % 2;
          buf.put(vx, vy, GLYPH_TABLES.waterFrames[ph]!, ph === 0 ? 12 : 14, 0);
          if (fireSources.length < 24) fireSources.push({ x: tx, y: ty });
          continue;
        }
        if (kName === 'boulder') {
          buf.put(vx, vy, th % 2 === 0 ? 'O' : 'o', 7, 0);
          continue;
        }
        if (kName === 'wall') {
          buf.put(vx, vy, (tx + ty) % 2 === 0 ? '#' : 'X', 7, 0);
          continue;
        }
        if (kName === 'giant_trunk') {
          buf.put(vx, vy, (tx + ty) % 2 === 0 ? '█' : '▓', 6, 0);
          continue;
        }
        if (kName === 'giant_canopy') {
          if (underCanopy && Math.hypot(tx - px, ty - py) <= 2.5) {
            if (hf < 0.25) buf.put(vx, vy, th % 2 === 0 ? ',' : '.', 2, 0);
          } else if (hf < 0.45) {
            buf.put(vx, vy, (tx + ty) % 2 === 0 ? '♣' : '♠', th % 3 === 0 ? 10 : 2, 0);
          }
          continue;
        }
        if (kName === 'tree') {
          const tGlyph = bDef.treeGlyphs[th % Math.max(1, bDef.treeGlyphs.length)] ?? '♣';
          buf.put(vx, vy, tGlyph, bDef.treeFg, 0);
          continue;
        }
        if (kName === 'campfire' || kName === 'hearth') {
          const ph = (th + fireFrame) % 2;
          buf.put(vx, vy, GLYPH_TABLES.fireFrames[ph]!, ph === 0 ? 12 : 14, 0);
          if (fireSources.length < 24) fireSources.push({ x: tx, y: ty });
          continue;
        }
        if (kName === 'dungeon_entrance') {
          buf.put(vx, vy, 'Ω', chData.fg[tIdx] ?? 14, 0);
          continue;
        }
        if (kName === 'signpost') {
          buf.put(vx, vy, 'P', 14, 0);
          continue;
        }
        if (kName === 'well') {
          buf.put(vx, vy, '○', 11, 0);
          continue;
        }
        if (kName === 'fountain') {
          buf.put(vx, vy, waterFrame === 0 ? '☼' : '~', 11, 0);
          continue;
        }
        if (kName === 'crate') {
          buf.put(vx, vy, '■', 6, 0);
          continue;
        }

        // Sparse ground layer (75-90% crisp black background space!)
        const style = SPARSE_GROUND_STYLES[bId];
        if (hf < style.density) {
          if (hf < style.density * style.accentChance && style.accentGlyphs.length > 0) {
            buf.put(vx, vy, style.accentGlyphs[th % style.accentGlyphs.length]!, style.accentFg, 0);
          } else {
            const gCh = style.glyphs[th % style.glyphs.length] ?? '.';
            const gFg = (th >> 3) % 3 === 0 ? style.secondaryFg : style.primaryFg;
            buf.put(vx, vy, gCh, gFg, 0);
          }
        }
      }
    }

    // Pass B: Multi-cell ASCII stamps sorted North-to-South (y-sort)
    visibleStamps.sort((a, b) => a.wy - b.wy || a.wx - b.wx || a.id.localeCompare(b.id));
    for (const st of visibleStamps) {
      if (st.kind === 'campfire' && fireSources.length < 24) {
        fireSources.push({ x: st.wx, y: st.wy });
      }
      const tpl = getStampTemplate(st.kind, st.variant, st.label);
      const isTree = st.kind.startsWith('tree_') || st.kind === 'bush';
      for (let row = 0; row < tpl.h; row++) {
        const line = tpl.rows[row]!;
        const roles = tpl.roles[row]!;
        const ty = st.wy - tpl.anchorY + row;
        const vy = mapTop + (ty - wy0);
        if (vy < mapTop || vy >= mapBottom) continue;

        for (let col = 0; col < tpl.w; col++) {
          const role = roles[col] ?? ' ';
          if (role === ' ' || role === '.') continue;
          const tx = st.wx - tpl.anchorX + col;
          const vx = mapLeft + (tx - wx0);
          if (vx < mapLeft || vx >= mapRight) continue;
          if (tx < 0 || ty < 0 || tx >= state.macro.widthTiles || ty >= state.macro.heightTiles) continue;

          // Never overwrite building interiors or leave canopy obscuring player
          const cx = Math.floor(tx / S);
          const cy = Math.floor(ty / S);
          const chD = visibleChunks.get(`${cx},${cy}`);
          if (chD && chD.buildingMap.has((ty - cy * S) * S + (tx - cx * S))) continue;
          if (underCanopy && st.kind === 'tree_giant' && row < tpl.overhangRows && Math.hypot(tx - px, ty - py) <= 2.5) {
            continue;
          }
          const isOverhang = row < tpl.overhangRows;
          if (isOverhang && Math.abs(tx - px) <= 1 && Math.abs(ty - py) <= 1) continue;

          let ch = line[col] ?? ' ';
          let fg = resolveRoleColor(role, st.style);

          if (st.kind === 'campfire' && (role === 'F' || role === 'f')) {
            const ph = (hash2D(71, tx, ty) + fireFrame) % 2;
            ch = ph === 0 ? '*' : '☼';
            fg = ph === 0 ? 12 : 14;
          } else if ((st.kind === 'fountain' || st.kind === 'boat') && role === 'B') {
            const ph = (hash2D(73, tx, ty) + waterFrame) % 2;
            ch = ph === 0 ? '~' : '≈';
          } else if (isTree && isOverhang) {
            const wh = hash2D(37, tx, ty);
            if ((wh + windTick) % 11 === 0) {
              ch = ch === '&' ? '♣' : ch === '(' ? '{' : ch === ')' ? '}' : ch;
            }
          }
          buf.put(vx, vy, ch, fg, 0);
        }
      }
    }

    // Pass C: Buildings — Exterior Roofs vs Clean Roof-Lift Interiors + Signs
    for (const { b } of seenBuildings.values()) {
      const isInside = b.id === activeBuildingId;
      for (let ty = b.y0; ty < b.y0 + b.h; ty++) {
        const vy = mapTop + (ty - wy0);
        if (vy < mapTop || vy >= mapBottom) continue;
        for (let tx = b.x0; tx < b.x0 + b.w; tx++) {
          const vx = mapLeft + (tx - wx0);
          if (vx < mapLeft || vx >= mapRight) continue;
          const cx = Math.floor(tx / S);
          const cy = Math.floor(ty / S);
          const chD = visibleChunks.get(`${cx},${cy}`);
          if (!chD) continue;
          const tIdx = (ty - cy * S) * S + (tx - cx * S);
          if (chD.buildingMap.get(tIdx) !== b.id) continue;
          const kName = TILE_KINDS[chD.kind[tIdx]!] ?? 'floor_wood';
          const ovKey = `overworld:${tx},${ty}`;
          const th = hash2D(state.macro.seed ^ 0x808, tx, ty);
          const isBorder = tx === b.x0 || tx === b.x0 + b.w - 1 || ty === b.y0 || ty === b.y0 + b.h - 1;

          if (!isInside) {
            // Exterior building view: walls, windows, door, shingled roof, chimney + smoke
            if (tx === b.doorX && ty === b.doorY) {
              const opened = state.delta.openedDoors.includes(ovKey);
              buf.put(vx, vy, opened ? "'" : '+', 14, 0);
            } else if (isBorder) {
              if (kName === 'window') {
                buf.put(vx, vy, '=', isNight ? 14 : 11, 0);
              } else {
                buf.put(vx, vy, b.kind === 'keep' || b.kind === 'smithy' ? 'X' : '#', b.kind === 'keep' ? 7 : 6, 0);
              }
            } else if (tx === b.x0 + b.w - 2 && ty === b.y0 + 1) {
              buf.put(vx, vy, '#', 7, 0);
              for (let sp = 1; sp <= 2; sp++) {
                const drift = (smokeTick + sp) % 3;
                const sx = vx + drift;
                const sy = vy - sp;
                if (sx >= mapLeft && sx < mapRight && sy >= mapTop && sy < mapBottom) {
                  buf.put(sx, sy, GLYPH_TABLES.smokeFrames[(smokeTick + sp) % 3]!, sp === 1 ? 7 : 8, 0);
                }
              }
            } else {
              const rCh = (tx + ty) % 3 === 0 ? 'X' : (th % 2 === 0 ? '#' : b.roofChar);
              buf.put(vx, vy, rCh, b.roofFg, 0);
            }
          } else {
            // ROOF LIFT: Clean MS-DOS interior walls, windows, floors & furniture
            if (kName === 'wall') {
              buf.put(vx, vy, chD.glyph[tIdx] ?? '#', chD.fg[tIdx] ?? 7, 0);
            } else if (kName === 'window') {
              buf.put(vx, vy, '=', isNight ? 14 : 11, 0);
            } else if (kName === 'door_closed') {
              const opened = state.delta.openedDoors.includes(ovKey);
              buf.put(vx, vy, opened ? "'" : '+', opened ? 6 : 14, 0);
            } else if (kName === 'floor_wood') {
              buf.put(vx, vy, th % 4 === 0 ? '·' : ' ', 6, 0);
            } else if (kName === 'floor_stone') {
              buf.put(vx, vy, th % 3 === 0 ? '.' : ' ', 8, 0);
            } else if (kName === 'carpet') {
              buf.put(vx, vy, '░', 4, 0);
            } else if (kName === 'hearth') {
              const ph = (th + fireFrame) % 2;
              buf.put(vx, vy, ph === 0 ? '^' : '*', ph === 0 ? 12 : 14, 0);
              if (fireSources.length < 24) fireSources.push({ x: tx, y: ty });
            } else if (kName === 'chest_closed') {
              const looted = state.delta.lootedChests.includes(ovKey);
              buf.put(vx, vy, looted ? '□' : '■', looted ? 7 : 14, 0);
            } else {
              buf.put(vx, vy, chD.glyph[tIdx] ?? '.', chD.fg[tIdx] ?? 7, 0);
            }
          }
        }
      }

      // Bracketed building sign above top eave: [ INN ], [ SMITHY ], [ ALCHEMIST ]
      const signLabel = `[ ${getBuildingShortTag(b.kind)} ]`;
      const signY = mapTop + (b.y0 - 1 - wy0);
      const signX0 = mapLeft + (b.x0 + Math.floor((b.w - signLabel.length) / 2) - wx0);
      if (signY >= mapTop && signY < mapBottom) {
        for (let i = 0; i < signLabel.length; i++) {
          const sx = signX0 + i;
          if (sx >= mapLeft && sx < mapRight) {
            buf.put(sx, signY, signLabel[i]!, i === 0 || i === signLabel.length - 1 ? 7 : isInside ? 14 : 15, 0);
          }
        }
      }
    }

    // Pass D: Hue-stepping Day/Night, Torchlight & Weather Particles (zero circular cutoff!)
    if (!activeBuildingId) {
      const applyNight = isNight || isDusk || state.weather === 'thunder';
      for (let vy = mapTop; vy < mapBottom; vy++) {
        const ty = wy0 + (vy - mapTop);
        for (let vx = mapLeft; vx < mapRight; vx++) {
          const tx = wx0 + (vx - mapLeft);
          const cellIdx = vy * cols + vx;
          let fg = buf.fgs[cellIdx]!;
          let ch = buf.chars[cellIdx]!;

          let nearFire = 99;
          for (const fs of fireSources) {
            const fd = Math.hypot((tx - fs.x) * aspect, ty - fs.y);
            if (fd < nearFire) nearFire = fd;
          }

          if (applyNight) {
            const dPlayer = Math.hypot((tx - px) * aspect, ty - py);
            const hasLight = Boolean(state.player.equipped.light) && dPlayer <= lightRadius * 0.85;
            if (nearFire <= 3.0) {
              fg = stepVgaTone(fg, 1);
            } else if (!hasLight && nearFire > 5.0 && (isNight || state.weather === 'thunder')) {
              fg = stepVgaTone(fg, -1);
            }
          } else if (nearFire <= 2.2) {
            fg = stepVgaTone(fg, 1);
          }

          if (state.options.weatherEnabled && state.weather !== 'clear' && (tx !== px || ty !== py)) {
            const wTick = Math.floor(state.simTimeSec * 7);
            const wh = hash2D(9001, tx + wTick, ty - wTick * 2);
            if ((state.weather === 'rain' || state.weather === 'thunder') && wh % 41 === 0) {
              ch = "'";
              fg = 11;
            } else if (state.weather === 'snow' && wh % 31 === 0) {
              ch = '*';
              fg = 15;
            } else if (state.weather === 'sandstorm' && wh % 27 === 0) {
              ch = '~';
              fg = 14;
            } else if (state.weather === 'fog' && wh % 23 === 0) {
              ch = ':';
              fg = 7;
            }
          }

          buf.put(vx, vy, ch, fg, 0);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 3. GROUND LOOT, PROJECTILES, ENTITIES + NAME PLATES, PLAYER '^' & SWING
  // -------------------------------------------------------------------------
  const locKey = df ? `${df.dungeonId}:${df.floorIndex}` : 'overworld';
  for (const gl of state.delta.groundLoot) {
    if (gl.locationKey !== locKey) continue;
    if (df && !dungeonVisibleTiles?.[gl.y * df.width + gl.x]) continue;
    const vx = mapLeft + (gl.x - wx0);
    const vy = mapTop + (gl.y - wy0);
    if (vx < mapLeft || vx >= mapRight || vy < mapTop || vy >= mapBottom) continue;
    const baseCh = gl.gold ? '$' : gl.item?.glyph ?? '*';
    const baseFg = gl.gold ? 14 : gl.item?.fg ?? 15;
    const blink = (sparkleTick + gl.x + gl.y) % 4 === 0;
    buf.put(vx, vy, baseCh, blink ? 15 : baseFg, 0);
  }

  for (const p of state.projectiles) {
    const vx = mapLeft + (p.x - wx0);
    const vy = mapTop + (p.y - wy0);
    if (vx >= mapLeft && vx < mapRight && vy >= mapTop && vy < mapBottom) {
      buf.put(vx, vy, p.glyph, p.fg, 0);
    }
  }

  const visEntities = state.entities
    .filter((e) => {
      if (!e.alive) return false;
      if (df && !dungeonVisibleTiles?.[e.y * df.width + e.x]) return false;
      return Math.abs(e.x - px) <= Math.ceil(mapW / 2) + 2 && Math.abs(e.y - py) <= Math.ceil(mapH / 2) + 2;
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const usedPlateCells = new Set<number>();
  const plateQueue: Array<{ sx: number; sy: number; text: string; fg: number }> = [];

  for (const e of visEntities) {
    const vx = mapLeft + (e.x - wx0);
    const vy = mapTop + (e.y - wy0);
    if (vx < mapLeft || vx >= mapRight || vy < mapTop || vy >= mapBottom) continue;
    const fg = e.hitFlashTimer > 0 ? 15 : e.telegraphTimer > 0 ? 14 : e.fg;
    buf.put(vx, vy, e.glyph, fg, 0);

    const distToPlayer = Math.hypot(e.x - px, e.y - py);
    if (distToPlayer <= 3.5 || (e.kind === 'boss' && distToPlayer <= 7)) {
      const label = e.name.slice(0, 14);
      plateQueue.push({
        sx: vx - Math.floor(label.length / 2),
        sy: vy - 1,
        text: label,
        fg: e.hostile ? 12 : e.kind === 'boss' ? 14 : 15,
      });
    }
  }

  for (const np of plateQueue) {
    if (np.sy < mapTop || np.sy >= mapBottom) continue;
    let conflict = false;
    for (let i = 0; i < np.text.length; i++) {
      const nx = np.sx + i;
      if (nx < mapLeft || nx >= mapRight) {
        conflict = true;
        break;
      }
      if ((nx === centerCol && np.sy === centerRow) || usedPlateCells.has(np.sy * cols + nx)) {
        conflict = true;
        break;
      }
    }
    if (conflict) continue;
    for (let i = 0; i < np.text.length; i++) {
      const nx = np.sx + i;
      usedPlateCells.add(np.sy * cols + nx);
      buf.put(nx, np.sy, np.text[i]!, np.fg, 0);
    }
  }

  // Player '^' at exact viewport center
  buf.put(centerCol, centerRow, GLYPH_TABLES.player, state.player.colorVga, 0);

  // 1-cell facing attack glyph when swinging
  if (state.player.swingAnimTimer > 0) {
    const sdx = state.player.swingDirX;
    const sdy = state.player.swingDirY;
    const fx = centerCol + sdx;
    const fy = centerRow + sdy;
    if (fx >= mapLeft && fx < mapRight && fy >= mapTop && fy < mapBottom) {
      const swingCh =
        sdx !== 0 && sdy === 0
          ? '|'
          : sdy !== 0 && sdx === 0
            ? '-'
            : sdx * sdy > 0
              ? '\\'
              : '/';
      buf.put(fx, fy, swingCh, 15, 0);
    }
  }

  // Optional [TAB] Corner Minimap
  if (state.showMinimap) {
    drawCornerMinimap(buf, state, mapRight, mapTop);
  }

  // Bottom 3-row HUD + optional Debug overlay
  renderGameplayHud(buf, state, mapW, mapH);

  if (state.options.monochromeCheck) {
    applyMonochromePreview(buf);
  }
}

export function renderGameplayHud(
  buf: TextCellBuffer,
  state: RenderPlayState,
  visColsTiles = buf.mode.cols - 2,
  visRowsTiles = buf.mode.rows - 5
): void {
  const cols = buf.mode.cols;
  const rows = buf.mode.rows;
  const px = state.player.x;
  const py = state.player.y;

  const dayFrac = (state.simTimeSec % PLAYER_CONFIG.dayLengthSimSeconds) / PLAYER_CONFIG.dayLengthSimSeconds;
  const simHours = Math.floor(dayFrac * 24);
  const dayNum = Math.floor(state.simTimeSec / PLAYER_CONFIG.dayLengthSimSeconds) + 1;

  buf.fill(0, rows - 3, cols, 3, ' ', 7, 0);

  // ROW rows - 3: HP: x/y | MP: x/y | LVL: n | GOLD: ng | EXP: x | TORCH: pct%
  const r1 = rows - 3;
  const hpCur = Math.ceil(state.player.hp);
  const hpMax = state.derived.maxHp;
  const mpCur = Math.floor(state.player.ep);
  const mpMax = state.derived.maxEp;
  const lightItem = state.player.equipped.light;
  const torchPct = lightItem
    ? Math.max(0, Math.min(100, Math.round(((lightItem.burnSec ?? 0) / Math.max(1, lightItem.maxBurnSec ?? 420)) * 100)))
    : 0;

  let cx = 1;
  const writeSegment = (label: string, val: string, valFg: number) => {
    if (cx + label.length + val.length + 3 >= cols) return;
    buf.text(cx, r1, label, 7, 0);
    cx += label.length;
    buf.text(cx, r1, val, valFg, 0);
    cx += val.length;
    if (cx + 3 < cols) {
      buf.text(cx, r1, ' | ', 8, 0);
      cx += 3;
    }
  };

  writeSegment('HP: ', `${hpCur}/${hpMax}`, hpCur <= hpMax * 0.3 ? 12 : 10);
  writeSegment('MP: ', `${mpCur}/${mpMax}`, 11);
  writeSegment('LVL: ', `${state.player.level}`, 15);
  writeSegment('GOLD: ', `${state.player.gold}g`, 14);
  if (cols >= 80) writeSegment('EXP: ', `${state.player.exp}`, 15);
  if (lightItem) {
    writeSegment('TORCH: ', `${torchPct}%`, torchPct < 20 ? 12 : 14);
  } else {
    writeSegment('TORCH: ', 'OFF', 8);
  }

  // Active status tags on right side of row - 3
  const tags: string[] = [];
  if (state.player.guardBuffSec > 0) tags.push('[GRD]');
  if (state.player.status.poisonSec > 0) tags.push('[PSN]');
  if (state.player.status.burnSec > 0) tags.push('[BRN]');
  if (state.player.status.bleedSec > 0) tags.push('[BLD]');
  if (state.player.status.freezeSec > 0) tags.push('[FRZ]');
  if (tags.length > 0 && cx + tags.join('').length + 2 < cols) {
    buf.text(cols - tags.join('').length - 1, r1, tags.join(''), 12, 0);
  }

  // ROW rows - 2: LOCATION | COMPASS | DAY | WEATHER | FOOD | FRONT: ...
  const r2 = rows - 2;
  const biomeId = getMacroBiomeAt(state.macro, px, py);
  const nearSett = !state.dungeonFloor
    ? state.macro.settlements.find((s) => Math.hypot(s.x - px, s.y - py) <= s.radius + 4)
    : undefined;
  const placeName = state.dungeonFloor
    ? `${state.macro.dungeons.find((d) => d.id === state.dungeonFloor!.dungeonId)?.name.toUpperCase() ?? 'DUNGEON'} F${state.dungeonFloor.floorIndex + 1}`
    : nearSett
      ? nearSett.name.toUpperCase()
      : BIOME_TABLE[biomeId].name;
  const compass = getCompassName(state.player.facingX, state.player.facingY);
  const foodPct = Math.floor(state.player.food);
  const frontStr = `FRONT: ${describeTileAhead(state)}`;
  const leftMeta = `${placeName} | COMPASS: ${compass} | DAY ${dayNum} (${state.weather.toUpperCase()}) | FOOD: ${foodPct}%`;
  const maxLeftW = Math.max(12, cols - frontStr.length - 4);
  buf.text(1, r2, leftMeta.slice(0, maxLeftW), 7, 0);
  if (cols - frontStr.length - 1 > 12) {
    buf.text(cols - frontStr.length - 1, r2, 'FRONT: ', 8, 0);
    buf.text(cols - frontStr.length + 6, r2, frontStr.slice(7), 14, 0);
  }

  // ROW rows - 1: Scrollable Log: <msg> (PageUp/PageDown) or bannerText
  const r3 = rows - 1;
  const offset = Math.max(0, Math.min(Math.max(0, state.messages.length - 1), state.logOffset ?? 0));
  const msgIdx = Math.max(0, state.messages.length - 1 - offset);
  const rawLog = state.bannerText && offset === 0 ? state.bannerText : (state.messages[msgIdx] ?? 'READY.');
  const tag = offset > 0 ? ` [+${offset} PGUP/DN]` : '';
  const logLine = `Log: ${toCp437DisplayString(rawLog)}${tag}`;
  buf.text(1, r3, logLine.slice(0, cols - 2), state.bannerText && offset === 0 ? 14 : 15, 0);

  // Hidden Debug Overlay
  if (state.showDebug) {
    const dx = 2;
    const dy = 2;
    const dw = Math.min(48, cols - 4);
    buf.fill(dx, dy, dw, 8, ' ', 15, 1);
    buf.box(dx, dy, dw, 8, { fg: 14, bg: 1, title: 'DEBUG TELEMETRY' });
    buf.text(dx + 2, dy + 2, `FPS:${Math.round(state.fps)} MODE:${state.options.displayMode} VIEW:${visColsTiles}x${visRowsTiles}`, 15, 1);
    buf.text(dx + 2, dy + 3, `CHUNKS:${state.chunks.getLoadedCount()} Q:${state.chunks.getQueueLength()} ENT:${state.entities.length}`, 15, 1);
    buf.text(dx + 2, dy + 4, `SEED:${state.macro.seed} POS:(${px},${py}) HR:${simHours}`, 14, 1);
    buf.text(dx + 2, dy + 5, `BIOME:${biomeId} WEATHER:${state.weather}`, 11, 1);
  }
}

function drawCornerMinimap(
  buf: TextCellBuffer,
  state: RenderPlayState,
  mapRight: number,
  mapTop: number
): void {
  const mw = 21;
  const mh = 11;
  const x0 = mapRight - mw - 1;
  const y0 = mapTop + 1;
  buf.fill(x0, y0, mw, mh, ' ', 7, 0);
  buf.box(x0, y0, mw, mh, { fg: 15, bg: 0, title: 'MINIMAP' });
  const halfW = Math.floor((mw - 2) / 2);
  const halfH = Math.floor((mh - 2) / 2);
  const S = WORLD_GEN_PARAMS.chunkSize;

  for (let dy = -halfH; dy <= halfH; dy++) {
    for (let dx = -halfW; dx <= halfW; dx++) {
      const wx = state.player.x + dx;
      const wy = state.player.y + dy;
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
            buf.put(sx, sy, '≈', 9, 0);
          } else if (k === TILE_KIND_INDEX['shallows'] || k === TILE_KIND_INDEX['ford']) {
            buf.put(sx, sy, '~', 11, 0);
          } else if (k === TILE_KIND_INDEX['road'] || k === TILE_KIND_INDEX['bridge']) {
            buf.put(sx, sy, '=', 14, 0);
          } else if (k === TILE_KIND_INDEX['wall']) {
            buf.put(sx, sy, '#', 15, 0);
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
