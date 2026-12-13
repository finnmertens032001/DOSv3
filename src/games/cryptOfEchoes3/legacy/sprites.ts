/**
 * ============================================================================
 * CRYPT OF ECHOES III — 2.5D METATILE SPRITE TABLES, BIOME RAMPS & STYLE ATLAS
 * Pure CP437 glyphs + exact 16-color VGA palette.
 * Master templates authored at 4x4 (per tile) and multi-tile sizes, with
 * deterministic hash-selected variants (3-4 per category) and procedural
 * scaling for 1x1, 3x3 (edge-preserving downscale), 4x4, and 6x6 (upscale
 * with deterministic micro-texture fill).
 * ============================================================================
 */

import type { BiomeId, TileScaleId } from './config';
import { hash2D } from './prng';
import type { DungeonTheme, EntityKind, NpcRole, SettlementKind } from './types';

export interface SpriteCell {
  ch: string;
  fg: number;
  bg: number;
  alpha?: boolean;
  solid?: boolean;
  rim?: boolean;
  core?: boolean;
  textured?: boolean;
}

export interface SpriteTemplate {
  id: string;
  w: number;
  h: number;
  originY: number; // row anchor inside template representing tile base
  cells: readonly SpriteCell[]; // length w * h
}

export type StructureStyleId =
  | 'village'
  | 'city'
  | 'castle'
  | 'ruins'
  | 'frozen'
  | 'desert'
  | 'swamp'
  | 'fey'
  | 'cave'
  | 'mine'
  | 'crypt';

export interface StructureStyleDef {
  id: StructureStyleId;
  wallTopFg: number;
  wallTopBg: number;
  wallFaceFg: number;
  wallFaceBg: number;
  wallMortarFg: number;
  wallFaceGlyphs: readonly string[];
  wallRimGlyphs: readonly string[];
  roofLitFg: number;
  roofLitBg: number;
  roofShadeFg: number;
  roofShadeBg: number;
  roofTrimFg: number;
  roofGlyphs: readonly string[];
  floorWoodFg: number;
  floorStoneFg: number;
  floorBg: number;
  carpetFg: number;
  carpetBg: number;
  doorFg: number;
  doorBg: number;
  windowLitFg: number;
  windowLitBg: number;
  windowDarkFg: number;
  windowDarkBg: number;
  awningColors: readonly [number, number];
  mossChance: number;
}

export const STRUCTURE_STYLES: Record<StructureStyleId, StructureStyleDef> = {
  village: {
    id: 'village',
    wallTopFg: 14,
    wallTopBg: 6,
    wallFaceFg: 6,
    wallFaceBg: 0,
    wallMortarFg: 8,
    wallFaceGlyphs: ['║', '│', '▒', '¦'],
    wallRimGlyphs: ['▀', '▄', '═', '─'],
    roofLitFg: 12,
    roofLitBg: 4,
    roofShadeFg: 4,
    roofShadeBg: 0,
    roofTrimFg: 14,
    roofGlyphs: ['/', '\\', '▒', '▓'],
    floorWoodFg: 6,
    floorStoneFg: 7,
    floorBg: 0,
    carpetFg: 12,
    carpetBg: 4,
    doorFg: 14,
    doorBg: 6,
    windowLitFg: 14,
    windowLitBg: 6,
    windowDarkFg: 3,
    windowDarkBg: 1,
    awningColors: [12, 15],
    mossChance: 0.08,
  },
  city: {
    id: 'city',
    wallTopFg: 15,
    wallTopBg: 7,
    wallFaceFg: 7,
    wallFaceBg: 8,
    wallMortarFg: 8,
    wallFaceGlyphs: ['▓', '▒', '║', '¦'],
    wallRimGlyphs: ['▀', '▄', '═', '█'],
    roofLitFg: 11,
    roofLitBg: 1,
    roofShadeFg: 1,
    roofShadeBg: 0,
    roofTrimFg: 15,
    roofGlyphs: ['▒', '▓', '/', '\\'],
    floorWoodFg: 6,
    floorStoneFg: 7,
    floorBg: 0,
    carpetFg: 14,
    carpetBg: 1,
    doorFg: 14,
    doorBg: 6,
    windowLitFg: 14,
    windowLitBg: 6,
    windowDarkFg: 11,
    windowDarkBg: 1,
    awningColors: [11, 14],
    mossChance: 0.03,
  },
  castle: {
    id: 'castle',
    wallTopFg: 15,
    wallTopBg: 8,
    wallFaceFg: 7,
    wallFaceBg: 8,
    wallMortarFg: 0,
    wallFaceGlyphs: ['█', '▓', '║', '¦'],
    wallRimGlyphs: ['▀', '▄', '▀', '▓'],
    roofLitFg: 9,
    roofLitBg: 1,
    roofShadeFg: 8,
    roofShadeBg: 0,
    roofTrimFg: 15,
    roofGlyphs: ['▓', '█', '▒', '^'],
    floorWoodFg: 6,
    floorStoneFg: 7,
    floorBg: 0,
    carpetFg: 12,
    carpetBg: 4,
    doorFg: 14,
    doorBg: 8,
    windowLitFg: 14,
    windowLitBg: 6,
    windowDarkFg: 9,
    windowDarkBg: 1,
    awningColors: [4, 14],
    mossChance: 0.04,
  },
  ruins: {
    id: 'ruins',
    wallTopFg: 7,
    wallTopBg: 8,
    wallFaceFg: 8,
    wallFaceBg: 0,
    wallMortarFg: 2,
    wallFaceGlyphs: ['▒', '¦', '│', '░'],
    wallRimGlyphs: ['▄', '▀', "'", '`'],
    roofLitFg: 8,
    roofLitBg: 0,
    roofShadeFg: 8,
    roofShadeBg: 0,
    roofTrimFg: 2,
    roofGlyphs: ['░', '▒', ',', ' '],
    floorWoodFg: 8,
    floorStoneFg: 8,
    floorBg: 0,
    carpetFg: 5,
    carpetBg: 0,
    doorFg: 6,
    doorBg: 0,
    windowLitFg: 7,
    windowLitBg: 0,
    windowDarkFg: 8,
    windowDarkBg: 0,
    awningColors: [2, 8],
    mossChance: 0.35,
  },
  frozen: {
    id: 'frozen',
    wallTopFg: 15,
    wallTopBg: 3,
    wallFaceFg: 11,
    wallFaceBg: 1,
    wallMortarFg: 7,
    wallFaceGlyphs: ['▓', '▒', '║', '░'],
    wallRimGlyphs: ['▀', '░', '▒', '▄'],
    roofLitFg: 15,
    roofLitBg: 3,
    roofShadeFg: 3,
    roofShadeBg: 1,
    roofTrimFg: 15,
    roofGlyphs: ['░', '▒', '*', '▓'],
    floorWoodFg: 6,
    floorStoneFg: 11,
    floorBg: 0,
    carpetFg: 11,
    carpetBg: 1,
    doorFg: 14,
    doorBg: 6,
    windowLitFg: 14,
    windowLitBg: 6,
    windowDarkFg: 11,
    windowDarkBg: 1,
    awningColors: [11, 15],
    mossChance: 0.02,
  },
  desert: {
    id: 'desert',
    wallTopFg: 14,
    wallTopBg: 6,
    wallFaceFg: 6,
    wallFaceBg: 0,
    wallMortarFg: 14,
    wallFaceGlyphs: ['▓', '▒', '║', '≡'],
    wallRimGlyphs: ['▀', '▄', '═', '─'],
    roofLitFg: 14,
    roofLitBg: 6,
    roofShadeFg: 6,
    roofShadeBg: 0,
    roofTrimFg: 15,
    roofGlyphs: ['▒', '░', '═', '▓'],
    floorWoodFg: 6,
    floorStoneFg: 14,
    floorBg: 0,
    carpetFg: 13,
    carpetBg: 5,
    doorFg: 14,
    doorBg: 6,
    windowLitFg: 14,
    windowLitBg: 6,
    windowDarkFg: 8,
    windowDarkBg: 0,
    awningColors: [14, 12],
    mossChance: 0,
  },
  swamp: {
    id: 'swamp',
    wallTopFg: 10,
    wallTopBg: 2,
    wallFaceFg: 2,
    wallFaceBg: 0,
    wallMortarFg: 6,
    wallFaceGlyphs: ['▒', '¦', '│', '♣'],
    wallRimGlyphs: ['▄', '▀', 'ƒ', ','],
    roofLitFg: 2,
    roofLitBg: 0,
    roofShadeFg: 8,
    roofShadeBg: 0,
    roofTrimFg: 10,
    roofGlyphs: ['▒', '░', 'ƒ', '\\'],
    floorWoodFg: 6,
    floorStoneFg: 2,
    floorBg: 0,
    carpetFg: 2,
    carpetBg: 0,
    doorFg: 6,
    doorBg: 0,
    windowLitFg: 10,
    windowLitBg: 2,
    windowDarkFg: 2,
    windowDarkBg: 0,
    awningColors: [2, 6],
    mossChance: 0.42,
  },
  fey: {
    id: 'fey',
    wallTopFg: 13,
    wallTopBg: 5,
    wallFaceFg: 11,
    wallFaceBg: 1,
    wallMortarFg: 13,
    wallFaceGlyphs: ['▓', '♣', '║', '♦'],
    wallRimGlyphs: ['▀', '*', '♦', '▄'],
    roofLitFg: 13,
    roofLitBg: 5,
    roofShadeFg: 5,
    roofShadeBg: 1,
    roofTrimFg: 11,
    roofGlyphs: ['▒', '*', '♦', '/'],
    floorWoodFg: 3,
    floorStoneFg: 13,
    floorBg: 0,
    carpetFg: 13,
    carpetBg: 5,
    doorFg: 11,
    doorBg: 5,
    windowLitFg: 11,
    windowLitBg: 5,
    windowDarkFg: 13,
    windowDarkBg: 1,
    awningColors: [13, 11],
    mossChance: 0.25,
  },
  cave: {
    id: 'cave',
    wallTopFg: 7,
    wallTopBg: 8,
    wallFaceFg: 8,
    wallFaceBg: 0,
    wallMortarFg: 7,
    wallFaceGlyphs: ['║', '|', '¦', '▌'],
    wallRimGlyphs: ['▀', '▄', '/', '\\'],
    roofLitFg: 7,
    roofLitBg: 8,
    roofShadeFg: 8,
    roofShadeBg: 0,
    roofTrimFg: 15,
    roofGlyphs: ['▓', '█', '▒', '░'],
    floorWoodFg: 6,
    floorStoneFg: 8,
    floorBg: 0,
    carpetFg: 4,
    carpetBg: 0,
    doorFg: 6,
    doorBg: 0,
    windowLitFg: 14,
    windowLitBg: 0,
    windowDarkFg: 8,
    windowDarkBg: 0,
    awningColors: [7, 8],
    mossChance: 0.14,
  },
  mine: {
    id: 'mine',
    wallTopFg: 6,
    wallTopBg: 8,
    wallFaceFg: 6,
    wallFaceBg: 0,
    wallMortarFg: 7,
    wallFaceGlyphs: ['║', '▓', '¦', '╫'],
    wallRimGlyphs: ['▀', '═', '▄', '╦'],
    roofLitFg: 6,
    roofLitBg: 0,
    roofShadeFg: 8,
    roofShadeBg: 0,
    roofTrimFg: 14,
    roofGlyphs: ['▓', '▒', '═', '░'],
    floorWoodFg: 6,
    floorStoneFg: 7,
    floorBg: 0,
    carpetFg: 6,
    carpetBg: 0,
    doorFg: 14,
    doorBg: 6,
    windowLitFg: 14,
    windowLitBg: 6,
    windowDarkFg: 8,
    windowDarkBg: 0,
    awningColors: [6, 14],
    mossChance: 0.04,
  },
  crypt: {
    id: 'crypt',
    wallTopFg: 15,
    wallTopBg: 8,
    wallFaceFg: 8,
    wallFaceBg: 0,
    wallMortarFg: 7,
    wallFaceGlyphs: ['▓', '║', '¦', '▒'],
    wallRimGlyphs: ['▀', '▄', '═', '▓'],
    roofLitFg: 7,
    roofLitBg: 8,
    roofShadeFg: 8,
    roofShadeBg: 0,
    roofTrimFg: 12,
    roofGlyphs: ['█', '▓', '▒', '░'],
    floorWoodFg: 8,
    floorStoneFg: 7,
    floorBg: 0,
    carpetFg: 4,
    carpetBg: 0,
    doorFg: 12,
    doorBg: 8,
    windowLitFg: 12,
    windowLitBg: 4,
    windowDarkFg: 8,
    windowDarkBg: 0,
    awningColors: [4, 8],
    mossChance: 0.16,
  },
};

export function resolveSettlementStyle(kind: SettlementKind, biome: BiomeId): StructureStyleId {
  if (kind === 'ruin_village' || kind === 'shrine') return 'ruins';
  if (kind === 'castle' || kind === 'fort') return 'castle';
  if (kind === 'capital' || kind === 'city') return 'city';
  if (biome === 'tundra' || biome === 'frozen_plains' || biome === 'glacier') return 'frozen';
  if (biome === 'desert' || biome === 'savanna') return 'desert';
  if (biome === 'swamp') return 'swamp';
  if (biome === 'magical_forest') return 'fey';
  return 'village';
}

export function resolveDungeonStyle(theme: DungeonTheme): StructureStyleId {
  switch (theme) {
    case 'cave':
      return 'cave';
    case 'mine':
      return 'mine';
    case 'frozen_crypt':
      return 'frozen';
    case 'desert_tomb':
      return 'desert';
    case 'swamp_barrow':
      return 'swamp';
    case 'fey_grove':
      return 'fey';
    case 'castle_dungeon':
      return 'castle';
    case 'sunken_ruin':
    case 'ancient_ruin':
      return 'ruins';
    case 'volcanic_forge':
      return 'crypt';
  }
}

export interface BiomeColorRamp {
  groundBg: number;
  groundFgs: readonly [number, number, number, number]; // [shadow, mid, lit, accent]
  foliageFgs: readonly [number, number, number, number]; // [shade, mid, lit, bright]
  trunkFg: number;
  rockFgs: readonly [number, number, number]; // [shadow, mid, lit]
  grassDensity: number; // 0..1
  tuftChance: number;
}

export const BIOME_COLOR_RAMPS: Record<BiomeId, BiomeColorRamp> = {
  deep_ocean: { groundBg: 1, groundFgs: [1, 9, 9, 3], foliageFgs: [1, 9, 3, 11], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0, tuftChance: 0 },
  ocean: { groundBg: 1, groundFgs: [1, 3, 9, 11], foliageFgs: [3, 9, 11, 15], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0, tuftChance: 0 },
  coast: { groundBg: 0, groundFgs: [6, 6, 14, 15], foliageFgs: [2, 10, 14, 15], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.25, tuftChance: 0.08 },
  desert: { groundBg: 0, groundFgs: [6, 6, 14, 15], foliageFgs: [2, 10, 14, 6], trunkFg: 6, rockFgs: [6, 14, 7], grassDensity: 0.14, tuftChance: 0.05 },
  savanna: { groundBg: 0, groundFgs: [6, 6, 14, 10], foliageFgs: [2, 6, 14, 10], trunkFg: 6, rockFgs: [8, 6, 7], grassDensity: 0.48, tuftChance: 0.18 },
  plains: { groundBg: 0, groundFgs: [2, 2, 10, 14], foliageFgs: [2, 2, 10, 14], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.65, tuftChance: 0.22 },
  forest: { groundBg: 0, groundFgs: [2, 2, 10, 6], foliageFgs: [2, 2, 10, 14], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.6, tuftChance: 0.2 },
  dense_forest: { groundBg: 0, groundFgs: [2, 2, 10, 8], foliageFgs: [2, 2, 10, 3], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.55, tuftChance: 0.24 },
  jungle: { groundBg: 0, groundFgs: [2, 10, 10, 12], foliageFgs: [2, 10, 10, 14], trunkFg: 6, rockFgs: [8, 2, 7], grassDensity: 0.72, tuftChance: 0.3 },
  magical_forest: { groundBg: 0, groundFgs: [1, 3, 11, 13], foliageFgs: [3, 5, 11, 13], trunkFg: 7, rockFgs: [5, 13, 11], grassDensity: 0.58, tuftChance: 0.22 },
  giant_tree_forest: { groundBg: 0, groundFgs: [2, 2, 10, 6], foliageFgs: [2, 2, 10, 14], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.52, tuftChance: 0.2 },
  swamp: { groundBg: 0, groundFgs: [2, 2, 3, 6], foliageFgs: [2, 8, 10, 3], trunkFg: 8, rockFgs: [8, 2, 7], grassDensity: 0.62, tuftChance: 0.28 },
  taiga: { groundBg: 0, groundFgs: [3, 2, 10, 7], foliageFgs: [2, 3, 10, 7], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.42, tuftChance: 0.14 },
  tundra: { groundBg: 0, groundFgs: [8, 7, 11, 15], foliageFgs: [8, 7, 3, 15], trunkFg: 8, rockFgs: [8, 7, 15], grassDensity: 0.25, tuftChance: 0.08 },
  frozen_plains: { groundBg: 0, groundFgs: [7, 7, 15, 11], foliageFgs: [3, 7, 11, 15], trunkFg: 8, rockFgs: [3, 7, 15], grassDensity: 0.18, tuftChance: 0.05 },
  glacier: { groundBg: 0, groundFgs: [3, 11, 15, 9], foliageFgs: [3, 11, 15, 9], trunkFg: 7, rockFgs: [3, 11, 15], grassDensity: 0.1, tuftChance: 0.02 },
  hills: { groundBg: 0, groundFgs: [2, 6, 10, 7], foliageFgs: [2, 6, 10, 14], trunkFg: 6, rockFgs: [8, 7, 15], grassDensity: 0.45, tuftChance: 0.16 },
  mountains: { groundBg: 0, groundFgs: [8, 7, 7, 15], foliageFgs: [8, 2, 7, 15], trunkFg: 8, rockFgs: [8, 7, 15], grassDensity: 0.2, tuftChance: 0.06 },
  volcanic: { groundBg: 0, groundFgs: [8, 4, 12, 14], foliageFgs: [8, 4, 12, 6], trunkFg: 8, rockFgs: [8, 4, 12], grassDensity: 0.15, tuftChance: 0.04 },
  cursed: { groundBg: 0, groundFgs: [8, 5, 13, 7], foliageFgs: [8, 5, 13, 7], trunkFg: 8, rockFgs: [8, 5, 7], grassDensity: 0.3, tuftChance: 0.12 },
};

const ALPHA: SpriteCell = { ch: ' ', fg: 0, bg: 0, alpha: true };

function c(
  ch: string,
  fg: number,
  bg = 0,
  opts?: { solid?: boolean; rim?: boolean; core?: boolean; textured?: boolean }
): SpriteCell {
  return {
    ch,
    fg: fg & 15,
    bg: bg & 15,
    alpha: false,
    solid: opts?.solid ?? true,
    rim: opts?.rim ?? false,
    core: opts?.core ?? false,
    textured: opts?.textured ?? false,
  };
}

function parseAsciiSprite(
  id: string,
  rows: readonly string[],
  legend: Record<string, SpriteCell | null>,
  originY = rows.length - 1
): SpriteTemplate {
  const h = rows.length;
  const w = rows[0]?.length ?? 1;
  const cells: SpriteCell[] = new Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = rows[y] ?? '';
    for (let x = 0; x < w; x++) {
      const key = row[x] ?? ' ';
      const mapped = legend[key];
      cells[y * w + x] = mapped ? { ...mapped } : { ...ALPHA };
    }
  }
  return { id, w, h, originY, cells };
}

/**
 * Scales any 4x4-authored SpriteTemplate to 1x1, 3x3, 4x4, or 6x6 per tile.
 * - 1x1: picks representative core -> rim -> center non-alpha cell.
 * - 3x3: downscales with silhouette edge/core preservation so trunks, doors, and
 *        thin outlines do not disappear.
 * - 4x4: returns master cleanly.
 * - 6x6: upscales and injects deterministic per-cell micro-texture into repeated
 *        interior solid cells so 6x6 looks rich rather than 2x2 block rectangles.
 */
const SCALED_SPRITE_CACHE = new Map<string, SpriteTemplate>();

export function scaleSpriteTemplate(
  master: SpriteTemplate,
  tw: number,
  th: number,
  variantSeed = 0
): SpriteTemplate {
  if (tw === 4 && th === 4) return master;
  const cacheKey = `${master.id}@${tw}x${th}#${variantSeed & 7}`;
  const cached = SCALED_SPRITE_CACHE.get(cacheKey);
  if (cached) return cached;

  const targetW = Math.max(1, Math.round((master.w * tw) / 4));
  const targetH = Math.max(1, Math.round((master.h * th) / 4));
  const outCells: SpriteCell[] = new Array(targetW * targetH);

  if (tw === 1 && th === 1) {
    let best: SpriteCell | null = null;
    for (const cell of master.cells) {
      if (cell.alpha) continue;
      if (cell.core) {
        best = cell;
        break;
      }
      if (!best) best = cell;
    }
    const res: SpriteTemplate = {
      id: `${master.id}_1x1`,
      w: 1,
      h: 1,
      originY: 0,
      cells: [best ? { ...best } : { ...ALPHA }],
    };
    SCALED_SPRITE_CACHE.set(cacheKey, res);
    return res;
  }

  for (let ty = 0; ty < targetH; ty++) {
    const sy0 = Math.floor((ty * master.h) / targetH);
    const sy1 = Math.max(sy0 + 1, Math.ceil(((ty + 1) * master.h) / targetH));
    for (let tx = 0; tx < targetW; tx++) {
      const sx0 = Math.floor((tx * master.w) / targetW);
      const sx1 = Math.max(sx0 + 1, Math.ceil(((tx + 1) * master.w) / targetW));

      // Collect candidate master cells in source footprint; bias toward core, rim, then non-alpha
      let chosen: SpriteCell | null = null;
      let nonAlphaCount = 0;
      let totalCount = 0;
      for (let sy = sy0; sy < Math.min(master.h, sy1); sy++) {
        for (let sx = sx0; sx < Math.min(master.w, sx1); sx++) {
          totalCount++;
          const cell = master.cells[sy * master.w + sx]!;
          if (cell.alpha) continue;
          nonAlphaCount++;
          if (cell.core) {
            chosen = cell;
            break;
          }
          if (!chosen || (cell.rim && !chosen.rim)) {
            chosen = cell;
          }
        }
        if (chosen?.core) break;
      }

      if (!chosen || (nonAlphaCount * 2 < totalCount && !chosen.core && !chosen.rim)) {
        outCells[ty * targetW + tx] = { ...ALPHA };
      } else {
        const clone = { ...chosen };
        // Upscale micro-texture enrichment for 6x6
        if (tw >= 6 && !clone.core && !clone.rim && clone.textured) {
          const h = hash2D(variantSeed ^ 0x55a1, tx + master.w * 7, ty + master.h * 11);
          if (clone.ch === '▓' && h % 4 === 0) clone.ch = '▒';
          else if (clone.ch === '▒' && h % 5 === 0) clone.ch = '░';
          else if (clone.ch === '♣' && h % 3 === 0) clone.ch = h % 2 === 0 ? '♠' : '*';
          else if (clone.ch === '█' && h % 6 === 0) clone.ch = '▓';
          else if (clone.ch === '"' && h % 3 === 0) clone.ch = "'";
        }
        outCells[ty * targetW + tx] = clone;
      }
    }
  }

  const scaled: SpriteTemplate = {
    id: `${master.id}_${tw}x${th}`,
    w: targetW,
    h: targetH,
    originY: Math.max(0, Math.min(targetH - 1, Math.round((master.originY * targetH) / master.h))),
    cells: outCells,
  };
  SCALED_SPRITE_CACHE.set(cacheKey, scaled);
  return scaled;
}

// ---------------------------------------------------------------------------
// 4x4 MASTER TREES (2-3 row overhanging crown + trunk base) -> 6x6 or 8x7 cells
// ---------------------------------------------------------------------------

export type TreeFlavor = 'oak' | 'pine' | 'birch' | 'palm' | 'dead' | 'magic';

export function pickTreeFlavor(biome: BiomeId, tileHash: number): TreeFlavor {
  if (biome === 'taiga' || biome === 'tundra' || biome === 'mountains' || biome === 'frozen_plains') return 'pine';
  if (biome === 'coast' || biome === 'desert') return 'palm';
  if (biome === 'cursed' || biome === 'volcanic') return 'dead';
  if (biome === 'magical_forest') return 'magic';
  if (biome === 'swamp') return tileHash % 3 === 0 ? 'dead' : 'oak';
  if (biome === 'plains' || biome === 'forest' || biome === 'hills') {
    return tileHash % 4 === 0 ? 'birch' : tileHash % 3 === 0 ? 'pine' : 'oak';
  }
  return 'oak';
}

export function getTreeMaster(flavor: TreeFlavor, variantIdx: number, biome: BiomeId): SpriteTemplate {
  const ramp = BIOME_COLOR_RAMPS[biome] ?? BIOME_COLOR_RAMPS.plains;
  const [fShade, fMid, fLit, fBright] = ramp.foliageFgs;
  const trunk = ramp.trunkFg;
  const v = ((variantIdx % 4) + 4) % 4;
  const key = `tree_${flavor}_v${v}_${biome}`;

  if (flavor === 'pine') {
    const shapes = [
      ['..L...', '.LMm..', '.MMms.', 'LMmmss', 'Mmmsss', '..TT..'],
      ['...L..', '..LMm.', '.LMMms', 'LMmmss', 'Mmmsss', '..TT..'],
      ['..B...', '.LMMm.', 'LMMmss', '.MMms.', 'Mmmsss', '..TT..'],
      ['..L...', '.LMms.', 'LMMmss', 'Mmmsss', '.mmss.', '..TT..'],
    ];
    return parseAsciiSprite(
      key,
      shapes[v]!,
      {
        '.': null,
        B: c('^', fBright, 0, { rim: true }),
        L: c('▲', fLit, 0, { rim: true }),
        M: c('♠', fMid, 0, { textured: true }),
        m: c('♣', fMid, 0, { textured: true }),
        s: c('▓', fShade, 0, { textured: true }),
        T: c('║', trunk, 0, { core: true }),
      },
      5
    );
  }

  if (flavor === 'birch') {
    const shapes = [
      ['.BLL..', 'BLMMms', 'LMMmss', '.mmss.', '..WW..', '..WW..'],
      ['..LLB.', '.LMMms', 'BLMmss', '.mmss.', '..WW..', '..WW..'],
      ['.LLL..', 'LMMmms', 'MMmsss', '.mmss.', '..W...', '..W...'],
      ['.BLLL.', 'LMMmss', 'Mmmsss', '..ss..', '..WW..', '..WW..'],
    ];
    return parseAsciiSprite(
      key,
      shapes[v]!,
      {
        '.': null,
        B: c('♣', 14, 0, { rim: true }),
        L: c('♣', fLit, 0, { rim: true, textured: true }),
        M: c('♠', fMid, 0, { textured: true }),
        m: c('▒', fMid, 0, { textured: true }),
        s: c('▓', fShade, 0, { textured: true }),
        W: c('║', 15, 8, { core: true }),
      },
      5
    );
  }

  if (flavor === 'palm') {
    const shapes = [
      ['\\L.L/', '-BLB-', '/.s.\\', '..T..', '..T..', '..TT.'],
      ['\\L.B/', '-LLL-', '/.s.\\', '..T..', '...T.', '..TT.'],
      ['.L.L.', '\\BLB/', '/M.s\\', '..T..', '..T..', '.TT..'],
      ['/L.L\\', '-LML-', '.s.s.', '..T..', '..T..', '..TT.'],
    ];
    return parseAsciiSprite(
      key,
      shapes[v]!,
      {
        '.': null,
        B: c('*', fBright, 0, { rim: true }),
        L: c('¥', fLit, 0, { rim: true }),
        M: c('♣', fMid, 0, { textured: true }),
        s: c('▒', fShade, 0),
        '-': c('─', fLit, 0, { rim: true }),
        '/': c('/', fLit, 0, { rim: true }),
        '\\': c('\\', fMid, 0, { rim: true }),
        T: c('║', trunk, 0, { core: true }),
      },
      5
    );
  }

  if (flavor === 'dead') {
    const shapes = [
      ['\\..//', '.\\T/.', '..T..', '..T..', '.TT..'],
      ['..\\/.', './T\\.', '..T..', '.TT..', '..T..'],
      ['\\.../', '.\\T/.', '..T..', '..T..', '..TT.'],
      ['./.\\.', '..T..', '.\\T/.', '..T..', '..TT.'],
    ];
    return parseAsciiSprite(
      key,
      shapes[v]!,
      {
        '.': null,
        '/': c('/', 7, 0, { rim: true }),
        '\\': c('\\', 8, 0, { rim: true }),
        T: c('Γ', trunk, 0, { core: true }),
      },
      4
    );
  }

  if (flavor === 'magic') {
    const shapes = [
      ['.BLLL.', 'BLMMms', 'LMMmss', '.Dmss.', '..TT..', '..TT..'],
      ['..BLL.', 'LMMmDs', 'LMmmss', '.mmss.', '..TT..', '..TT..'],
      ['.LBLL.', 'LMmMms', 'DMmsss', '.mmss.', '..TT..', '..TT..'],
      ['.BLL..', 'LMMmDs', 'Lmmsss', '..ss..', '..TT..', '..TT..'],
    ];
    return parseAsciiSprite(
      key,
      shapes[v]!,
      {
        '.': null,
        B: c('*', 13, 0, { rim: true }),
        D: c('♦', 11, 0, { rim: true }),
        L: c('♣', 11, 0, { rim: true, textured: true }),
        M: c('♠', 13, 0, { textured: true }),
        m: c('▒', 5, 0, { textured: true }),
        s: c('▓', 1, 0, { textured: true }),
        T: c('║', 7, 0, { core: true }),
      },
      5
    );
  }

  // Default Oak / Jungle broad canopy
  const shapes = [
    ['.BLL..', 'BLMMms', 'LMMmss', '.Mmss.', '..TT..', '..TT..'],
    ['..LLL.', '.LMMms', 'LMMmss', 'Mmmsss', '..TT..', '..TT..'],
    ['.LLLL.', 'BLMmms', 'Lmmsss', '.mmss.', '..TT..', '..TT..'],
    ['..BLL.', '.LMMms', 'LMMmss', '.mmss.', '..TT..', '..TT..'],
  ];
  return parseAsciiSprite(
    key,
    shapes[v]!,
    {
      '.': null,
      B: c('♣', fBright, 0, { rim: true }),
      L: c('♣', fLit, 0, { rim: true, textured: true }),
      M: c('♠', fMid, 0, { textured: true }),
      m: c('▓', fMid, 0, { textured: true }),
      s: c('▒', fShade, 0, { textured: true }),
      T: c('║', trunk, 0, { core: true }),
    },
    5
  );
}

// ---------------------------------------------------------------------------
// BOULDERS, CRYSTALS, BUSHES, FLOWERS, CAMPFIRES, PROPS (4x4 MASTER)
// ---------------------------------------------------------------------------

export function getBoulderMaster(variantIdx: number, biome: BiomeId): SpriteTemplate {
  const ramp = BIOME_COLOR_RAMPS[biome] ?? BIOME_COLOR_RAMPS.mountains;
  const [rS, rM, rL] = ramp.rockFgs;
  const v = ((variantIdx % 4) + 4) % 4;
  const shapes = [
    ['....', '.LM.', 'LMms', '.ss.'],
    ['....', '..L.', '.LMs', 'MMss'],
    ['....', '.LL.', 'LMms', '.mss'],
    ['....', '.M..', 'LMms', 'Mmss'],
  ];
  return parseAsciiSprite(
    `boulder_v${v}_${biome}`,
    shapes[v]!,
    {
      '.': null,
      L: c('▄', rL, 0, { rim: true }),
      M: c('█', rM, 0, { core: true, textured: true }),
      m: c('▓', rM, 0, { textured: true }),
      s: c('▒', rS, 0),
    },
    3
  );
}

export function getCrystalMaster(variantIdx: number): SpriteTemplate {
  const v = ((variantIdx % 3) + 3) % 3;
  const shapes = [
    ['..D.', '.dD.', '.DDm', '..m.'],
    ['.D..', '.Dd.', 'mDD.', '.m..'],
    ['..D.', 'dDD.', '.Dm.', '..m.'],
  ];
  return parseAsciiSprite(
    `crystal_v${v}`,
    shapes[v]!,
    {
      '.': null,
      D: c('♦', 11, 0, { core: true, rim: true }),
      d: c('♦', 13, 0, { rim: true }),
      m: c('▲', 3, 0),
    },
    3
  );
}

export function getBushMaster(variantIdx: number, biome: BiomeId): SpriteTemplate {
  const ramp = BIOME_COLOR_RAMPS[biome] ?? BIOME_COLOR_RAMPS.plains;
  const [fShade, fMid, fLit] = ramp.foliageFgs;
  const v = ((variantIdx % 4) + 4) % 4;
  const shapes = [
    ['....', '.Lm.', 'LMms', '.ss.'],
    ['....', '..L.', 'LMMs', '.ms.'],
    ['....', '.LL.', '.Mms', '.ss.'],
    ['....', '.LM.', 'Lms.', '....'],
  ];
  return parseAsciiSprite(
    `bush_v${v}_${biome}`,
    shapes[v]!,
    {
      '.': null,
      L: c('♣', fLit, 0, { rim: true }),
      M: c('♠', fMid, 0, { textured: true }),
      m: c('"', fMid, 0),
      s: c('▒', fShade, 0),
    },
    3
  );
}

export function getChestMaster(opened: boolean): SpriteTemplate {
  if (opened) {
    return parseAsciiSprite(
      'chest_open',
      ['....', '.TT.', '│OO│', '└──┘'],
      {
        '.': null,
        T: c('▀', 6, 0, { rim: true }),
        '│': c('│', 6, 0),
        O: c(' ', 0, 0),
        '└': c('└', 6, 0),
        '─': c('─', 6, 0),
        '┘': c('┘', 6, 0),
      },
      3
    );
  }
  return parseAsciiSprite(
    'chest_closed',
    ['....', '.TT.', '│L││', '└──┘'],
    {
      '.': null,
      T: c('▄', 14, 6, { rim: true }),
      L: c('■', 14, 6, { core: true }),
      '│': c('▓', 6, 0),
      '└': c('└', 6, 0),
      '─': c('─', 6, 0),
      '┘': c('┘', 6, 0),
    },
    3
  );
}

export function getWellMaster(style: StructureStyleId): SpriteTemplate {
  const st = STRUCTURE_STYLES[style];
  return parseAsciiSprite(
    `well_${style}`,
    ['┌──┐', '│..│', '█WW█', '▀██▀'],
    {
      '.': null,
      '┌': c('┌', st.roofTrimFg, 0, { rim: true }),
      '─': c('─', st.roofLitFg, 0, { rim: true }),
      '┐': c('┐', st.roofTrimFg, 0, { rim: true }),
      '│': c('│', 6, 0),
      '█': c('▓', st.wallFaceFg, st.wallFaceBg),
      W: c('≈', 11, 1, { core: true }),
      '▀': c('▀', st.wallFaceFg, 0),
    },
    3
  );
}

export function getSignpostMaster(): SpriteTemplate {
  return parseAsciiSprite(
    'signpost',
    ['....', '┌──┐', '│P═│', '.│..'],
    {
      '.': null,
      '┌': c('┌', 14, 6, { rim: true }),
      '─': c('─', 14, 6, { rim: true }),
      '┐': c('┐', 14, 6, { rim: true }),
      '│': c('│', 6, 0),
      P: c('P', 14, 6, { core: true }),
      '═': c('═', 15, 6),
    },
    3
  );
}

export function getFountainMaster(frame: 0 | 1): SpriteTemplate {
  const rows =
    frame === 0
      ? ['.~~.', '│☼*│', '█~~█', '▀▀▀▀']
      : ['.≈≈.', '│*☼│', '█≈≈█', '▀▀▀▀'];
  return parseAsciiSprite(
    `fountain_f${frame}`,
    rows,
    {
      '.': null,
      '~': c('~', 11, 1, { core: true }),
      '≈': c('≈', 15, 3, { core: true }),
      '☼': c('☼', 15, 3, { rim: true }),
      '*': c('*', 11, 1),
      '│': c('│', 7, 1),
      '█': c('▓', 15, 8),
      '▀': c('▀', 7, 0),
    },
    3
  );
}

export function getCampfireMaster(frame: 0 | 1): SpriteTemplate {
  const rows =
    frame === 0
      ? ['..*.', '.☼*s', '.==.', '....']
      : ['.*..', '.*☼s', '.==.', '....'];
  return parseAsciiSprite(
    `campfire_f${frame}`,
    rows,
    {
      '.': null,
      '*': c('*', 12, 0, { rim: true }),
      '☼': c('☼', 14, 0, { core: true }),
      s: c('*', 6, 0),
      '=': c('═', 6, 0),
    },
    2
  );
}

// ---------------------------------------------------------------------------
// INTERIOR FURNITURE (4x4 MASTER PER TILE)
// ---------------------------------------------------------------------------

export function getFurnitureMaster(
  kind:
    | 'bed'
    | 'table'
    | 'chair'
    | 'barrel'
    | 'crate'
    | 'shelf'
    | 'cauldron'
    | 'plant'
    | 'hearth'
    | 'anvil'
    | 'altar'
    | 'board'
    | 'counter'
    | 'stairs_up'
    | 'stairs_down'
    | 'gravestone',
  frame: 0 | 1 = 0
): SpriteTemplate {
  switch (kind) {
    case 'bed':
      return parseAsciiSprite(
        'furn_bed',
        ['┌PP┐', '│BB│', '│BB│', '└──┘'],
        {
          P: c('▄', 15, 4, { rim: true }),
          B: c('▒', 12, 4, { core: true, textured: true }),
          '┌': c('┌', 6, 0),
          '┐': c('┐', 6, 0),
          '└': c('└', 6, 0),
          '┘': c('┘', 6, 0),
          '│': c('│', 6, 0),
          '─': c('─', 6, 0),
        },
        3
      );
    case 'table':
      return parseAsciiSprite(
        'furn_table',
        ['....', '┌──┐', '│M○│', '│..│'],
        {
          '.': null,
          '┌': c('┌', 14, 6, { rim: true }),
          '┐': c('┐', 14, 6, { rim: true }),
          '─': c('─', 14, 6, { rim: true }),
          '│': c('│', 6, 0),
          M: c('╦', 6, 0, { core: true }),
          '○': c('○', 15, 6),
        },
        3
      );
    case 'chair':
      return parseAsciiSprite(
        'furn_chair',
        ['....', '.│..', '.├─.', '.││.'],
        { '.': null, '│': c('│', 6, 0), '├': c('h', 14, 0, { core: true }), '─': c('─', 6, 0) },
        3
      );
    case 'barrel':
      return parseAsciiSprite(
        'furn_barrel',
        ['....', '.┌┐.', '│Θ│.', '.└┘.'],
        { '.': null, '┌': c('┌', 14, 0), '┐': c('┐', 14, 0), '│': c('│', 6, 0), Θ: c('Θ', 6, 0, { core: true }), '└': c('└', 6, 0), '┘': c('┘', 6, 0) },
        3
      );
    case 'crate':
      return parseAsciiSprite(
        'furn_crate',
        ['....', '┌──┐', '│\\/│', '└──┘'],
        { '.': null, '┌': c('┌', 14, 6), '┐': c('┐', 14, 6), '─': c('─', 14, 6), '│': c('│', 6, 6), '\\': c('\\', 6, 0), '/': c('/', 6, 0, { core: true }), '└': c('└', 6, 0), '┘': c('┘', 6, 0) },
        3
      );
    case 'shelf':
      return parseAsciiSprite(
        'furn_shelf',
        ['┌──┐', '│≡││', '│▌▐│', '└──┘'],
        { '┌': c('┌', 6, 0), '┐': c('┐', 6, 0), '─': c('─', 6, 0), '│': c('│', 6, 0), '≡': c('≡', 14, 0, { core: true }), '▌': c('▌', 12, 0), '▐': c('▐', 11, 0), '└': c('└', 6, 0), '┘': c('┘', 6, 0) },
        3
      );
    case 'cauldron':
      return parseAsciiSprite(
        'furn_cauldron',
        [frame === 0 ? '.°..' : '..°.', '.&&.', '│▓▓│', '.▀▀.'],
        { '.': null, '°': c('°', 10, 0), '&': c('≈', 10, 2, { core: true }), '│': c('│', 8, 0), '▓': c('▓', 8, 0), '▀': c('▀', 8, 0) },
        3
      );
    case 'plant':
      return parseAsciiSprite(
        'furn_plant',
        ['.♣..', '♣♀♣.', '.▓..', '.▀..'],
        { '.': null, '♣': c('♣', 10, 0, { rim: true }), '♀': c('♀', 14, 0, { core: true }), '▓': c('▓', 6, 0), '▀': c('▀', 6, 0) },
        3
      );
    case 'hearth':
      return parseAsciiSprite(
        'furn_hearth',
        ['█▀▀█', frame === 0 ? '█*☼█' : '█☼*█', '█══█', '▀▀▀▀'],
        { '█': c('▓', 7, 8), '▀': c('▀', 8, 0), '*': c('*', 12, 0), '☼': c('☼', 14, 4, { core: true }), '═': c('═', 12, 4) },
        3
      );
    case 'anvil':
      return parseAsciiSprite(
        'furn_anvil',
        ['....', '▀▀▀▄', '.TT.', '.▀▀.'],
        { '.': null, '▀': c('▀', 15, 8, { rim: true }), '▄': c('▄', 7, 0), T: c('█', 8, 0, { core: true }) },
        3
      );
    case 'altar':
      return parseAsciiSprite(
        'furn_altar',
        ['.*..', '╔══╗', '║±±║', '╚══╝'],
        { '.': null, '*': c('*', 14, 0, { rim: true }), '╔': c('╔', 15, 0), '╗': c('╗', 15, 0), '═': c('═', 15, 0), '║': c('║', 7, 0), '±': c('±', 13, 0, { core: true }), '╚': c('╚', 7, 0), '╝': c('╝', 7, 0) },
        3
      );
    case 'board':
      return parseAsciiSprite(
        'furn_board',
        ['┌──┐', '│≡!│', '│≡≡│', '.││.'],
        { '.': null, '┌': c('┌', 6, 0), '┐': c('┐', 6, 0), '─': c('─', 6, 0), '│': c('│', 6, 0), '≡': c('≡', 15, 6), '!': c('!', 14, 6, { core: true }) },
        3
      );
    case 'counter':
      return parseAsciiSprite(
        'furn_counter',
        ['....', '════', '▒WW▒', '▀▀▀▀'],
        { '.': null, '═': c('═', 14, 6, { core: true, rim: true }), '▒': c('▒', 6, 0), W: c('▓', 6, 0), '▀': c('▀', 6, 0) },
        3
      );
    case 'stairs_up':
      return parseAsciiSprite(
        'furn_stairs_up',
        ['▄▄▄▄', '▀▀↑▀', '▄▄▄▄', '▀▀▀▀'],
        { '▄': c('▄', 15, 8), '▀': c('▀', 7, 0), '↑': c('↑', 14, 8, { core: true }) },
        3
      );
    case 'stairs_down':
      return parseAsciiSprite(
        'furn_stairs_down',
        ['▄▄▄▄', '▀↓▀▀', '░░░░', '....'],
        { '.': null, '▄': c('▄', 8, 0), '▀': c('▀', 7, 0), '↓': c('↓', 14, 0, { core: true }), '░': c('░', 8, 0) },
        3
      );
    case 'gravestone':
      return parseAsciiSprite(
        'furn_grave',
        ['.∩..', '│†│.', '▀▀▀.', '....'],
        { '.': null, '∩': c('∩', 7, 0, { rim: true }), '│': c('│', 8, 0), '†': c('†', 15, 0, { core: true }), '▀': c('▀', 8, 0) },
        2
      );
  }
}

// ---------------------------------------------------------------------------
// PLAYER SPRITE (2x3 at 4x4, centered '^' core, 2 walk frames)
// ---------------------------------------------------------------------------

export function getPlayerSprite(colorVga: number, walkFrame: 0 | 1, tw: number, th: number): SpriteTemplate {
  const rows =
    walkFrame === 0
      ? ['.O', '^|', '│/']
      : ['O.', '|^', '\\│'];
  const master = parseAsciiSprite(
    `player_${colorVga}_f${walkFrame}`,
    rows,
    {
      '.': null,
      O: c('☺', colorVga, 0, { rim: true }),
      '^': c('^', colorVga, 0, { core: true }),
      '|': c('║', colorVga === 15 ? 7 : 15, 0),
      '│': c('│', 7, 0),
      '/': c('/', 6, 0),
      '\\': c('\\', 6, 0),
    },
    2
  );
  if (tw === 1 && th === 1) {
    return {
      id: 'player_1x1',
      w: 1,
      h: 1,
      originY: 0,
      cells: [c('^', colorVga, 0, { core: true })],
    };
  }
  const scaled = scaleSpriteTemplate(master, tw, th, walkFrame);
  // Guarantee bright '^' core is present in scaled player sprite
  const hasCore = scaled.cells.some((cell) => cell.ch === '^');
  if (!hasCore && scaled.cells.length > 0) {
    const midIdx = Math.floor(scaled.h / 2) * scaled.w + Math.floor(scaled.w / 2);
    const mutableCells = [...scaled.cells];
    mutableCells[midIdx] = c('^', colorVga, 0, { core: true });
    return { ...scaled, cells: mutableCells };
  }
  return scaled;
}

// ---------------------------------------------------------------------------
// CREATURE & NPC SPRITES (2x1 .. 8x6, walk frames 0/1, semantic VGA colors)
// ---------------------------------------------------------------------------

export type CreatureVisualKey =
  | 'small_critter'
  | 'slime_bug'
  | 'quadruped'
  | 'deer_stag'
  | 'humanoid_npc'
  | 'humanoid_hostile'
  | 'large_beast'
  | 'ogre_troll'
  | 'dragon_boss';

export function resolveCreatureVisual(
  kind: EntityKind,
  name: string,
  npcRole: NpcRole | undefined,
  hostile: boolean,
  fg: number
): { key: CreatureVisualKey; primaryFg: number; accentFg: number } {
  const upper = name.toUpperCase();
  if (kind === 'boss' || upper.includes('DRAKE') || upper.includes('LEVIATHAN') || upper.includes('DRAGON')) {
    return { key: 'dragon_boss', primaryFg: hostile ? 12 : fg, accentFg: 14 };
  }
  if (kind === 'npc') {
    if (hostile || npcRole === 'bandit') {
      return { key: 'humanoid_hostile', primaryFg: 12, accentFg: 4 };
    }
    const npcColor =
      npcRole === 'guard'
        ? 11
        : npcRole === 'questgiver' || npcRole === 'noble'
          ? 14
          : npcRole === 'alchemist'
            ? 13
            : npcRole === 'blacksmith'
              ? 6
              : 15;
    return { key: 'humanoid_npc', primaryFg: npcColor, accentFg: 7 };
  }
  if (upper.includes('RAT') || upper.includes('BAT') || upper.includes('RABBIT') || upper.includes('CHICKEN') || upper.includes('VIPER')) {
    return {
      key: 'small_critter',
      primaryFg: hostile ? 12 : upper.includes('RABBIT') ? 15 : 6,
      accentFg: hostile ? 14 : 7,
    };
  }
  if (upper.includes('SLIME') || upper.includes('SPIDER') || upper.includes('SCORPION') || upper.includes('CRAB') || upper.includes('SCARAB') || upper.includes('LEECH')) {
    return {
      key: 'slime_bug',
      primaryFg: upper.includes('SLIME') ? 10 : 12,
      accentFg: upper.includes('SLIME') ? 2 : 14,
    };
  }
  if (upper.includes('DEER') || upper.includes('STAG')) {
    return { key: 'deer_stag', primaryFg: 6, accentFg: 14 };
  }
  if (upper.includes('WOLF') || upper.includes('BOAR') || upper.includes('SHEEP') || upper.includes('JACKAL') || upper.includes('HOUND') || upper.includes('PANTHER')) {
    return {
      key: 'quadruped',
      primaryFg: hostile ? (upper.includes('WOLF') ? 7 : 12) : 15,
      accentFg: hostile ? 4 : 6,
    };
  }
  if (upper.includes('BEAR') || upper.includes('BEAST')) {
    return { key: 'large_beast', primaryFg: upper.includes('ICE') ? 15 : 6, accentFg: 12 };
  }
  if (upper.includes('TROLL') || upper.includes('GOLEM') || upper.includes('OGRE') || upper.includes('WRAITH') || upper.includes('EXECUTIONER')) {
    return { key: 'ogre_troll', primaryFg: 12, accentFg: 14 };
  }
  return {
    key: hostile ? 'humanoid_hostile' : 'humanoid_npc',
    primaryFg: hostile ? 12 : 7,
    accentFg: hostile ? 14 : 15,
  };
}

export function getCreatureSprite(
  kind: EntityKind,
  name: string,
  npcRole: NpcRole | undefined,
  hostile: boolean,
  baseFg: number,
  walkFrame: 0 | 1,
  tw: number,
  th: number,
  glyphFallback: string
): SpriteTemplate {
  if (tw === 1 && th === 1) {
    return {
      id: `ent_1x1_${glyphFallback}`,
      w: 1,
      h: 1,
      originY: 0,
      cells: [c(glyphFallback, baseFg, 0, { core: true })],
    };
  }

  const vis = resolveCreatureVisual(kind, name, npcRole, hostile, baseFg);
  const p = vis.primaryFg;
  const a = vis.accentFg;
  const id = `cre_${vis.key}_${p}_f${walkFrame}`;

  let master: SpriteTemplate;
  if (vis.key === 'small_critter') {
    master = parseAsciiSprite(
      id,
      [walkFrame === 0 ? 'co' : 'oc'],
      {
        c: c(glyphFallback, p, 0, { core: true }),
        o: c('~', a, 0),
      },
      0
    );
    return master; // 2x1 naturally crisp at 3x3/4x4/6x6
  } else if (vis.key === 'slime_bug') {
    master = parseAsciiSprite(
      id,
      walkFrame === 0 ? ['oO', '══'] : ['Oo', '~~'],
      {
        o: c('o', a, 0, { rim: true }),
        O: c(glyphFallback, p, 0, { core: true }),
        '═': c('▄', p, 0),
        '~': c('~', a, 0),
      },
      1
    );
    return master; // 2x2
  } else if (vis.key === 'quadruped') {
    master = parseAsciiSprite(
      id,
      walkFrame === 0 ? ['o═╗', '/ \\'] : ['o═╗', '| |'],
      {
        o: c(glyphFallback, a, 0, { core: true }),
        '═': c('▓', p, 0),
        '╗': c('┐', p, 0),
        '/': c('/', p, 0),
        '\\': c('\\', p, 0),
        '|': c('│', p, 0),
        ' ': null,
      },
      1
    );
    return master; // 3x2
  } else if (vis.key === 'deer_stag') {
    master = parseAsciiSprite(
      id,
      walkFrame === 0 ? ['\\ /', '.o═', '/ \\'] : ['\\ /', '.o═', '| |'],
      {
        '.': null,
        ' ': null,
        '/': c('/', a, 0),
        '\\': c('\\', a, 0),
        o: c('d', p, 0, { core: true }),
        '═': c('▓', p, 0),
        '|': c('│', p, 0),
      },
      2
    );
    return master; // 3x3
  } else if (vis.key === 'large_beast') {
    master = parseAsciiSprite(
      id,
      walkFrame === 0 ? ['.O█.', 'B▓▓B', '/||\\'] : ['.O█.', 'B▓▓B', '|/\\|'],
      {
        '.': null,
        O: c(glyphFallback, a, 0, { core: true }),
        '█': c('█', p, 0),
        B: c('▓', p, 0),
        '▓': c('▓', p, 0),
        '/': c('/', p, 0),
        '\\': c('\\', p, 0),
        '|': c('│', p, 0),
      },
      2
    );
    return master; // 4x3
  } else if (vis.key === 'ogre_troll') {
    master = parseAsciiSprite(
      id,
      walkFrame === 0 ? ['.OO.', '/██\\', '│▓▓│', './/\\'] : ['.OO.', '/██\\', '│▓▓│', '.\\\\/'],
      {
        '.': null,
        O: c(glyphFallback, a, 0, { core: true }),
        '/': c('/', a, 0),
        '\\': c('\\', a, 0),
        '█': c('█', p, 0),
        '▓': c('▓', p, 0),
        '│': c('║', p, 0),
      },
      3
    );
    return master; // 4x4
  } else if (vis.key === 'dragon_boss') {
    master = parseAsciiSprite(
      id,
      walkFrame === 0
        ? ['/\\..//\\', '◄▓████►', '.║Ω██║.', '..║▓▓║.', './\\../\\']
        : ['.\\..//.', '◄▓████►', '.║Ω██║.', '..║▓▓║.', '.\\/..\\/.'],
      {
        '.': null,
        '/': c('/', a, 0, { rim: true }),
        '\\': c('\\', a, 0, { rim: true }),
        '◄': c('◄', p, 0, { rim: true }),
        '►': c('►', p, 0, { rim: true }),
        '▓': c('▓', p, 0),
        '█': c('█', p, 0),
        'Ω': c('Ω', 14, 4, { core: true }),
        '║': c('║', a, 0),
      },
      4
    );
    return master; // 7x5
  }

  // Humanoid NPC / Hostile (3x3)
  master = parseAsciiSprite(
    id,
    walkFrame === 0 ? ['.O.', '/█\\', '/ \\'] : ['.O.', '/█\\', '| |'],
    {
      '.': null,
      ' ': null,
      O: c(glyphFallback, p, 0, { core: true }),
      '/': c('/', a, 0),
      '\\': c('\\', a, 0),
      '█': c('▓', p, 0),
      '|': c('│', a, 0),
    },
    2
  );
  return master;
}

export function getItemSparkleCell(fg: number, ch: string, tick: number): SpriteCell {
  const sparkle = tick % 2 === 0;
  return c(sparkle ? ch : '*', sparkle ? fg : 14, 0, { core: true });
}
