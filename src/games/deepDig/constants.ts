/**
 * ============================================================================
 * DEEP DIG — CORE CONSTANTS, EGA PALETTE, WALL COLOR REMAPS & ENUMS
 * ============================================================================
 */

export const GAME_TITLE = 'DEEP DIG';

export const SCREEN_W = 320;
export const SCREEN_H = 200;
export const TILE_SIZE = 8;
export const VIEW_TILES_X = 40; // 40 * 8 = 320
export const VIEW_TILES_Y = 22; // 22 * 8 = 176
export const HUD_Y = 176;
export const HUD_H = 24;

export const MIN_WORLD_W = 128;
export const MIN_WORLD_H = 96;
export const DEFAULT_WORLD_W = 512;
export const DEFAULT_WORLD_H = 256;
export const MAX_WORLD_W = 4096;
export const MAX_WORLD_H = 512;

export const LOGIC_FPS = 30;
export const LOGIC_DT = 1 / LOGIC_FPS;

// Default 12 real minutes for a full day/night cycle
export const DAY_LENGTH = 12 * 60;
export const SAVE_VERSION = 3;
export const MAX_REACH_TILES = 5;

export type GameMode = 'survival' | 'hardcore' | 'creative';
export type DifficultyLevel = 'peaceful' | 'easy' | 'normal' | 'hard';
export type TerrainType = 'normal' | 'flat' | 'mountainous' | 'islands';
export type DensityLevel = 'low' | 'normal' | 'high';
export type WeatherKind = 'clear' | 'rain' | 'snow' | 'storm';

/**
 * Exact 16-color IBM EGA palette (indices 0..15).
 */
export const EGA_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [0x00, 0x00, 0x00], // 0  #000000 Black
  [0x00, 0x00, 0xaa], // 1  #0000AA Blue
  [0x00, 0xaa, 0x00], // 2  #00AA00 Green
  [0x00, 0xaa, 0xaa], // 3  #00AAAA Cyan
  [0xaa, 0x00, 0x00], // 4  #AA0000 Red
  [0xaa, 0x00, 0xaa], // 5  #AA00AA Magenta
  [0xaa, 0x55, 0x00], // 6  #AA5500 Brown
  [0xaa, 0xaa, 0xaa], // 7  #AAAAAA Light Gray
  [0x55, 0x55, 0x55], // 8  #555555 Dark Gray
  [0x55, 0x55, 0xff], // 9  #5555FF Light Blue
  [0x55, 0xff, 0x55], // 10 #55FF55 Light Green
  [0x55, 0xff, 0xff], // 11 #55FFFF Light Cyan
  [0xff, 0x55, 0x55], // 12 #FF5555 Light Red
  [0xff, 0x55, 0xff], // 13 #FF55FF Light Magenta
  [0xff, 0xff, 0x55], // 14 #FFFF55 Yellow
  [0xff, 0xff, 0xff], // 15 #FFFFFF White
];

export const EGA_COLOR_NAMES: readonly string[] = [
  'BLACK',
  'BLUE',
  'GREEN',
  'CYAN',
  'RED',
  'MAGENTA',
  'BROWN',
  'LT GRAY',
  'DK GRAY',
  'LT BLUE',
  'LT GRN',
  'LT CYN',
  'LT RED',
  'LT MAG',
  'YELLOW',
  'WHITE',
];

export const enum Col {
  BLACK = 0,
  BLUE = 1,
  GREEN = 2,
  CYAN = 3,
  RED = 4,
  MAGENTA = 5,
  BROWN = 6,
  LIGHT_GRAY = 7,
  DARK_GRAY = 8,
  LIGHT_BLUE = 9,
  LIGHT_GREEN = 10,
  LIGHT_CYAN = 11,
  LIGHT_RED = 12,
  LIGHT_MAGENTA = 13,
  YELLOW = 14,
  WHITE = 15,
}

/**
 * Identity palette map for full-bright (level 3) pixel drawing without hue shifting.
 */
export const EGA_IDENTITY: readonly number[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
];

/**
 * Authentic 1989 EGA background-wall color remap:
 * Steps every foreground material color down into muted background tones
 * BEFORE the 50% black checkerboard overlay is applied.
 */
export const WALL_COLOR_REMAP: readonly number[] = [
  Col.BLACK,      // 0  BLACK -> BLACK
  Col.BLACK,      // 1  BLUE -> BLACK
  Col.DARK_GRAY,  // 2  GREEN -> DARK_GRAY
  Col.BLUE,       // 3  CYAN -> BLUE
  Col.BLACK,      // 4  RED -> BLACK
  Col.DARK_GRAY,  // 5  MAGENTA -> DARK_GRAY
  Col.DARK_GRAY,  // 6  BROWN -> DARK_GRAY
  Col.DARK_GRAY,  // 7  LIGHT_GRAY -> DARK_GRAY
  Col.BLACK,      // 8  DARK_GRAY -> BLACK
  Col.BLUE,       // 9  LIGHT_BLUE -> BLUE
  Col.DARK_GRAY,  // 10 LIGHT_GREEN -> DARK_GRAY
  Col.BLUE,       // 11 LIGHT_CYAN -> BLUE
  Col.RED,        // 12 LIGHT_RED -> RED
  Col.MAGENTA,    // 13 LIGHT_MAGENTA -> MAGENTA
  Col.BROWN,      // 14 YELLOW -> BROWN
  Col.LIGHT_GRAY, // 15 WHITE -> LIGHT_GRAY
];

export const enum BiomeId {
  PLAINS = 0,
  FOREST = 1,
  DESERT = 2,
  SNOW = 3,
  MOUNTAINS = 4,
}

export type CollisionClass =
  | 'SOLID'
  | 'PLATFORM'
  | 'DECOR'
  | 'CLIMBABLE'
  | 'LIQUID'
  | 'HAZARD';

export const enum BlockId {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  COBBLESTONE = 4,
  SAND = 5,
  GRAVEL = 6,
  CLAY = 7,
  SNOW = 8,
  ICE = 9,
  WOOD_LOG = 10,
  PLANKS = 11,
  LEAVES = 12,
  CACTUS = 13,
  GLASS = 14,
  BRICKS = 15,
  COAL_ORE = 16,
  IRON_ORE = 17,
  GOLD_ORE = 18,
  DIAMOND_ORE = 19,
  BEDROCK = 20,
  OBSIDIAN = 21,
  WATER = 22,
  LAVA = 23,
  TORCH = 24,
  WORKBENCH = 25,
  FURNACE = 26,
  FURNACE_LIT = 27,
  CHEST = 28,
  DOOR_CLOSED = 29,
  DOOR_OPEN = 30,
  LADDER = 31,
  PLATFORM = 32,
  FARMLAND = 33,
  WHEAT_0 = 34,
  WHEAT_1 = 35,
  WHEAT_2 = 36,
  WHEAT_3 = 37,
  SAPLING = 38,
  FLOWER = 39,
  TALL_GRASS = 40,
  MUSHROOM = 41,
  DEEP_STONE = 42,
  SIGN = 43,
  // Part C & D Extensions
  STONE_BRICKS = 44,
  CRACKED_BRICKS = 45,
  ALTAR = 46,
  COLOSSUS_TROPHY = 47,
  WYRM_TROPHY = 48,
  RAIL = 49,
  PINE_LOG = 50,
  PINE_PLANKS = 51,
  BIRCH_LOG = 52,
  BIRCH_PLANKS = 53,
  FENCE = 54,
  TRAPDOOR_CLOSED = 55,
  TRAPDOOR_OPEN = 56,
  BOOKSHELF = 57,
  TABLE = 58,
  CHAIR = 59,
  BED = 60,
  LAMP_OFF = 61,
  LAMP_ON = 62,
  CHANDELIER = 63,
  BANNER = 64,
  LEVER = 65,
  PRESSURE_PLATE = 66,
  DART_TRAP = 67,
  COLORED_GLASS = 68,
}

export const enum ToolKind {
  NONE = 0,
  PICKAXE = 1,
  AXE = 2,
  SHOVEL = 3,
  SWORD = 4,
  HOE = 5,
  BOW = 6,
  BUCKET = 7,
  FISHING_ROD = 8,
  WIRE_TOOL = 9,
  DYE = 10,
}

export const enum ToolTier {
  NONE = 0,
  WOOD = 1,
  STONE = 2,
  IRON = 3,
  GOLD = 4,
  DIAMOND = 5,
}

export const enum ArmorSlotKind {
  NONE = 0,
  HELMET = 1,
  CHESTPLATE = 2,
  LEGGINGS = 3,
  BOOTS = 4,
}
