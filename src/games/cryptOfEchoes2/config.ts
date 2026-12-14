import type { CellColor } from '../../engine/grid';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — TUNABLE GAMEPLAY, PALETTE & GENERATOR CONFIG
 * Edit formulas, progression curves, player customization options, VGA16 colors,
 * and structured dungeon generator parameters here.
 * ============================================================================
 */

export const RESPAWN_MONSTERS_ON_MAP_REENTRY = false;
export const RESPAWN_TIMER_MINUTES = 0; // 0 = never

export const GAME2_CONFIG = {
  maxLevel: 40,
  statPointsPerLevel: 5,
  baseStat: 5,
  inventoryCapacity: 20,
  maxActiveQuests: 5,

  // Resource & Leveling Formulas
  expToNextLevel: (level: number): number =>
    Math.round(40 * Math.pow(Math.max(1, level), 1.5)),
  maxHpFor: (vitality: number, level: number): number =>
    20 + vitality * 5 + level * 3,
  maxEpFor: (energy: number): number =>
    10 + energy * 4,

  // Combat Formulas
  baseHitChance: 0.78,
  agilityHitBonusPerPoint: 0.01,
  agilityDodgePerPoint: 0.006,
  maxHitChance: 0.96,
  minHitChance: 0.45,
  baseCritChance: 0.05,
  agilityCritPerPoint: 0.006,
  critMultiplier: 1.65,
  baseFleeChance: 0.55,
  agilityFleePerPoint: 0.015,

  // Passive Regeneration (steps/turns per +1 point)
  hpRegenInterval: (vitality: number): number => Math.max(2, 8 - Math.floor(vitality / 4)),
  epRegenInterval: (energy: number): number => Math.max(2, 7 - Math.floor(energy / 4)),

  // Skills
  guardDurationTurns: 3,
  guardDamageFactor: 0.45,
  powerStrikeMultiplier: 1.75,
  powerStrikeFlatBonus: 3,

  // Town & Economy
  starterGold: 30,
  starterPotions: 1,
  innFeeFor: (level: number): number => 8 + level * 3,
  sellPriceRatio: 0.5,
  deathGoldLossRatio: 0.1,

  // Monster AI
  aggroRange: 6,
  floorsPerMap: 3,
  saveStorageKey: 'crypt_of_echoes_2_save_v1',
};

/**
 * Flat CP437 symbols selectable during Character Creation & Rename/Restyle.
 */
export const PLAYER_SYMBOLS: readonly string[] = [
  '@',
  '☺',
  '☻',
  '♦',
  '♣',
  '♠',
  '♥',
  '☼',
  '■',
  '¤',
  'Ω',
  '¶',
];

export interface VgaColorSwatch {
  id: string;
  vgaIndex: number;
  name: string;
  hex: string;
  lumTag: 'LO' | 'MD' | 'HI';
}

/**
 * Exact IBM VGA16 readable swatches for Player Color customization
 * (skips 0: Black #000000 and 1: Dark Blue #0000aa which are unreadable on dark maps).
 */
export const PLAYER_COLOR_SWATCHES: readonly VgaColorSwatch[] = [
  { id: 'green', vgaIndex: 2, name: 'GREEN', hex: '#00aa00', lumTag: 'MD' },
  { id: 'cyan', vgaIndex: 3, name: 'CYAN', hex: '#00aaaa', lumTag: 'MD' },
  { id: 'red', vgaIndex: 4, name: 'RED', hex: '#aa0000', lumTag: 'LO' },
  { id: 'magenta', vgaIndex: 5, name: 'MAGENTA', hex: '#aa00aa', lumTag: 'LO' },
  { id: 'brown', vgaIndex: 6, name: 'AMBER', hex: '#aa5500', lumTag: 'MD' },
  { id: 'light_gray', vgaIndex: 7, name: 'SILVER', hex: '#aaaaaa', lumTag: 'MD' },
  { id: 'dark_gray', vgaIndex: 8, name: 'ASH', hex: '#555555', lumTag: 'LO' },
  { id: 'bright_blue', vgaIndex: 9, name: 'SKY BLUE', hex: '#5555ff', lumTag: 'MD' },
  { id: 'bright_green', vgaIndex: 10, name: 'LIME', hex: '#55ff55', lumTag: 'HI' },
  { id: 'bright_cyan', vgaIndex: 11, name: 'AQUA', hex: '#55ffff', lumTag: 'HI' },
  { id: 'bright_red', vgaIndex: 12, name: 'CRIMSON', hex: '#ff5555', lumTag: 'HI' },
  { id: 'bright_magenta', vgaIndex: 13, name: 'VIOLET', hex: '#ff55ff', lumTag: 'HI' },
  { id: 'yellow', vgaIndex: 14, name: 'GOLD', hex: '#ffff55', lumTag: 'HI' },
  { id: 'white', vgaIndex: 15, name: 'WHITE', hex: '#ffffff', lumTag: 'HI' },
];

export const DEFAULT_PLAYER_SYMBOL = '@';
export const DEFAULT_PLAYER_COLOR_ID = 'yellow';

export function getPlayerColorSwatch(colorId?: string): VgaColorSwatch {
  return (
    PLAYER_COLOR_SWATCHES.find((c) => c.id === colorId) ??
    PLAYER_COLOR_SWATCHES.find((c) => c.id === DEFAULT_PLAYER_COLOR_ID)!
  );
}

/**
 * Structured coarse-grid dungeon generator parameters.
 * Rooms live inside a 4x3 coarse grid on a 29x21 map with >= 2 tiles of solid rock between cells.
 */
export const DUNGEON_GEN_CONFIG = {
  width: 29,
  height: 21,
  coarseCols: 4,
  coarseRows: 3,
  cellOriginsX: [1, 8, 15, 22] as readonly number[],
  cellOriginsY: [1, 8, 15] as readonly number[],
  cellMaxW: 5,
  cellMaxH: 5,
  roomMinW: 3,
  roomMinH: 3,
  minRooms: 7,
  maxRooms: 10,
  extraLoopsMin: 1,
  extraLoopsMax: 2,
  corridorMaxMonsters: 1,
  maxRegenAttempts: 24,
};

/**
 * Semantic glyph-class palette.
 * Uses CRT grid brightness/semantic tokens + readable VGA accents for comparisons/highlights.
 */
export const GLYPH_PALETTE: Record<
  | 'wallNear'
  | 'wallMid'
  | 'wallFar'
  | 'floor'
  | 'door'
  | 'lockedDoor'
  | 'stairs'
  | 'monster'
  | 'boss'
  | 'item'
  | 'quest'
  | 'uiFrame'
  | 'uiTitle'
  | 'uiText'
  | 'uiDim'
  | 'uiHighlight'
  | 'alert'
  | 'good'
  | 'bad'
  | 'cyan',
  CellColor
> = {
  wallNear: 'bright',
  wallMid: 'normal',
  wallFar: 'muted',
  floor: 'dim',
  door: 'accent',
  lockedDoor: '#ff5555',
  stairs: '#55ffff',
  monster: 'bright',
  boss: 'alert',
  item: '#ffff55',
  quest: 'bright',
  uiFrame: 'normal',
  uiTitle: 'bright',
  uiText: 'normal',
  uiDim: 'dim',
  uiHighlight: 'inverseBright',
  alert: 'alert',
  good: '#55ff55',
  bad: '#ff5555',
  cyan: '#55ffff',
};

export type LayoutMode = 'mapMain' | 'viewMain';

export const DEFAULT_LAYOUT_MODE: LayoutMode = 'mapMain';

export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HudLayout {
  mode: LayoutMode;
  map: PanelRect;
  view3d: PanelRect;
  status: PanelRect;
  chronicle: PanelRect;
  topBarY: number;
  hintRow1Y: number;
  hintRow2Y: number;
}

/**
 * Computes non-overlapping 4-panel HUD geometry for both 'mapMain' (default)
 * and 'viewMain' (classic) across 80x25 or larger text grids.
 */
export function computeHudLayout(
  cols: number,
  rows: number,
  mode: LayoutMode = DEFAULT_LAYOUT_MODE
): HudLayout {
  const safeCols = Math.max(78, cols);
  const safeRows = Math.max(25, rows);
  const wsY = 1;
  const wsH = safeRows - 3; // Leaves row 0 top bar & rows-2..rows-1 bottom hints
  const usableW = safeCols - 2; // x = 1 .. cols - 2
  const topBarY = 0;
  const hintRow1Y = safeRows - 2;
  const hintRow2Y = safeRows - 1;

  if (mode === 'viewMain') {
    const viewW = safeCols === 80 ? 42 : Math.round(usableW * 0.54);
    const rightX = 1 + viewW + 1;
    const rightW = usableW - viewW - 1;
    const mapH = safeRows === 25 ? 10 : Math.max(10, Math.round(wsH * 0.45));
    const statusH = Math.min(7, Math.max(5, wsH - mapH - 5));
    const chronicleH = wsH - mapH - statusH;
    return {
      mode,
      view3d: { x: 1, y: wsY, w: viewW, h: wsH },
      map: { x: rightX, y: wsY, w: rightW, h: mapH },
      status: { x: rightX, y: wsY + mapH, w: rightW, h: statusH },
      chronicle: { x: rightX, y: wsY + mapH + statusH, w: rightW, h: chronicleH },
      topBarY,
      hintRow1Y,
      hintRow2Y,
    };
  }

  // 'mapMain' (default): ~60-65% wide MAP on Left, ~38-40% wide & ~45% tall 3D VIEW on Right Top
  const mapW = safeCols === 80 ? 47 : Math.round(usableW * 0.62);
  const rightX = 1 + mapW + 1;
  const rightW = usableW - mapW - 1;
  const viewH = safeRows === 25 ? 10 : Math.max(9, Math.round(wsH * 0.42));
  const remH = wsH - viewH;
  const statusH = remH >= 12 ? 7 : Math.max(5, Math.ceil(remH * 0.56));
  const chronicleH = wsH - viewH - statusH;

  return {
    mode,
    map: { x: 1, y: wsY, w: mapW, h: wsH },
    view3d: { x: rightX, y: wsY, w: rightW, h: viewH },
    status: { x: rightX, y: wsY + viewH, w: rightW, h: statusH },
    chronicle: { x: rightX, y: wsY + viewH + statusH, w: rightW, h: chronicleH },
    topBarY,
    hintRow1Y,
    hintRow2Y,
  };
}
