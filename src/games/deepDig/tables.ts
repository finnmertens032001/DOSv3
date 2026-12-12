import {
  BlockId,
  type DensityLevel,
  type DifficultyLevel,
  type GameMode,
  type TerrainType,
} from './constants';

/**
 * ============================================================================
 * DEEP DIG — TOP-LEVEL GAME DESIGN DATA TABLES
 * Centralized tables for:
 *  1. World Creation Options & Size Presets
 *  2. Structure Templates (Mineshafts, Ruins, Crypts, Boss Altars)
 *  3. Loot Tables per Structure & Boss
 *  4. Mobs & Bosses (Stats, Behavior, Spawning, Drops)
 *  5. 32 Achievements (Survival Progress & Challenges)
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// 1. WORLD CREATION OPTIONS & PRESETS
// ----------------------------------------------------------------------------

export interface WorldSizePreset {
  id: string;
  label: string;
  width: number;
  height: number;
  custom?: boolean;
}

export const WORLD_SIZE_PRESETS: readonly WorldSizePreset[] = [
  { id: 'tiny', label: 'TINY 256x128', width: 256, height: 128 },
  { id: 'small', label: 'SMALL 512x192', width: 512, height: 192 },
  { id: 'medium', label: 'MEDIUM 1024x256', width: 1024, height: 256 },
  { id: 'large', label: 'LARGE 2048x384', width: 2048, height: 384 },
  { id: 'custom', label: 'CUSTOM SIZE', width: 512, height: 256, custom: true },
];

export interface WorldCreationOptions {
  name: string;
  seed: number;
  width: number;
  height: number;
  sizePresetIdx: number;
  mode: GameMode;
  difficulty: DifficultyLevel;
  terrain: TerrainType;
  caveDensity: DensityLevel;
  oreRichness: DensityLevel;
  hungerEnabled: boolean;
  keepInventoryOnDeath: boolean;
  starterKit: boolean;
}

export function createDefaultCreationOptions(): WorldCreationOptions {
  return {
    name: 'NEW WORLD',
    seed: 1989,
    width: 512,
    height: 192,
    sizePresetIdx: 1,
    mode: 'survival',
    difficulty: 'normal',
    terrain: 'normal',
    caveDensity: 'normal',
    oreRichness: 'normal',
    hungerEnabled: true,
    keepInventoryOnDeath: false,
    starterKit: true,
  };
}

export const DIFFICULTY_SCALING: Record<
  DifficultyLevel,
  { mobSpawnMult: number; hostileCapMult: number; damageMult: number }
> = {
  peaceful: { mobSpawnMult: 0, hostileCapMult: 0, damageMult: 0 },
  easy: { mobSpawnMult: 0.7, hostileCapMult: 0.75, damageMult: 0.65 },
  normal: { mobSpawnMult: 1.0, hostileCapMult: 1.0, damageMult: 1.0 },
  hard: { mobSpawnMult: 1.45, hostileCapMult: 1.35, damageMult: 1.5 },
};

export function estimateWorldMemoryStats(width: number, height: number): {
  ramMb: number;
  saveKb: number;
  hugeWarning: boolean;
} {
  const cells = width * height;
  // ~9 bytes per cell in active TypedArrays (blocks, walls, light, fineLight, meta, paint, wallsPaint, wire, explored bit)
  const ramMb = Number(((cells * 9.2) / (1024 * 1024)).toFixed(1));
  const saveKb = Math.round((cells * 0.48) / 1024);
  return {
    ramMb,
    saveKb,
    hugeWarning: cells >= 1024 * 384,
  };
}

// ----------------------------------------------------------------------------
// 2. LOOT TABLES (STRUCTURES & BOSSES)
// ----------------------------------------------------------------------------

export interface LootEntry {
  itemId: string;
  min: number;
  max: number;
  weight: number;
}

export type LootTableId =
  | 'surface_ruin'
  | 'mineshaft'
  | 'underground_ruin'
  | 'crypt'
  | 'boss_colossus'
  | 'boss_wyrm';

export const LOOT_TABLES: Record<LootTableId, readonly LootEntry[]> = {
  surface_ruin: [
    { itemId: 'apple', min: 2, max: 5, weight: 20 },
    { itemId: 'bread', min: 1, max: 3, weight: 16 },
    { itemId: 'torch', min: 4, max: 10, weight: 18 },
    { itemId: 'wood_pickaxe', min: 1, max: 1, weight: 10 },
    { itemId: 'stone_sword', min: 1, max: 1, weight: 10 },
    { itemId: 'wheat_seeds', min: 2, max: 6, weight: 14 },
    { itemId: 'gold_coin', min: 2, max: 6, weight: 14 },
    { itemId: 'fishing_rod', min: 1, max: 1, weight: 8 },
  ],
  mineshaft: [
    { itemId: 'coal', min: 4, max: 12, weight: 22 },
    { itemId: 'iron_ingot', min: 2, max: 6, weight: 18 },
    { itemId: 'torch', min: 6, max: 14, weight: 18 },
    { itemId: 'rail', min: 4, max: 12, weight: 14 },
    { itemId: 'bread', min: 2, max: 4, weight: 12 },
    { itemId: 'iron_pickaxe', min: 1, max: 1, weight: 7 },
    { itemId: 'gold_coin', min: 4, max: 10, weight: 12 },
    { itemId: 'wire_tool', min: 1, max: 1, weight: 5 },
  ],
  underground_ruin: [
    { itemId: 'iron_ingot', min: 3, max: 8, weight: 18 },
    { itemId: 'gold_ingot', min: 1, max: 4, weight: 12 },
    { itemId: 'arrow', min: 8, max: 16, weight: 16 },
    { itemId: 'bow', min: 1, max: 1, weight: 8 },
    { itemId: 'iron_helmet', min: 1, max: 1, weight: 7 },
    { itemId: 'cooked_meat', min: 2, max: 5, weight: 14 },
    { itemId: 'gold_coin', min: 5, max: 14, weight: 14 },
    { itemId: 'dye_cyan', min: 2, max: 5, weight: 8 },
  ],
  crypt: [
    { itemId: 'gold_ingot', min: 3, max: 7, weight: 18 },
    { itemId: 'diamond', min: 1, max: 3, weight: 12 },
    { itemId: 'iron_sword', min: 1, max: 1, weight: 10 },
    { itemId: 'iron_chestplate', min: 1, max: 1, weight: 8 },
    { itemId: 'colossus_core', min: 1, max: 1, weight: 9 },
    { itemId: 'wyrm_idol', min: 1, max: 1, weight: 9 },
    { itemId: 'gold_coin', min: 10, max: 25, weight: 18 },
    { itemId: 'cooked_meat', min: 3, max: 6, weight: 12 },
  ],
  boss_colossus: [
    { itemId: 'colossus_trophy', min: 1, max: 1, weight: 100 },
    { itemId: 'colossus_hammer', min: 1, max: 1, weight: 100 },
    { itemId: 'diamond', min: 4, max: 8, weight: 100 },
    { itemId: 'gold_coin', min: 25, max: 45, weight: 100 },
  ],
  boss_wyrm: [
    { itemId: 'wyrm_trophy', min: 1, max: 1, weight: 100 },
    { itemId: 'wyrm_sword', min: 1, max: 1, weight: 100 },
    { itemId: 'diamond', min: 5, max: 10, weight: 100 },
    { itemId: 'gold_coin', min: 30, max: 50, weight: 100 },
  ],
};

// ----------------------------------------------------------------------------
// 3. DATA-DRIVEN STRUCTURE TEMPLATES
// Legend:
//  '.' = leave existing / air
//  ' ' = explicit AIR
//  '#' = cobblestone / planks / brick depending on template
//  'B' = STONE_BRICKS
//  'K' = CRACKED_BRICKS
//  'P' = PLANKS
//  'F' = FENCE (support post)
//  'W' = WOOD_LOG
//  'T' = TORCH
//  'C' = CHEST (filled with lootTable)
//  'D' = DOOR_CLOSED
//  'A' = ALTAR
//  'R' = RAIL
//  'S' = BOOKSHELF
//  't' = TABLE
//  'h' = CHAIR
//  'L' = LAMP_ON
// ----------------------------------------------------------------------------

export type StructureKind = 'surface_ruin' | 'mineshaft' | 'underground_ruin' | 'crypt' | 'altar';

export interface StructureTemplate {
  id: StructureKind;
  name: string;
  wallFill: BlockId;
  lootTable?: LootTableId;
  rows: readonly string[];
}

export const STRUCTURE_TEMPLATES: Record<StructureKind, StructureTemplate> = {
  surface_ruin: {
    id: 'surface_ruin',
    name: 'RUINED HOUSE',
    wallFill: BlockId.PLANKS,
    lootTable: 'surface_ruin',
    rows: [
      '..PPPPPP..',
      '.P      P.',
      'P   T    P',
      'D  t  h CP',
      'BBBBBBBBBB',
    ],
  },
  mineshaft: {
    id: 'mineshaft',
    name: 'ABANDONED MINESHAFT',
    wallFill: BlockId.PLANKS,
    lootTable: 'mineshaft',
    rows: [
      'PPPPPPPPPPPP',
      'F   T  T   F',
      'F          F',
      'FRRRRC RRRRF',
      'BBBBBBBBBBBB',
    ],
  },
  underground_ruin: {
    id: 'underground_ruin',
    name: 'ANCIENT RUIN',
    wallFill: BlockId.STONE_BRICKS,
    lootTable: 'underground_ruin',
    rows: [
      'BBKBBBBKBB',
      'B  S  T  B',
      'B        B',
      'D t h C  B',
      'BBKBBBBKBB',
    ],
  },
  crypt: {
    id: 'crypt',
    name: 'SHADOW CRYPT',
    wallFill: BlockId.CRACKED_BRICKS,
    lootTable: 'crypt',
    rows: [
      'BBBBBBBBBBBB',
      'B T      T B',
      'K   C  C   K',
      'D  L    L  B',
      'BBBBKBBKBBBB',
    ],
  },
  altar: {
    id: 'altar',
    name: 'COLOSSUS SHRINE',
    wallFill: BlockId.STONE_BRICKS,
    lootTable: 'crypt',
    rows: [
      '.BBBBBBBBBB.',
      'B  T    T  B',
      'B          B',
      'B   A  C   B',
      'BBBBBBBBBBBB',
    ],
  },
};

// ----------------------------------------------------------------------------
// 4. DATA-DRIVEN MOBS & BOSSES
// ----------------------------------------------------------------------------

export type MobKind =
  | 'chicken'
  | 'pig'
  | 'cow'
  | 'fish'
  | 'bat'
  | 'wolf'
  | 'zombie'
  | 'skeleton'
  | 'slime'
  | 'mini_slime'
  | 'spider'
  | 'boomer'
  | 'deep_crawler'
  | 'abyss_wraith'
  | 'npc_merchant'
  | 'npc_nurse'
  | 'npc_blacksmith'
  | 'stone_colossus'
  | 'night_wyrm';

export type MobBehavior =
  | 'passive'
  | 'swim'
  | 'bat'
  | 'wolf'
  | 'npc'
  | 'walker_hostile'
  | 'archer'
  | 'slime'
  | 'spider'
  | 'boomer'
  | 'wraith'
  | 'boss_colossus'
  | 'boss_wyrm';

export interface MobDropEntry {
  itemId: string;
  min: number;
  max: number;
  chance: number;
}

export interface MobDef {
  id: MobKind;
  name: string;
  behavior: MobBehavior;
  hostile: boolean;
  boss?: boolean;
  w: number; // pixel hitbox width
  h: number; // pixel hitbox height
  spriteW: 8 | 16 | 24;
  spriteH: 8 | 16 | 24;
  maxHp: number;
  speed: number;
  damage: number;
  burnsInSun?: boolean;
  spriteKey: string;
  drops: readonly MobDropEntry[];
}

export const MOB_DEFS: Record<MobKind, MobDef> = {
  chicken: {
    id: 'chicken',
    name: 'CHICKEN',
    behavior: 'passive',
    hostile: false,
    w: 6,
    h: 7,
    spriteW: 8,
    spriteH: 8,
    maxHp: 6,
    speed: 0.65,
    damage: 0,
    spriteKey: 'mob_chicken',
    drops: [{ itemId: 'raw_meat', min: 1, max: 1, chance: 1 }],
  },
  pig: {
    id: 'pig',
    name: 'PIG',
    behavior: 'passive',
    hostile: false,
    w: 10,
    h: 8,
    spriteW: 16,
    spriteH: 8,
    maxHp: 10,
    speed: 0.55,
    damage: 0,
    spriteKey: 'mob_pig',
    drops: [{ itemId: 'raw_meat', min: 1, max: 2, chance: 1 }],
  },
  cow: {
    id: 'cow',
    name: 'COW',
    behavior: 'passive',
    hostile: false,
    w: 12,
    h: 12,
    spriteW: 16,
    spriteH: 16,
    maxHp: 14,
    speed: 0.45,
    damage: 0,
    spriteKey: 'mob_cow',
    drops: [{ itemId: 'raw_meat', min: 2, max: 3, chance: 1 }],
  },
  fish: {
    id: 'fish',
    name: 'FISH',
    behavior: 'swim',
    hostile: false,
    w: 7,
    h: 5,
    spriteW: 8,
    spriteH: 8,
    maxHp: 4,
    speed: 0.7,
    damage: 0,
    spriteKey: 'mob_fish',
    drops: [{ itemId: 'raw_fish', min: 1, max: 1, chance: 1 }],
  },
  bat: {
    id: 'bat',
    name: 'CAVE BAT',
    behavior: 'bat',
    hostile: false,
    w: 7,
    h: 6,
    spriteW: 8,
    spriteH: 8,
    maxHp: 6,
    speed: 1.0,
    damage: 0,
    spriteKey: 'mob_bat',
    drops: [{ itemId: 'coal', min: 0, max: 1, chance: 0.3 }],
  },
  wolf: {
    id: 'wolf',
    name: 'WOLF',
    behavior: 'wolf',
    hostile: false,
    w: 10,
    h: 8,
    spriteW: 16,
    spriteH: 8,
    maxHp: 18,
    speed: 1.35,
    damage: 4,
    spriteKey: 'mob_wolf',
    drops: [{ itemId: 'raw_meat', min: 1, max: 2, chance: 0.6 }],
  },
  zombie: {
    id: 'zombie',
    name: 'ZOMBIE',
    behavior: 'walker_hostile',
    hostile: true,
    w: 6,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 20,
    speed: 0.82,
    damage: 3,
    burnsInSun: true,
    spriteKey: 'mob_zombie',
    drops: [
      { itemId: 'raw_meat', min: 1, max: 1, chance: 0.4 },
      { itemId: 'gold_coin', min: 1, max: 3, chance: 0.6 },
    ],
  },
  skeleton: {
    id: 'skeleton',
    name: 'SKELETON',
    behavior: 'archer',
    hostile: true,
    w: 6,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 18,
    speed: 0.78,
    damage: 3,
    burnsInSun: true,
    spriteKey: 'mob_skeleton',
    drops: [
      { itemId: 'arrow', min: 2, max: 5, chance: 0.9 },
      { itemId: 'gold_coin', min: 1, max: 4, chance: 0.65 },
    ],
  },
  slime: {
    id: 'slime',
    name: 'SLIME',
    behavior: 'slime',
    hostile: true,
    w: 10,
    h: 8,
    spriteW: 16,
    spriteH: 8,
    maxHp: 16,
    speed: 0.72,
    damage: 3,
    spriteKey: 'mob_slime',
    drops: [{ itemId: 'gold_coin', min: 1, max: 3, chance: 0.5 }],
  },
  mini_slime: {
    id: 'mini_slime',
    name: 'MINI SLIME',
    behavior: 'slime',
    hostile: true,
    w: 6,
    h: 6,
    spriteW: 8,
    spriteH: 8,
    maxHp: 7,
    speed: 0.95,
    damage: 2,
    spriteKey: 'mob_mini_slime',
    drops: [{ itemId: 'dye_green', min: 1, max: 1, chance: 0.5 }],
  },
  spider: {
    id: 'spider',
    name: 'CAVE SPIDER',
    behavior: 'spider',
    hostile: true,
    w: 10,
    h: 8,
    spriteW: 16,
    spriteH: 8,
    maxHp: 16,
    speed: 1.2,
    damage: 4,
    spriteKey: 'mob_spider',
    drops: [
      { itemId: 'arrow', min: 1, max: 2, chance: 0.4 },
      { itemId: 'gold_coin', min: 2, max: 4, chance: 0.6 },
    ],
  },
  boomer: {
    id: 'boomer',
    name: 'BOOMER',
    behavior: 'boomer',
    hostile: true,
    w: 7,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 18,
    speed: 0.95,
    damage: 10,
    spriteKey: 'mob_boomer',
    drops: [
      { itemId: 'coal', min: 2, max: 4, chance: 0.85 },
      { itemId: 'gold_coin', min: 3, max: 6, chance: 0.7 },
    ],
  },
  deep_crawler: {
    id: 'deep_crawler',
    name: 'DEEP CRAWLER',
    behavior: 'walker_hostile',
    hostile: true,
    w: 8,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 34,
    speed: 1.15,
    damage: 6,
    spriteKey: 'mob_deep_crawler',
    drops: [
      { itemId: 'iron_ingot', min: 1, max: 2, chance: 0.5 },
      { itemId: 'gold_coin', min: 3, max: 8, chance: 0.8 },
    ],
  },
  abyss_wraith: {
    id: 'abyss_wraith',
    name: 'ABYSS WRAITH',
    behavior: 'wraith',
    hostile: true,
    w: 8,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 30,
    speed: 1.05,
    damage: 6,
    spriteKey: 'mob_abyss_wraith',
    drops: [
      { itemId: 'gold_ingot', min: 1, max: 2, chance: 0.45 },
      { itemId: 'wyrm_idol', min: 1, max: 1, chance: 0.14 },
    ],
  },
  npc_merchant: {
    id: 'npc_merchant',
    name: 'MERCHANT',
    behavior: 'npc',
    hostile: false,
    w: 6,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 30,
    speed: 0.4,
    damage: 0,
    spriteKey: 'mob_npc_merchant',
    drops: [],
  },
  npc_nurse: {
    id: 'npc_nurse',
    name: 'NURSE',
    behavior: 'npc',
    hostile: false,
    w: 6,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 30,
    speed: 0.4,
    damage: 0,
    spriteKey: 'mob_npc_nurse',
    drops: [],
  },
  npc_blacksmith: {
    id: 'npc_blacksmith',
    name: 'BLACKSMITH',
    behavior: 'npc',
    hostile: false,
    w: 6,
    h: 14,
    spriteW: 8,
    spriteH: 16,
    maxHp: 35,
    speed: 0.4,
    damage: 0,
    spriteKey: 'mob_npc_blacksmith',
    drops: [],
  },
  stone_colossus: {
    id: 'stone_colossus',
    name: 'STONE COLOSSUS',
    behavior: 'boss_colossus',
    hostile: true,
    boss: true,
    w: 18,
    h: 22,
    spriteW: 24,
    spriteH: 24,
    maxHp: 220,
    speed: 0.72,
    damage: 7,
    spriteKey: 'boss_colossus',
    drops: [],
  },
  night_wyrm: {
    id: 'night_wyrm',
    name: 'NIGHT WYRM',
    behavior: 'boss_wyrm',
    hostile: true,
    boss: true,
    w: 20,
    h: 14,
    spriteW: 24,
    spriteH: 16,
    maxHp: 260,
    speed: 1.55,
    damage: 8,
    spriteKey: 'boss_wyrm',
    drops: [],
  },
};

// ----------------------------------------------------------------------------
// 5. ACHIEVEMENTS (32 PROGRESSIVE SURVIVAL CHALLENGES)
// ----------------------------------------------------------------------------

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  target: number;
  statKey: string;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'first_log', name: 'TIMBER!', desc: 'CHOP YOUR FIRST TREE LOG', target: 1, statKey: 'logs_chopped' },
  { id: 'workbench', name: 'CRAFTER', desc: 'CRAFT A WORKBENCH', target: 1, statKey: 'workbenches_crafted' },
  { id: 'first_pickaxe', name: 'MINER', desc: 'CRAFT ANY PICKAXE', target: 1, statKey: 'pickaxes_crafted' },
  { id: 'furnace', name: 'SMELTER', desc: 'CRAFT A FURNACE', target: 1, statKey: 'furnaces_crafted' },
  { id: 'iron_age', name: 'IRON AGE', desc: 'SMELT AN IRON INGOT', target: 1, statKey: 'iron_smelted' },
  { id: 'gold_rush', name: 'GOLD RUSH', desc: 'MINE GOLD ORE', target: 1, statKey: 'gold_mined' },
  { id: 'find_diamond', name: 'DIAMONDS!', desc: 'MINE YOUR FIRST DIAMOND', target: 1, statKey: 'diamonds_mined' },
  { id: 'obsidian_age', name: 'VOLCANIC GLASS', desc: 'MINE OBSIDIAN', target: 1, statKey: 'obsidian_mined' },
  { id: 'reach_bottom', name: 'ROCK BOTTOM', desc: 'REACH THE BEDROCK LAYER', target: 1, statKey: 'reached_bottom' },
  { id: 'sky_high', name: 'SKYWARD', desc: 'CLIMB HIGH INTO THE SKY', target: 1, statKey: 'reached_sky' },
  { id: 'build_house', name: 'HOME SWEET HOME', desc: 'BUILD A VALID SHELTER ROOM', target: 1, statKey: 'rooms_built' },
  { id: 'sleep_bed', name: 'SWEET DREAMS', desc: 'SLEEP IN A BED AT NIGHT', target: 1, statKey: 'beds_slept' },
  { id: 'cook_food', name: 'CAMP CHEF', desc: 'COOK MEAT OR FISH', target: 1, statKey: 'food_cooked' },
  { id: 'harvest_wheat', name: 'FARMHAND', desc: 'HARVEST RIPE WHEAT', target: 1, statKey: 'wheat_harvested' },
  { id: 'plant_tree', name: 'ARBORIST', desc: 'PLANT A SAPLING', target: 1, statKey: 'saplings_planted' },
  { id: 'suit_up', name: 'SUIT UP', desc: 'EQUIP AN ARMOR PIECE', target: 1, statKey: 'armor_equipped' },
  { id: 'dye_master', name: 'EGA PAINTER', desc: 'PAINT A BLOCK OR WALL', target: 1, statKey: 'blocks_painted' },
  { id: 'sign_writer', name: 'TOWN CRIER', desc: 'WRITE TEXT ON A SIGN', target: 1, statKey: 'signs_written' },
  { id: 'first_fish', name: 'ANGLER', desc: 'CATCH A FISH WITH A ROD', target: 1, statKey: 'fish_caught' },
  { id: 'tame_wolf', name: 'GOOD BOY', desc: 'TAME A WILD WOLF', target: 1, statKey: 'wolves_tamed' },
  { id: 'wire_spark', name: 'ENGINEER', desc: 'CONNECT A WIRE SIGNAL', target: 1, statKey: 'wires_triggered' },
  { id: 'rail_rider', name: 'ALL ABOARD', desc: 'RIDE A MINECART ON RAILS', target: 1, statKey: 'minecart_ridden' },
  { id: 'explore_mineshaft', name: 'SHAFT EXPLORER', desc: 'ENTER AN ABANDONED MINESHAFT', target: 1, statKey: 'visited_mineshaft' },
  { id: 'explore_ruin', name: 'ARCHAEOLOGIST', desc: 'ENTER AN ANCIENT RUIN', target: 1, statKey: 'visited_underground_ruin' },
  { id: 'explore_crypt', name: 'TOMB RAIDER', desc: 'ENTER A SHADOW CRYPT', target: 1, statKey: 'visited_crypt' },
  { id: 'explore_all_structures', name: 'CARTOGRAPHER', desc: 'EXPLORE ALL STRUCTURE TYPES', target: 4, statKey: 'structures_unique_count' },
  { id: 'first_blood', name: 'MONSTER SLAYER', desc: 'DEFEAT YOUR FIRST HOSTILE MOB', target: 1, statKey: 'hostiles_killed' },
  { id: 'kill_50_zombies', name: 'UNDEAD BANE', desc: 'DEFEAT 50 ZOMBIES', target: 50, statKey: 'zombies_killed' },
  { id: 'slay_boomer', name: 'DEFUSED', desc: 'DEFEAT A BOOMER', target: 1, statKey: 'boomers_killed' },
  { id: 'defeat_colossus', name: 'TITAN FALLEN', desc: 'DEFEAT THE STONE COLOSSUS', target: 1, statKey: 'colossus_killed' },
  { id: 'defeat_wyrm', name: 'NIGHT SLAYER', desc: 'DEFEAT THE NIGHT WYRM', target: 1, statKey: 'wyrm_killed' },
  { id: 'collect_100_items', name: 'COLLECTOR', desc: 'COLLECT 100 DIFFERENT ITEMS', target: 100, statKey: 'unique_items_count' },
];
