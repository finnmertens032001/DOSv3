/**
 * ============================================================================
 * CRYPT OF ECHOES III — MASTER CONFIGURATION, GLYPH TABLES, BIOMES & KEY MAP
 * True MS-DOS CP437 1-tile-per-cell visual layer (132x50 default, 132x60, 80x50),
 * editable biome ground glyph tables, hue-stepping VGA palette ramps,
 * structure styles, world sizes, combat/stat formulas, and event.code bindings.
 * ============================================================================
 */

import type { TextModeSpec } from '../../engine/textMode';

export type WorldSizeId = 'island' | 'archipelago' | 'continent' | 'multicontinent';
export type SeaLevelPreset = 'low' | 'normal' | 'high';
export type Crypt3DisplayModeId = '132x50' | '132x60' | '80x50';

export interface Crypt3DisplayModeSpec {
  id: Crypt3DisplayModeId;
  cols: number;
  rows: number;
  fontKey: 'vga8x8';
  cellW: number;
  cellH: number;
  width: number;
  height: number;
  label: string;
}

export const CRYPT3_DISPLAY_MODES: Record<Crypt3DisplayModeId, Crypt3DisplayModeSpec> = {
  '132x50': {
    id: '132x50',
    cols: 132,
    rows: 50,
    fontKey: 'vga8x8',
    cellW: 8,
    cellH: 8,
    width: 1056,
    height: 400,
    label: '132x50 (DEFAULT)',
  },
  '132x60': {
    id: '132x60',
    cols: 132,
    rows: 60,
    fontKey: 'vga8x8',
    cellW: 8,
    cellH: 8,
    width: 1056,
    height: 480,
    label: '132x60 (TALL)',
  },
  '80x50': {
    id: '80x50',
    cols: 80,
    rows: 50,
    fontKey: 'vga8x8',
    cellW: 8,
    cellH: 8,
    width: 640,
    height: 400,
    label: '80x50 (CLASSIC)',
  },
};

export const CRYPT3_DISPLAY_MODE_ORDER: readonly Crypt3DisplayModeId[] = [
  '132x50',
  '132x60',
  '80x50',
];

export const DISPLAY_MODE_DEFAULTS = {
  defaultDisplayMode: '132x50' as Crypt3DisplayModeId,
  waterAnimHz: 1.5,
  fireAnimHz: 3.2,
  windAnimHz: 2.0,
  sparkleAnimHz: 1.8,
  smokeAnimHz: 2.0,
  stepCooldownSec: 0.115,
} as const;

export function toTextModeSpec(spec: Crypt3DisplayModeSpec): TextModeSpec {
  return {
    id: spec.id,
    cols: spec.cols,
    rows: spec.rows,
    fontKey: spec.fontKey,
    cellW: spec.cellW,
    cellH: spec.cellH,
    width: spec.width,
    height: spec.height,
    hSyncKhz: 31.5,
    vSyncHz: 70.0,
    label: spec.label,
  };
}

/**
 * Hue-preserving 16-color VGA foreground stepping table.
 * Night/weather steps down (-1), torchlight/campfires step up (+1).
 * Map background stays BLACK (0) everywhere.
 */
const TONE_DIM: readonly number[] = [
  0, // 0 black -> 0
  1, // 1 blue -> 1
  2, // 2 green -> 2
  3, // 3 cyan -> 3
  4, // 4 red -> 4
  5, // 5 magenta -> 5
  6, // 6 brown -> 6
  8, // 7 light gray -> 8 dark gray
  8, // 8 dark gray -> 8
  1, // 9 bright blue -> 1 blue
  2, // 10 bright green -> 2 green
  3, // 11 bright cyan -> 3 cyan
  4, // 12 bright red -> 4 red
  5, // 13 bright magenta -> 5 magenta
  6, // 14 yellow -> 6 brown
  7, // 15 white -> 7 light gray
];

const TONE_BRIGHT: readonly number[] = [
  8, // 0 black -> 8 dark gray
  9, // 1 blue -> 9 bright blue
  10, // 2 green -> 10 bright green
  11, // 3 cyan -> 11 bright cyan
  12, // 4 red -> 12 bright red
  13, // 5 magenta -> 13 bright magenta
  14, // 6 brown -> 14 yellow
  15, // 7 light gray -> 15 white
  7, // 8 dark gray -> 7 light gray
  9, // 9 bright blue -> 9
  10, // 10 bright green -> 10
  11, // 11 bright cyan -> 11
  12, // 12 bright red -> 12
  13, // 13 bright magenta -> 13
  14, // 14 yellow -> 14
  15, // 15 white -> 15
];

export function stepVgaTone(fg: number, delta: -1 | 0 | 1): number {
  const idx = fg & 15;
  if (delta < 0) return TONE_DIM[idx]!;
  if (delta > 0) return TONE_BRIGHT[idx]!;
  return idx;
}

export interface WorldSizeSpec {
  id: WorldSizeId;
  label: string;
  width: number;
  height: number;
  plateCount: number;
  realmRange: readonly [number, number];
  islandMode: 'single' | 'archipelago' | 'continent' | 'multi';
  settlementBudget: number;
  dungeonBudget: number;
}

export const WORLD_SIZES: Record<WorldSizeId, WorldSizeSpec> = {
  island: {
    id: 'island',
    label: 'SINGLE ISLAND',
    width: 768,
    height: 768,
    plateCount: 8,
    realmRange: [1, 2],
    islandMode: 'single',
    settlementBudget: 14,
    dungeonBudget: 10,
  },
  archipelago: {
    id: 'archipelago',
    label: 'ARCHIPELAGO',
    width: 1536,
    height: 1536,
    plateCount: 18,
    realmRange: [2, 4],
    islandMode: 'archipelago',
    settlementBudget: 28,
    dungeonBudget: 22,
  },
  continent: {
    id: 'continent',
    label: 'CONTINENT',
    width: 3072,
    height: 2048,
    plateCount: 28,
    realmRange: [4, 6],
    islandMode: 'continent',
    settlementBudget: 48,
    dungeonBudget: 38,
  },
  multicontinent: {
    id: 'multicontinent',
    label: 'MULTI-CONTINENT WORLD',
    width: 6144,
    height: 4096,
    plateCount: 44,
    realmRange: [5, 8],
    islandMode: 'multi',
    settlementBudget: 84,
    dungeonBudget: 72,
  },
};

export const WORLD_SIZE_ORDER: readonly WorldSizeId[] = [
  'island',
  'archipelago',
  'continent',
  'multicontinent',
];

export const SEA_LEVEL_CONFIG: Record<SeaLevelPreset, { label: string; landFraction: number }> = {
  low: { label: 'LOW', landFraction: 0.66 },
  normal: { label: 'NORMAL', landFraction: 0.48 },
  high: { label: 'HIGH', landFraction: 0.34 },
};

export const WORLD_GEN_PARAMS = {
  macroSampleStep: 8, // 1 macro sample per 8x8 world tiles
  chunkSize: 64, // 64x64 tiles per chunk
  chunkCacheMaxBytes: 40 * 1024 * 1024, // ~40 MB LRU budget
  chunkBytesEstimate: 64 * 64 * 24,
  activeChunkRadius: 2, // simulate entities in (2r+1)^2 chunks around player
  erosionPasses: 2,
  erosionRate: 0.24,
  riverFlowThreshold: 9,
  leylineThreshold: 0.72,
  roadBridgeMaxWaterSpan: 12,
};

export const PLAYER_CONFIG = {
  walkSpeedTilesPerSec: 4.8,
  sprintDrainMultiplier: 1.0,
  startGold: 25,
  baseStat: 5,
  statPointsPerLevel: 5,
  maxLevel: 50,
  dayLengthSimSeconds: 24 * 60, // 24 real-time minutes per full day-night cycle
  hungerDrainPerSec: 0.055,
  hungerCombatDrainExtra: 0.08,
  epRegenPerSec: 1.6,
  lowFoodEpRegenFactor: 0.35,
  starvingHpDrainPerSec: 0.45,
  coldHpDrainPerSec: 0.35,
  heatHpDrainPerSec: 0.35,
  inventoryCapacity: 60, // 12 cols x 5 rows
  inventoryCols: 12,
  inventoryRows: 5,
  maxActiveQuests: 8,
  torchBurnSeconds: 420,
  lanternBurnSeconds: 1800,
  baseFovOutsideDay: 18,
  baseFovOutsideNight: 9,
  baseFovDungeonDark: 4,
  torchFovRadius: 9,
  lanternFovRadius: 12,
  dungeonMonstersRespawn: false,
  respawnGoldPenalty: 0.1,
};

export function calcMaxHp(vitality: number, level: number): number {
  return 20 + vitality * 5 + level * 3;
}

export function calcMaxEp(energy: number): number {
  return 10 + energy * 4;
}

export function calcExpToNext(level: number): number {
  return Math.floor(40 + level * level * 14 + level * 22);
}

export const SKILL_CONFIG = [
  {
    id: 'power_strike' as const,
    slot: 1,
    name: 'POWER STRIKE',
    unlockLevel: 1,
    epCost: 6,
    cooldown: 3.5,
    damageMult: 1.85,
    desc: 'Heavy blow for 185% weapon damage + knockback.',
  },
  {
    id: 'heal' as const,
    slot: 2,
    name: 'MEND WOUNDS',
    unlockLevel: 5,
    epCost: 10,
    cooldown: 6.0,
    healBase: 14,
    desc: 'Channel vitality to restore HP.',
  },
  {
    id: 'guard' as const,
    slot: 3,
    name: 'IRON GUARD',
    unlockLevel: 10,
    epCost: 8,
    cooldown: 9.0,
    duration: 5.0,
    defBonus: 8,
    desc: 'Raise defense by +8 for 5s and halve incoming hits.',
  },
  {
    id: 'whirlwind' as const,
    slot: 4,
    name: 'WHIRLWIND',
    unlockLevel: 20,
    epCost: 14,
    cooldown: 7.0,
    damageMult: 1.45,
    desc: 'Strike all adjacent enemies in one sweeping arc.',
  },
] as const;

export const DISPLAY_MODES_SUPPORTED: readonly Crypt3DisplayModeId[] = CRYPT3_DISPLAY_MODE_ORDER;

export interface PlayerColorSwatch {
  name: string;
  vga: number;
  lumaTag: string;
}

export const PLAYER_COLOR_SWATCHES: readonly PlayerColorSwatch[] = [
  { name: 'BRIGHT WHITE', vga: 15, lumaTag: 'HI' },
  { name: 'YELLOW', vga: 14, lumaTag: 'HI' },
  { name: 'BRIGHT CYAN', vga: 11, lumaTag: 'HI' },
  { name: 'BRIGHT GREEN', vga: 10, lumaTag: 'HI' },
  { name: 'BRIGHT RED', vga: 12, lumaTag: 'MID' },
  { name: 'BRIGHT MAGENTA', vga: 13, lumaTag: 'MID' },
  { name: 'LIGHT GRAY', vga: 7, lumaTag: 'MID' },
  { name: 'BRIGHT BLUE', vga: 9, lumaTag: 'MID' },
  { name: 'BROWN/GOLD', vga: 6, lumaTag: 'LO' },
  { name: 'CYAN', vga: 3, lumaTag: 'MID' },
  { name: 'GREEN', vga: 2, lumaTag: 'MID' },
  { name: 'RED', vga: 4, lumaTag: 'LO' },
];

export type BiomeId =
  | 'deep_ocean'
  | 'ocean'
  | 'coast'
  | 'desert'
  | 'savanna'
  | 'plains'
  | 'forest'
  | 'dense_forest'
  | 'jungle'
  | 'magical_forest'
  | 'giant_tree_forest'
  | 'swamp'
  | 'taiga'
  | 'tundra'
  | 'frozen_plains'
  | 'glacier'
  | 'hills'
  | 'mountains'
  | 'volcanic'
  | 'cursed';

export interface BiomeDef {
  id: BiomeId;
  name: string;
  previewGlyph: string;
  previewFg: number;
  previewBg: number;
  groundGlyphs: readonly string[];
  dayFg: number;
  dayBg: number;
  nightFg: number;
  nightBg: number;
  accentGlyphs: readonly string[];
  accentFg: number;
  treeGlyphs: readonly string[];
  treeFg: number;
  dangerBase: number;
  coldPenalty: boolean;
  heatPenalty: boolean;
  waterTile: boolean;
}

export const BIOME_TABLE: Record<BiomeId, BiomeDef> = {
  deep_ocean: {
    id: 'deep_ocean',
    name: 'DEEP OCEAN',
    previewGlyph: '≈',
    previewFg: 9,
    previewBg: 1,
    groundGlyphs: ['≈', '~'],
    dayFg: 9,
    dayBg: 0,
    nightFg: 1,
    nightBg: 0,
    accentGlyphs: ['~'],
    accentFg: 3,
    treeGlyphs: [],
    treeFg: 1,
    dangerBase: 3,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: true,
  },
  ocean: {
    id: 'ocean',
    name: 'COASTAL SEA',
    previewGlyph: '~',
    previewFg: 11,
    previewBg: 1,
    groundGlyphs: ['~', '≈'],
    dayFg: 11,
    dayBg: 0,
    nightFg: 3,
    nightBg: 0,
    accentGlyphs: ['≈'],
    accentFg: 9,
    treeGlyphs: [],
    treeFg: 3,
    dangerBase: 2,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: true,
  },
  coast: {
    id: 'coast',
    name: 'SANDY COAST',
    previewGlyph: '.',
    previewFg: 14,
    previewBg: 6,
    groundGlyphs: ['.', ':', ',', "'"],
    dayFg: 14,
    dayBg: 0,
    nightFg: 6,
    nightBg: 0,
    accentGlyphs: ['o', '¥'],
    accentFg: 6,
    treeGlyphs: ['¥'],
    treeFg: 10,
    dangerBase: 1,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  desert: {
    id: 'desert',
    name: 'SUNKEN DUNES',
    previewGlyph: '~',
    previewFg: 14,
    previewBg: 6,
    groundGlyphs: ['.', ':', '~', ','],
    dayFg: 14,
    dayBg: 0,
    nightFg: 6,
    nightBg: 0,
    accentGlyphs: ['Ψ', '¥', 'o'],
    accentFg: 6,
    treeGlyphs: ['¥', 'Ψ'],
    treeFg: 2,
    dangerBase: 3,
    coldPenalty: false,
    heatPenalty: true,
    waterTile: false,
  },
  savanna: {
    id: 'savanna',
    name: 'GOLDEN SAVANNA',
    previewGlyph: "'",
    previewFg: 14,
    previewBg: 0,
    groundGlyphs: ['.', "'", ',', '"'],
    dayFg: 6,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['"', 'o'],
    accentFg: 14,
    treeGlyphs: ['τ', '♣'],
    treeFg: 6,
    dangerBase: 2,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  plains: {
    id: 'plains',
    name: 'VERDANT PLAINS',
    previewGlyph: '.',
    previewFg: 10,
    previewBg: 2,
    groundGlyphs: ['"', "'", ',', '.', ';', 'v'],
    dayFg: 2,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['*', '"', 'v'],
    accentFg: 14,
    treeGlyphs: ['♣'],
    treeFg: 10,
    dangerBase: 1,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  forest: {
    id: 'forest',
    name: 'TEMPERATE WOODS',
    previewGlyph: '♣',
    previewFg: 10,
    previewBg: 2,
    groundGlyphs: [',', '"', "'", ';', '.', 'v'],
    dayFg: 2,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['*', 'o', '"'],
    accentFg: 6,
    treeGlyphs: ['♣', '♠'],
    treeFg: 10,
    dangerBase: 2,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  dense_forest: {
    id: 'dense_forest',
    name: 'OLD DEEPWOOD',
    previewGlyph: '♠',
    previewFg: 2,
    previewBg: 0,
    groundGlyphs: [',', ';', "'", '"', '.', 'v'],
    dayFg: 2,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['o', '*', ';'],
    accentFg: 6,
    treeGlyphs: ['♠', '♣', '↑'],
    treeFg: 2,
    dangerBase: 4,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  jungle: {
    id: 'jungle',
    name: 'EMERALD JUNGLE',
    previewGlyph: '♣',
    previewFg: 10,
    previewBg: 2,
    groundGlyphs: [',', '"', "'", 'ƒ', ';', 'v'],
    dayFg: 10,
    dayBg: 0,
    nightFg: 2,
    nightBg: 0,
    accentGlyphs: ['*', '♀', 'ƒ'],
    accentFg: 12,
    treeGlyphs: ['♣', '¥', '♠'],
    treeFg: 10,
    dangerBase: 4,
    coldPenalty: false,
    heatPenalty: true,
    waterTile: false,
  },
  magical_forest: {
    id: 'magical_forest',
    name: 'LEYLINE FEYWOOD',
    previewGlyph: '*',
    previewFg: 13,
    previewBg: 5,
    groundGlyphs: ['.', '·', '*', ',', "'", ';'],
    dayFg: 3,
    dayBg: 0,
    nightFg: 1,
    nightBg: 0,
    accentGlyphs: ['*', '♦'],
    accentFg: 13,
    treeGlyphs: ['♠', '♣', '♀'],
    treeFg: 11,
    dangerBase: 5,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  giant_tree_forest: {
    id: 'giant_tree_forest',
    name: 'TITAN CANOPY',
    previewGlyph: '█',
    previewFg: 6,
    previewBg: 2,
    groundGlyphs: [',', '"', "'", ';', '.', 'v'],
    dayFg: 2,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['*', 'o', ';'],
    accentFg: 10,
    treeGlyphs: ['♣', '♠'],
    treeFg: 10,
    dangerBase: 4,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  swamp: {
    id: 'swamp',
    name: 'MIRE & MARSH',
    previewGlyph: 'ƒ',
    previewFg: 10,
    previewBg: 2,
    groundGlyphs: ['~', ',', 'ƒ', '.', "'", ';'],
    dayFg: 2,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['ƒ', 'o'],
    accentFg: 3,
    treeGlyphs: ['Γ', 'τ', '♣'],
    treeFg: 6,
    dangerBase: 4,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  taiga: {
    id: 'taiga',
    name: 'NORTHERN TAIGA',
    previewGlyph: '↑',
    previewFg: 3,
    previewBg: 0,
    groundGlyphs: ['.', ',', "'", ':'],
    dayFg: 3,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['o', '*'],
    accentFg: 7,
    treeGlyphs: ['↑', '♠'],
    treeFg: 2,
    dangerBase: 3,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  tundra: {
    id: 'tundra',
    name: 'FROST TUNDRA',
    previewGlyph: '·',
    previewFg: 7,
    previewBg: 8,
    groundGlyphs: ['.', '·', ',', "'"],
    dayFg: 7,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['o', '°'],
    accentFg: 11,
    treeGlyphs: ['Γ', '↑'],
    treeFg: 7,
    dangerBase: 4,
    coldPenalty: true,
    heatPenalty: false,
    waterTile: false,
  },
  frozen_plains: {
    id: 'frozen_plains',
    name: 'RIME STEPPE',
    previewGlyph: '*',
    previewFg: 15,
    previewBg: 7,
    groundGlyphs: ['.', '*', '·', ','],
    dayFg: 15,
    dayBg: 0,
    nightFg: 7,
    nightBg: 0,
    accentGlyphs: ['*', 'o'],
    accentFg: 11,
    treeGlyphs: ['Γ'],
    treeFg: 7,
    dangerBase: 4,
    coldPenalty: true,
    heatPenalty: false,
    waterTile: false,
  },
  glacier: {
    id: 'glacier',
    name: 'ETERNAL GLACIER',
    previewGlyph: '≈',
    previewFg: 15,
    previewBg: 3,
    groundGlyphs: ['≈', '*', '.', '·'],
    dayFg: 11,
    dayBg: 0,
    nightFg: 3,
    nightBg: 0,
    accentGlyphs: ['♦', '▲'],
    accentFg: 15,
    treeGlyphs: [],
    treeFg: 11,
    dangerBase: 5,
    coldPenalty: true,
    heatPenalty: false,
    waterTile: false,
  },
  hills: {
    id: 'hills',
    name: 'HIGHLAND HILLS',
    previewGlyph: 'n',
    previewFg: 6,
    previewBg: 0,
    groundGlyphs: ['n', '∩', '.', ','],
    dayFg: 6,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['o', 'O'],
    accentFg: 7,
    treeGlyphs: ['♣', '↑'],
    treeFg: 2,
    dangerBase: 3,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
  mountains: {
    id: 'mountains',
    name: 'CRAGGY PEAKS',
    previewGlyph: '▲',
    previewFg: 15,
    previewBg: 8,
    groundGlyphs: ['.', 'o', 'n', '/'],
    dayFg: 7,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['▲', 'O'],
    accentFg: 15,
    treeGlyphs: ['↑'],
    treeFg: 7,
    dangerBase: 5,
    coldPenalty: true,
    heatPenalty: false,
    waterTile: false,
  },
  volcanic: {
    id: 'volcanic',
    name: 'ASHEN CALDERA',
    previewGlyph: '▲',
    previewFg: 12,
    previewBg: 4,
    groundGlyphs: [':', '.', ',', ';'],
    dayFg: 8,
    dayBg: 0,
    nightFg: 4,
    nightBg: 0,
    accentGlyphs: ['≈', '▲'],
    accentFg: 12,
    treeGlyphs: ['Γ'],
    treeFg: 4,
    dangerBase: 7,
    coldPenalty: false,
    heatPenalty: true,
    waterTile: false,
  },
  cursed: {
    id: 'cursed',
    name: 'BLIGHTED WASTES',
    previewGlyph: '†',
    previewFg: 13,
    previewBg: 5,
    groundGlyphs: [',', '.', ';', "'"],
    dayFg: 5,
    dayBg: 0,
    nightFg: 8,
    nightBg: 0,
    accentGlyphs: ['†', 'o'],
    accentFg: 7,
    treeGlyphs: ['Γ', 'τ'],
    treeFg: 8,
    dangerBase: 6,
    coldPenalty: false,
    heatPenalty: false,
    waterTile: false,
  },
};

/**
 * Editable sparse MS-DOS ground vocabulary per biome.
 * density (0..1) keeps 75-90% clean black background space so structures &
 * actors pop crisply like classic MS-DOS RPGs.
 */
export interface SparseGroundStyle {
  density: number; // fraction of ground tiles that show a glyph (0.10 .. 0.25)
  glyphs: readonly string[];
  primaryFg: number;
  secondaryFg: number;
  accentGlyphs: readonly string[];
  accentFg: number;
  accentChance: number;
}

export const SPARSE_GROUND_STYLES: Record<BiomeId, SparseGroundStyle> = {
  deep_ocean: { density: 0.72, glyphs: ['≈', '~'], primaryFg: 9, secondaryFg: 1, accentGlyphs: ['~'], accentFg: 3, accentChance: 0.1 },
  ocean: { density: 0.72, glyphs: ['~', '≈'], primaryFg: 11, secondaryFg: 3, accentGlyphs: ['≈'], accentFg: 9, accentChance: 0.15 },
  coast: { density: 0.20, glyphs: ['.', ',', ':', "'"], primaryFg: 14, secondaryFg: 6, accentGlyphs: ['o', '~'], accentFg: 7, accentChance: 0.08 },
  desert: { density: 0.18, glyphs: ['.', ',', ':', '~'], primaryFg: 14, secondaryFg: 6, accentGlyphs: ['o', '*'], accentFg: 6, accentChance: 0.06 },
  savanna: { density: 0.20, glyphs: ["'", ',', '.', '"'], primaryFg: 6, secondaryFg: 14, accentGlyphs: ['v', '*'], accentFg: 14, accentChance: 0.08 },
  plains: { density: 0.22, glyphs: [',', '.', "'", ';', '"', 'v'], primaryFg: 2, secondaryFg: 10, accentGlyphs: ['*', 'o'], accentFg: 14, accentChance: 0.07 },
  forest: { density: 0.22, glyphs: [',', '.', "'", ';', '"', 'v'], primaryFg: 2, secondaryFg: 10, accentGlyphs: ['*', 'o'], accentFg: 6, accentChance: 0.07 },
  dense_forest: { density: 0.24, glyphs: [',', ';', "'", '.', '"'], primaryFg: 2, secondaryFg: 10, accentGlyphs: ['o', '*'], accentFg: 6, accentChance: 0.06 },
  jungle: { density: 0.25, glyphs: [',', ';', '"', 'v', "'"], primaryFg: 10, secondaryFg: 2, accentGlyphs: ['*', '♀'], accentFg: 12, accentChance: 0.08 },
  magical_forest: { density: 0.22, glyphs: ['.', '·', ',', "'", ';'], primaryFg: 3, secondaryFg: 11, accentGlyphs: ['*', '♦'], accentFg: 13, accentChance: 0.10 },
  giant_tree_forest: { density: 0.23, glyphs: [',', '.', ';', "'", '"'], primaryFg: 2, secondaryFg: 10, accentGlyphs: ['*', 'o'], accentFg: 10, accentChance: 0.07 },
  swamp: { density: 0.22, glyphs: [',', '.', ';', '~', "'"], primaryFg: 2, secondaryFg: 6, accentGlyphs: ['o', '~'], accentFg: 3, accentChance: 0.10 },
  taiga: { density: 0.18, glyphs: ['.', ',', "'", ':'], primaryFg: 3, secondaryFg: 2, accentGlyphs: ['*', 'o'], accentFg: 7, accentChance: 0.08 },
  tundra: { density: 0.16, glyphs: ['.', '·', ',', "'"], primaryFg: 7, secondaryFg: 8, accentGlyphs: ['*', '°'], accentFg: 15, accentChance: 0.10 },
  frozen_plains: { density: 0.18, glyphs: ['.', '·', '*', ','], primaryFg: 15, secondaryFg: 7, accentGlyphs: ['*', '°'], accentFg: 11, accentChance: 0.12 },
  glacier: { density: 0.22, glyphs: ['.', '·', '=', '*'], primaryFg: 11, secondaryFg: 15, accentGlyphs: ['♦', '*'], accentFg: 15, accentChance: 0.12 },
  hills: { density: 0.22, glyphs: ['n', 'm', '.', ',', "'"], primaryFg: 6, secondaryFg: 2, accentGlyphs: ['n', 'o'], accentFg: 7, accentChance: 0.15 },
  mountains: { density: 0.25, glyphs: ['/', '\\', 'A', 'M', '^'], primaryFg: 7, secondaryFg: 8, accentGlyphs: ['*', '^'], accentFg: 15, accentChance: 0.14 },
  volcanic: { density: 0.20, glyphs: [':', '.', ',', ';'], primaryFg: 8, secondaryFg: 4, accentGlyphs: ['*', '~'], accentFg: 12, accentChance: 0.08 },
  cursed: { density: 0.18, glyphs: [',', '.', ';', "'"], primaryFg: 5, secondaryFg: 8, accentGlyphs: ['†', 'o'], accentFg: 7, accentChance: 0.09 },
};

export const GLYPH_TABLES = {
  player: '^',
  waterFrames: ['≈', '~'] as const,
  fireFrames: ['*', '☼'] as const,
  smokeFrames: ["'", '`', '°'] as const,
  bridgeH: '═',
  bridgeV: '║',
  road: '=',
  wall: '#',
  solidRockPool: ['█', '▓', '▒'] as const,
  rimTopPool: ['▀', '▄', '▌', '▐', '/', '\\', "'", '`'] as const,
  southCliffPool: ['║', '|', '¦', '▌', '▐', '▄', '▀'] as const,
  southMasonryPool: ['▒', '▓', '¦', '║', '|'] as const,
  dungeonWallPool: ['#', 'X', '%'] as const,
  dungeonFloorPool: ['.', ',', ';', ':'] as const,
  doorClosed: '+',
  doorOpen: "'",
  stairsUp: '<',
  stairsDown: '>',
  chestClosed: '■',
  chestOpen: '□',
  signpost: 'P',
  well: '○',
  fenceH: '|',
  fenceV: '|',
  crop: '|',
  cropAlt: '¦',
  gravestone: '†',
  furniture: {
    table: 'T',
    chair: 'c',
    barrel: 'o',
    bed: '=',
    crate: '■',
    shelf: '≡',
    cauldron: 'o',
    plant: '♣',
    window: '=',
    hearth: '^',
    anvil: 'B',
    altar: '♦',
    board: '≡',
    counter: '=',
  },
  items: {
    sword: '=',
    dagger: '†',
    axe: '(',
    mace: ')',
    spear: '/',
    bow: ')',
    staff: '|',
    armor: '[',
    helm: ']',
    shield: ')',
    ring: 'o',
    amulet: '♦',
    potion: '!',
    food: '%',
    herb: '♣',
    key: '¶',
    scroll: '?',
    gem: '*',
    tool: ']',
    arrow: '-',
    book: '≡',
    torch: '*',
    gold: '$',
  },
  weather: {
    clear: '☼',
    rain: "'",
    snow: '*',
    sandstorm: '~',
    fog: ':',
    thunder: '!',
  },
};

// Physical event.code bindings (Apple A1048 & Hungarian QWERTZ safe — no F-keys, no AltGr chars)
export const KEY_BINDINGS = {
  moveUp: ['KeyW'],
  moveDown: ['KeyS'],
  moveLeft: ['KeyA'],
  moveRight: ['KeyD'],
  attackUp: ['ArrowUp'],
  attackDown: ['ArrowDown'],
  attackLeft: ['ArrowLeft'],
  attackRight: ['ArrowRight'],
  attackFacing: ['Space'],
  interact: ['KeyE'],
  inventory: ['KeyI'],
  character: ['KeyC'],
  journal: ['KeyJ'],
  worldMap: ['KeyM'],
  quickPotion: ['KeyQ'],
  quickFood: ['KeyF'],
  pickup: ['KeyG'],
  help: ['KeyH'],
  rerollWorld: ['KeyR'],
  minimapToggle: ['Tab'],
  confirm: ['Enter', 'NumpadEnter'],
  cancel: ['Escape'],
  pageUp: ['PageUp'],
  pageDown: ['PageDown'],
  home: ['Home'],
  end: ['End'],
  backspace: ['Backspace'],
  forwardDelete: ['Delete'],
  skill1: ['Digit1', 'Numpad1'],
  skill2: ['Digit2', 'Numpad2'],
  skill3: ['Digit3', 'Numpad3'],
  skill4: ['Digit4', 'Numpad4'],
  digits: [
    ['Digit1', 'Numpad1'],
    ['Digit2', 'Numpad2'],
    ['Digit3', 'Numpad3'],
    ['Digit4', 'Numpad4'],
    ['Digit5', 'Numpad5'],
    ['Digit6', 'Numpad6'],
    ['Digit7', 'Numpad7'],
    ['Digit8', 'Numpad8'],
    ['Digit9', 'Numpad9'],
  ],
} as const;

export const KEYS_HELP_LINES: readonly string[] = [
  'MOVEMENT & COMBAT (PHYSICAL KEY POSITIONS)',
  '  W / A / S / D         Step tile-by-tile (1 tile = 1 character cell)',
  '  ARROW KEYS            Turn & attack in that direction (menus: move cursor)',
  '  SPACE                 Attack in current facing direction',
  '  E                     Interact (doors, chests, NPCs, stairs, hearths, beds)',
  '  G                     Pick up item on tile (gold auto-collects)',
  '  Q / F                 Quick-use best healing potion / eat best food',
  '  1 / 2 / 3 / 4         Skills: Power Strike, Heal, Guard, Whirlwind (Lv20)',
  '',
  'WINDOWS & LOG CONTROLS',
  '  I                     Grid Inventory & Equipment compare',
  '  C                     Character Sheet & Stat Points',
  '  J                     Journal, Quests & Realm Reputation',
  '  M                     World Map (Arrows pan, PageUp/PageDown zoom)',
  '  PAGEUP / PAGEDOWN     Scroll message log in game (lists/zoom in windows)',
  '  TAB                   Toggle corner Minimap (Inventory: switch pane)',
  '  H                     This Keys & Help screen (hold H 2s = Debug info)',
  '  ESC                   Pause Menu (Resume / Save / Load / Options / Exit)',
  '  ENTER / NUMPAD ENTER  Confirm / Equip / Use',
  '  F10                   CRT Monitor OSD (system hardware menu)',
];

// Edit.com classic DOS window colors
export const EDIT_THEME = {
  screenBg: 1, // Blue
  frameFg: 7, // Light Gray
  titleBg: 7, // Light Gray bar
  titleFg: 15, // White
  textFg: 15, // White
  dimFg: 7, // Light Gray
  mutedFg: 8, // Dark Gray
  highlightBg: 3, // Cyan bar
  highlightFg: 15, // White
  accentFg: 14, // Yellow
  goodFg: 10, // Bright Green
  badFg: 12, // Bright Red
  shadowBg: 0, // Black
} as const;
