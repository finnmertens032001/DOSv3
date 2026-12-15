import type { CellColor } from '../../engine/grid';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — TUNABLE GAMEPLAY, PALETTE & GENERATOR CONFIG
 * Edit formulas, progression curves, player customization options, VGA16 colors,
 * and structured dungeon generator parameters here.
 * ============================================================================
 */

export const RESPAWN_MONSTERS_ON_MAP_REENTRY = false;
export const RESPAWN_TIMER_MINUTES = 2; // Timed non-boss respawn in minutes (0 = never)
export const MAX_LEVEL = 120;

const EXP_NEED_TABLE: readonly number[] = Array.from({ length: MAX_LEVEL + 1 }, (_, lv) =>
  lv <= 0 ? 0 : Math.round(40 * Math.pow(lv, 1.5))
);

export function formatExpDisplay(value: number): string {
  const safe = Math.max(0, Math.floor(value));
  if (safe >= 10000) {
    return `${(safe / 1000).toFixed(1)}k`;
  }
  return String(safe);
}

export function tierMultiplier(level: number): number {
  const lv = Math.max(1, Math.min(MAX_LEVEL, Math.round(level)));
  return Number((1 + (lv - 1) * 0.11 + Math.pow((lv - 1) / 35, 1.65) * 1.4).toFixed(2));
}

export function computeGoldDrop(
  baseGold: number,
  playerLevel: number,
  mapTier: number,
  rng: () => number = Math.random
): number {
  const lv = Math.max(1, playerLevel);
  const randFactor = 0.8 + rng() * 0.4;
  return Math.max(1, Math.round(baseGold * (1 + 0.04 * lv) * Math.max(0.1, mapTier) * randFactor));
}

export const STAT_SYSTEM_CONFIG = {
  baseStat: 5,

  str: {
    meleeAtkPerPoint: 1.0,
    baseBackpackCapacity: 20,
    strPerExtraSlot: 5,
  },

  agi: {
    baseHitChance: 0.78,
    hitPerPoint: 0.01,
    minHitChance: 0.45,
    maxHitChance: 0.96,
    baseDodgeChance: 0.02,
    dodgePerPoint: 0.006,
    maxDodgeChance: 0.45,
    baseCritChance: 0.05,
    critPerPoint: 0.006,
    maxCritChance: 0.5,
    critMultiplier: 1.65,
    turnOrderBaseChance: 0.04,
    turnOrderPerPoint: 0.008,
    maxTurnOrderChance: 0.45,
    fleeBaseChance: 0.55,
    fleePerPoint: 0.015,
    maxFleeChance: 0.95,
  },

  vit: {
    hpPerPoint: 5,
    defPerPoint: 0.4,
    baseStatusResist: 0.04,
    statusResistPerPoint: 0.012,
    maxStatusResist: 0.75,
    hpRegenBaseSteps: 8,
    vitPerRegenStepReduction: 4,
    hpRegenMinSteps: 2,
    hpRegenBonusEvery: 40,
  },

  ene: {
    epPerPoint: 4,
    spellPowerBase: 4,
    spellPowerPerPoint: 1.5,
    epRegenBaseSteps: 7,
    enePerRegenStepReduction: 4,
    epRegenMinSteps: 2,
    epRegenBonusEvery: 40,
  },

  gearReq: {
    // Late tiers (6..8) require 60-150 in their primary stat (scaled up to LV 120)
    primaryByTier: [0, 5, 12, 21, 32, 46, 62, 85, 115] as readonly number[],
    spreadByTier: [0, 0, 3, 5, 6, 9, 14, 20, 30] as readonly number[],
    maxLateTierStatReq: 150,
    levelReqPerTierAbove1: 4,
  },

  path: {
    minInvestedForPath: 10,
    singleStatShareThreshold: 0.5,
    ranks: [
      { maxInvestedExclusive: 40, tier: 1, title: 'Novice' },
      { maxInvestedExclusive: 120, tier: 2, title: 'Adept' },
      { maxInvestedExclusive: 250, tier: 3, title: 'Expert' },
      { maxInvestedExclusive: Infinity, tier: 4, title: 'Master' },
    ] as readonly { maxInvestedExclusive: number; tier: number; title: string }[],
    bonuses: {
      wanderer: { maxHpPerRank: 4, meleeAtkPerRank: 1 },
      warrior: { meleeAtkPerRank: 3 },
      rogue: { critPerRank: 0.03, dodgePerRank: 0.02 },
      guardian: { maxHpPerRank: 14, statusResistPerRank: 0.06 },
      mage: { spellPowerPerRank: 4, epRegenBonusPerRank: 1 },
      duelist: { hitPerRank: 0.03, meleeAtkPerRank: 2 },
      knight: { defPerRank: 2, maxHpPerRank: 8 },
      battle_mage: { maxEpPerRank: 8, meleeAtkPerRank: 2 },
      skirmisher: { dodgePerRank: 0.03, defPerRank: 1 },
      trickster: { critPerRank: 0.02, spellPowerPerRank: 3 },
      cleric: { healMultPerRank: 0.1, spellPowerPerRank: 3 },
    },
  },
} as const;

export function getMaxInventoryCapacity(str: number): number {
  const safeStr = Math.max(0, Math.floor(str));
  return (
    STAT_SYSTEM_CONFIG.str.baseBackpackCapacity +
    Math.floor(safeStr / STAT_SYSTEM_CONFIG.str.strPerExtraSlot)
  );
}

export const GAME2_CONFIG = {
  maxLevel: MAX_LEVEL,
  statPointsPerLevel: 5,
  baseStat: STAT_SYSTEM_CONFIG.baseStat,
  inventoryCapacity: STAT_SYSTEM_CONFIG.str.baseBackpackCapacity,
  maxActiveQuests: 5,

  // Resource & Leveling Formulas
  expToNextLevel: (level: number): number => {
    const lv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
    return EXP_NEED_TABLE[lv] ?? Math.round(40 * Math.pow(lv, 1.5));
  },
  maxHpFor: (vitality: number, level: number): number =>
    20 + vitality * STAT_SYSTEM_CONFIG.vit.hpPerPoint + level * 3,
  maxEpFor: (energy: number): number =>
    10 + energy * STAT_SYSTEM_CONFIG.ene.epPerPoint,

  // Combat Formulas (derived from STAT_SYSTEM_CONFIG)
  baseHitChance: STAT_SYSTEM_CONFIG.agi.baseHitChance,
  agilityHitBonusPerPoint: STAT_SYSTEM_CONFIG.agi.hitPerPoint,
  agilityDodgePerPoint: STAT_SYSTEM_CONFIG.agi.dodgePerPoint,
  maxHitChance: STAT_SYSTEM_CONFIG.agi.maxHitChance,
  minHitChance: STAT_SYSTEM_CONFIG.agi.minHitChance,
  baseCritChance: STAT_SYSTEM_CONFIG.agi.baseCritChance,
  agilityCritPerPoint: STAT_SYSTEM_CONFIG.agi.critPerPoint,
  critMultiplier: STAT_SYSTEM_CONFIG.agi.critMultiplier,
  baseFleeChance: STAT_SYSTEM_CONFIG.agi.fleeBaseChance,
  agilityFleePerPoint: STAT_SYSTEM_CONFIG.agi.fleePerPoint,

  // Passive Regeneration (steps/turns per tick)
  hpRegenInterval: (vitality: number): number =>
    Math.max(
      STAT_SYSTEM_CONFIG.vit.hpRegenMinSteps,
      STAT_SYSTEM_CONFIG.vit.hpRegenBaseSteps -
        Math.floor(vitality / STAT_SYSTEM_CONFIG.vit.vitPerRegenStepReduction)
    ),
  epRegenInterval: (energy: number): number =>
    Math.max(
      STAT_SYSTEM_CONFIG.ene.epRegenMinSteps,
      STAT_SYSTEM_CONFIG.ene.epRegenBaseSteps -
        Math.floor(energy / STAT_SYSTEM_CONFIG.ene.enePerRegenStepReduction)
    ),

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
  corridorMaxMonsters: 2,
  maxRegenAttempts: 24,
};

/**
 * Overworld map ("EMBERFALL REGION") default dimensions & fixed-seed scatter parameters.
 */
export const EMBERFALL_REGION_CONFIG = {
  id: 'emberfall_region',
  name: 'EMBERFALL REGION',
  width: 200,
  height: 150,
  seed: 0x454d4252,
  groundDensity: 0.125, // 10-15% sparse dim ground glyphs
  treeChance: 0.045,
  rockChance: 0.014,
  flowerChance: 0.006,
  // Overworld entrance destinations (change caveMapId later when a dedicated cave map is added)
  tombMapId: 'dungeon',
  caveMapId: 'deeper_dungeon',
  towerMapId: 'tower_darkness',
} as const;

export const OVERWORLD_MONSTER_CONFIG = {
  respawnMinutes: 1.5,
  respawnMinPlayerDist: 8,
  gateNoSpawnRadius: 6,
  cityNoSpawnBuffer: 8,
  noticeRange: 5,
  chaseGiveUpRange: 12,
  wanderRadius: 4,
  maxMonsterLevel: 10,
} as const;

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

export type LayoutMode = 'mapMain' | 'viewMain' | 'sketch';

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
  skills: PanelRect;
  barsY: number;
  questJournal: PanelRect;
  topBarY: number;
  footerY: number;
  hintRow1Y: number;
  hintRow2Y: number;
}

/**
 * Computes non-overlapping HUD geometry adhering to the user's layout sketch:
 * - Top-left: Main Map (or 3D view in viewMain)
 * - Under Map: 9 Skill, Spell & item slots box
 * - Below Hotbar: Resource progress bars row (HP red, ENE blue, EXP yellow)
 * - Bottom-left: Large Chronicle and NPC dialogue box
 * - Top-right: 3D Preview viewport (or Map in viewMain)
 * - Middle-right: Status box
 * - Bottom-right: Quest Journal box
 * - Row 24: Single bloatless footer row
 */
export function computeHudLayout(
  cols: number,
  rows: number,
  mode: LayoutMode = DEFAULT_LAYOUT_MODE
): HudLayout {
  const safeCols = Math.max(78, cols);
  const safeRows = Math.max(25, rows);
  const topBarY = 0;
  const footerY = safeRows - 1; // Row 24 in 80x25
  const hintRow1Y = safeRows - 1;
  const hintRow2Y = safeRows - 1;

  // Left column width = 51 (x = 1..51), Right column width = 27 (x = 52..78)
  const leftW = safeCols === 80 ? 51 : Math.round((safeCols - 2) * 0.65);
  const rightX = 1 + leftW;
  const rightW = safeCols - 2 - leftW;

  const skillsH = 3;
  const chronicleH = 6; // 4 inner text rows + 2 border rows
  const mapH = Math.max(11, safeRows - 1 - 1 - skillsH - chronicleH - 1); // 13 rows at 80x25
  const barsY = 1 + mapH + skillsH; // 17 at 80x25

  const view3dH = 8;
  const statusH = 7;
  const questJournalH = safeRows - 1 - (1 + view3dH + statusH); // 24 - 16 = 8

  if (mode === 'viewMain') {
    const viewW = safeCols === 80 ? 42 : Math.round((safeCols - 2) * 0.54);
    const rightX = 1 + viewW + 1;
    const rightW = safeCols - 2 - viewW - 1;
    const mapH = 10;
    const statusH = 7;
    const chronicleH = 5;
    return {
      mode,
      view3d: { x: 1, y: 1, w: viewW, h: 22 },
      map: { x: rightX, y: 1, w: rightW, h: mapH },
      status: { x: rightX, y: 1 + mapH, w: rightW, h: statusH },
      chronicle: { x: rightX, y: 1 + mapH + statusH, w: rightW, h: chronicleH },
      skills: { x: rightX, y: 1 + mapH, w: rightW, h: 3 },
      barsY: 15,
      questJournal: { x: rightX, y: 1 + mapH + statusH, w: rightW, h: chronicleH },
      topBarY,
      footerY,
      hintRow1Y,
      hintRow2Y,
    };
  }

  // 'mapMain' (default sketch layout):
  return {
    mode,
    map: { x: 1, y: 1, w: leftW, h: mapH },
    skills: { x: 1, y: 1 + mapH, w: leftW, h: skillsH },
    barsY,
    chronicle: { x: 1, y: barsY + 1, w: leftW, h: chronicleH },
    view3d: { x: rightX, y: 1, w: rightW, h: view3dH },
    status: { x: rightX, y: 1 + view3dH, w: rightW, h: statusH },
    questJournal: { x: rightX, y: 1 + view3dH + statusH, w: rightW, h: questJournalH },
    topBarY,
    footerY,
    hintRow1Y,
    hintRow2Y,
  };
}

export function wrapTextLines(
  text: string,
  width: number,
  continuationIndent = 0
): string[] {
  const safeW = Math.max(1, Math.floor(width));
  const indent = Math.max(0, Math.min(safeW - 1, Math.floor(continuationIndent)));
  const indentStr = indent > 0 ? ' '.repeat(indent) : '';
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];

  const lines: string[] = [];
  let current = '';

  const pushWrappedWord = (word: string) => {
    let idx = 0;
    while (idx < word.length) {
      const isCont = lines.length > 0;
      const cap = isCont ? safeW - indent : safeW;
      const prefix = isCont ? indentStr : '';
      const chunk = word.slice(idx, idx + Math.max(1, cap));
      lines.push(prefix + chunk);
      idx += chunk.length;
    }
  };

  for (const word of words) {
    const isCont = lines.length > 0;
    const cap = isCont ? safeW - indent : safeW;
    const prefix = isCont ? indentStr : '';
    if (!current) {
      if (word.length <= cap) {
        current = prefix + word;
      } else {
        pushWrappedWord(word);
      }
    } else if (current.length + 1 + word.length <= safeW) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = '';
      if (word.length <= safeW - indent) {
        current = indentStr + word;
      } else {
        pushWrappedWord(word);
      }
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

export function fitText(text: string, width: number, mode: 'clip'): string;
export function fitText(text: string, width: number, mode: 'wrap'): string[];
export function fitText(text: string, width: number, mode: 'wrap' | 'clip'): string | string[] {
  const safeW = Math.max(0, Math.floor(width));
  const raw = String(text ?? '');
  if (mode === 'clip') {
    if (safeW === 0) return '';
    if (raw.length <= safeW) return raw;
    if (safeW === 1) return '>';
    return raw.slice(0, safeW - 1) + '>';
  }
  return wrapTextLines(raw, Math.max(1, safeW), 0);
}

export function scrollText(
  text: string,
  width: number,
  timeSec: number,
  speedCharsPerSec = 5,
  pauseSec = 1.2
): string {
  const safeW = Math.max(0, Math.floor(width));
  if (safeW === 0) return '';
  const raw = String(text ?? '');
  if (raw.length <= safeW) return raw;

  const overflow = raw.length - safeW;
  const travelSec = overflow / Math.max(1, speedCharsPerSec);
  const cycle = pauseSec * 2 + travelSec * 2;
  const t = ((Math.max(0, timeSec) % cycle) + cycle) % cycle;

  let offset = 0;
  if (t < pauseSec) {
    offset = 0;
  } else if (t < pauseSec + travelSec) {
    offset = Math.round(((t - pauseSec) / travelSec) * overflow);
  } else if (t < pauseSec * 2 + travelSec) {
    offset = overflow;
  } else {
    offset = Math.round((1 - (t - (pauseSec * 2 + travelSec)) / travelSec) * overflow);
  }

  return raw.slice(offset, offset + safeW);
}
