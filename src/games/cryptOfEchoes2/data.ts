import type { CellColor } from '../../engine/grid';
import { GAME2_CONFIG, tierMultiplier } from './config';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — DATA TABLES
 * Maps (8), Visual Themes (8), Room Flavors, Monsters & 3-Scale ASCII Sprites,
 * Items/Gear Generator, Skills (3), Quests, and Walkable Emberfall Town Map.
 * ============================================================================
 */

export type Facing = 0 | 1 | 2 | 3; // 0: North, 1: East, 2: South, 3: West

export type StatKey = 'str' | 'agi' | 'vit' | 'ene';

export interface StatBlock {
  str: number;
  agi: number;
  vit: number;
  ene: number;
}

export type SpecialEffect = 'none' | 'poison' | 'slow' | 'drain' | 'burn' | 'summon';

export interface MonsterDef {
  id: string;
  name: string;
  shortGlyph: string;
  hp: number;
  atk: number;
  def: number;
  exp: number;
  goldMin: number;
  goldMax: number;
  special: SpecialEffect;
  level?: number;
  isBoss?: boolean;
  bossSpecialName?: string;
  /** Flat-ASCII sprites scaled by distance 1..3 + brief death frame */
  spriteNear: string[];
  spriteMid: string[];
  spriteFar: string;
  spriteDeath?: string[];
}

export type EquipSlot = 'weapon' | 'armor' | 'charm';
export type PotionId = 'pot_small' | 'pot_med' | 'pot_large' | 'pot_ep';

export type InventoryItem =
  | {
      uid: string;
      kind: 'gear';
      slot: EquipSlot;
      name: string;
      tier: number;
      atkBonus: number;
      defBonus: number;
      hpBonus: number;
      epBonus: number;
      reqLevel: number;
      reqStr: number;
      value: number;
    }
  | {
      uid: string;
      kind: 'potion';
      potionId: PotionId;
      name: string;
      power: number;
      restoresEp?: boolean;
      value: number;
    }
  | {
      uid: string;
      kind: 'trinket';
      name: string;
      tier: number;
      value: number;
    };

export interface PotionDef {
  id: PotionId;
  name: string;
  shortLabel: string;
  power: number;
  restoresEp?: boolean;
  price: number;
  minMapTier: number;
}

export interface SkillDef {
  id: 'power_strike' | 'heal' | 'guard';
  name: string;
  unlockLevel: number;
  epCost: number;
  description: string;
}

export type WallPropKind =
  | 'torch'
  | 'crack'
  | 'chains'
  | 'banner'
  | 'bones'
  | 'crystal'
  | 'vines'
  | 'pillar';

export interface MapVisualTheme {
  id: string;
  wallColorNear: CellColor;
  wallColorMid: CellColor;
  wallColorFar: CellColor;
  trimColor: CellColor;
  floorColor: CellColor;
  ceilingColor: CellColor;
  doorColor: CellColor;
  flameColor: CellColor;
  /** Multi-row repeating ASCII patterns for near/mid walls (pure flat ASCII) */
  nearPattern: readonly string[];
  midPattern: readonly string[];
  farGlyph: string;
  floorGlyph: string;
  ceilingBeam: string;
  props: readonly WallPropKind[];
}

export interface RoomFlavorTemplate {
  id: string;
  name: string;
  minMonsters: number;
  maxMonsters: number;
  chestBias: number;
}

export interface MapConfig {
  index: number;
  id: string;
  name: string;
  reqLevel: number;
  recLevel: string;
  difficulty: number; // 1..8 stars
  tierMultiplier: number;
  lootTier: number;
  monsters: string[];
  bossId: string;
  bossName: string;
  areaNames: [string, string, string];
  keyName: string;
  questItemName: string;
}

export type QuestKind = 'kill' | 'collect' | 'explore' | 'boss';

export interface QuestDef {
  id: string;
  mapId: string;
  title: string;
  kind: QuestKind;
  targetId: string;
  targetName: string;
  targetCount: number;
  rewardGold: number;
  rewardExp: number;
  rewardGearSlot?: EquipSlot;
  requiresPriorBoss?: boolean;
  reqLevel?: number;
  level?: number;
}

export function getQuestLevel(q: QuestDef): number {
  if (q.level !== undefined) return q.level;
  if (q.reqLevel !== undefined) return q.reqLevel;
  const mapCfg = MAPS_CONFIG.find((m) => m.id === q.mapId);
  return mapCfg?.reqLevel ?? 1;
}

export const QUEST_KIND_LABELS: Record<QuestKind, { short: string; full: string }> = {
  kill: { short: 'KILL', full: 'HUNT' },
  collect: { short: 'COLL', full: 'GATHER' },
  explore: { short: 'EXPL', full: 'SCOUT' },
  boss: { short: 'BOSS', full: 'BOUNTY' },
};

export const SKILLS: readonly SkillDef[] = [
  {
    id: 'power_strike',
    name: 'POWER STRIKE',
    unlockLevel: 1,
    epCost: 6,
    description: 'Heavy blow for ~1.75x melee damage.',
  },
  {
    id: 'heal',
    name: 'HEAL',
    unlockLevel: 5,
    epCost: 8,
    description: 'Restore 35% + Energy*2 HP.',
  },
  {
    id: 'guard',
    name: 'GUARD',
    unlockLevel: 10,
    epCost: 7,
    description: 'Reduce incoming damage for 3 turns.',
  },
];

export const POTION_DEFS: Record<PotionId, PotionDef> = {
  pot_small: {
    id: 'pot_small',
    name: 'SMALL HEAL POTION',
    shortLabel: 'S.POT',
    power: 22,
    price: 18,
    minMapTier: 1,
  },
  pot_med: {
    id: 'pot_med',
    name: 'MEDIUM HEAL POTION',
    shortLabel: 'M.POT',
    power: 55,
    price: 48,
    minMapTier: 3,
  },
  pot_large: {
    id: 'pot_large',
    name: 'LARGE HEAL POTION',
    shortLabel: 'L.POT',
    power: 130,
    price: 115,
    minMapTier: 5,
  },
  pot_ep: {
    id: 'pot_ep',
    name: 'ENERGY POTION',
    shortLabel: 'E.POT',
    power: 28,
    restoresEp: true,
    price: 40,
    minMapTier: 1,
  },
};

export const MAP_THEMES: Record<string, MapVisualTheme> = {
  dungeon: {
    id: 'dungeon',
    wallColorNear: '#aaaaaa',
    wallColorMid: 'normal',
    wallColorFar: 'dim',
    trimColor: 'bright',
    floorColor: '#555555',
    ceilingColor: 'dim',
    doorColor: '#aa5500',
    flameColor: '#ffff55',
    nearPattern: ['|___|___|___', '__|___|___|_'],
    midPattern: ['|=|=|=|', '-|-|-|-'],
    farGlyph: '=',
    floorGlyph: '.',
    ceilingBeam: '==+==',
    props: ['torch', 'crack', 'chains'],
  },
  deeper_dungeon: {
    id: 'deeper_dungeon',
    wallColorNear: '#aa5500',
    wallColorMid: 'normal',
    wallColorFar: 'dim',
    trimColor: '#aaaaaa',
    floorColor: '#555555',
    ceilingColor: 'dim',
    doorColor: '#aa5500',
    flameColor: '#ff5555',
    nearPattern: ['/( )\\/( )\\', '\\---/\\---/'],
    midPattern: ['|-|-|-|', '|- - -|'],
    farGlyph: '#',
    floorGlyph: ',',
    ceilingBeam: '/---\\',
    props: ['torch', 'crack', 'bones'],
  },
  frozen_crypt: {
    id: 'frozen_crypt',
    wallColorNear: '#55ffff',
    wallColorMid: '#00aaaa',
    wallColorFar: 'dim',
    trimColor: '#ffffff',
    floorColor: '#00aaaa',
    ceilingColor: 'dim',
    doorColor: '#5555ff',
    flameColor: '#55ffff',
    nearPattern: ['/\\*/\\*/\\*/\\', '\\/*\\/*\\/*\\/'],
    midPattern: ['/*\\/*\\', '\\*/\\*/'],
    farGlyph: '*',
    floorGlyph: '*',
    ceilingBeam: '*---*',
    props: ['crystal', 'crack', 'chains'],
  },
  tower_darkness: {
    id: 'tower_darkness',
    wallColorNear: '#5555ff',
    wallColorMid: '#aaaaaa',
    wallColorFar: 'dim',
    trimColor: '#ff55ff',
    floorColor: '#555555',
    ceilingColor: 'dim',
    doorColor: '#aa00aa',
    flameColor: '#ff55ff',
    nearPattern: ['| | | | | | ', '============'],
    midPattern: ['| | | |', '-------'],
    farGlyph: '|',
    floorGlyph: ':',
    ceilingBeam: '|-^-|',
    props: ['banner', 'torch', 'pillar'],
  },
  sunken_catacombs: {
    id: 'sunken_catacombs',
    wallColorNear: '#00aaaa',
    wallColorMid: '#00aa00',
    wallColorFar: 'dim',
    trimColor: '#55ffff',
    floorColor: '#00aaaa',
    ceilingColor: 'dim',
    doorColor: '#aa5500',
    flameColor: '#55ff55',
    nearPattern: ['|_|~|_|~|_|~', '~|~|_|~|~|_|'],
    midPattern: ['|~|~|~|', '-~-~-~-'],
    farGlyph: '~',
    floorGlyph: '~',
    ceilingBeam: '~===~',
    props: ['vines', 'crack', 'chains'],
  },
  ember_caverns: {
    id: 'ember_caverns',
    wallColorNear: '#ff5555',
    wallColorMid: '#aa0000',
    wallColorFar: 'dim',
    trimColor: '#ffff55',
    floorColor: '#aa5500',
    ceilingColor: 'dim',
    doorColor: '#ffff55',
    flameColor: '#ffff55',
    nearPattern: ['\\/\\/\\/\\/\\/', '/\\/\\/\\/\\/\\'],
    midPattern: ['\\/\\/\\/', '/\\/\\/\\'],
    farGlyph: '^',
    floorGlyph: "'",
    ceilingBeam: '^===^',
    props: ['crack', 'torch', 'chains'],
  },
  bone_cathedral: {
    id: 'bone_cathedral',
    wallColorNear: '#ffffff',
    wallColorMid: '#aaaaaa',
    wallColorFar: 'dim',
    trimColor: '#ff5555',
    floorColor: '#555555',
    ceilingColor: 'dim',
    doorColor: '#aaaaaa',
    flameColor: '#55ff55',
    nearPattern: [')-( )-( )-( ', ' |===|===|  '],
    midPattern: [')-()-()', '|==|==|'],
    farGlyph: '+',
    floorGlyph: '+',
    ceilingBeam: ')-+-(' ,
    props: ['bones', 'pillar', 'banner'],
  },
  throne_of_echoes: {
    id: 'throne_of_echoes',
    wallColorNear: '#ffff55',
    wallColorMid: '#ff55ff',
    wallColorFar: 'dim',
    trimColor: '#ffffff',
    floorColor: '#aa5500',
    ceilingColor: 'dim',
    doorColor: '#ffff55',
    flameColor: '#55ffff',
    nearPattern: ['|#| |#| |#| ', '============'],
    midPattern: ['|#| |#|', '-------'],
    farGlyph: '#',
    floorGlyph: '.',
    ceilingBeam: '+=#=+',
    props: ['pillar', 'banner', 'torch'],
  },
};

export const ROOM_FLAVORS: readonly RoomFlavorTemplate[] = [
  { id: 'guard_room', name: 'Guard Room', minMonsters: 2, maxMonsters: 3, chestBias: 0.25 },
  { id: 'armory', name: 'Old Armory', minMonsters: 2, maxMonsters: 3, chestBias: 0.6 },
  { id: 'crypt', name: 'Silent Crypt', minMonsters: 2, maxMonsters: 4, chestBias: 0.35 },
  { id: 'flooded_hall', name: 'Flooded Hall', minMonsters: 1, maxMonsters: 3, chestBias: 0.25 },
  { id: 'ossuary', name: 'Bone Ossuary', minMonsters: 2, maxMonsters: 4, chestBias: 0.35 },
  { id: 'alchemy_lab', name: 'Alchemy Lab', minMonsters: 2, maxMonsters: 3, chestBias: 0.5 },
  { id: 'watchpost', name: 'Stone Watchpost', minMonsters: 2, maxMonsters: 3, chestBias: 0.2 },
  { id: 'reliquary', name: 'Vault Reliquary', minMonsters: 2, maxMonsters: 3, chestBias: 0.7 },
  { id: 'gallery', name: 'Echoing Gallery', minMonsters: 2, maxMonsters: 3, chestBias: 0.3 },
];

export const MONSTER_TEMPLATES: Record<string, MonsterDef> = {
  rat: {
    id: 'rat',
    name: 'CRYPT RAT',
    shortGlyph: 'r',
    hp: 14,
    atk: 5,
    def: 1,
    exp: 12,
    goldMin: 4,
    goldMax: 9,
    special: 'none',
    spriteNear: [
      '   /\\___/\\   ',
      '  (  o.o  )  ',
      '   >--=--<   ',
      '  /  ___  \\__',
      ' /__|___|__/ ',
    ],
    spriteMid: [' /\\_/\\ ', ' (o.o) ', ' /___\\ '],
    spriteFar: 'r',
    spriteDeath: ['   x   x   ', '  ( ._. )  ', ' ..-----.. '],
  },
  bat: {
    id: 'bat',
    name: 'CAVE BAT',
    shortGlyph: 'b',
    hp: 12,
    atk: 6,
    def: 1,
    exp: 14,
    goldMin: 5,
    goldMax: 10,
    special: 'none',
    spriteNear: [
      ' /\\   ^   /\\ ',
      '/  \\ (.) /  \\',
      '\\   \\___/   /',
      ' \\/ /   \\ \\/ ',
    ],
    spriteMid: [' /\\^/\\ ', '/ (.) \\', '  / \\  '],
    spriteFar: 'b',
    spriteDeath: ['   \\ . /   ', '  -- x --  ', '    / \\    '],
  },
  skeleton: {
    id: 'skeleton',
    name: 'SKELETON',
    shortGlyph: 's',
    hp: 20,
    atk: 7,
    def: 2,
    exp: 18,
    goldMin: 7,
    goldMax: 14,
    special: 'none',
    spriteNear: [
      '    .---.    ',
      '   | o o |   ',
      '    \\-=-/    ',
      '   /|===|\\   ',
      '  / |===| \\  ',
      '    | | |    ',
      '   _| | |_   ',
    ],
    spriteMid: ['  .-.  ', ' |o o| ', ' /|=|\\ ', '  | |  '],
    spriteFar: 's',
    spriteDeath: ['    .---.    ', '  _/ x x \\_  ', ' ..==| |==.. '],
  },
  goblin: {
    id: 'goblin',
    name: 'GOBLIN',
    shortGlyph: 'g',
    hp: 24,
    atk: 8,
    def: 2,
    exp: 22,
    goldMin: 10,
    goldMax: 18,
    special: 'none',
    spriteNear: [
      '  /\\_____/\\  ',
      '  (  >_<  )  ',
      '   \\ --- /   ',
      '  /|=====|\\  ',
      ' / |_____| \\ ',
      '   /     \\   ',
    ],
    spriteMid: [' /\\_/\\ ', ' (>_<) ', ' /|=|\\ ', '  / \\  '],
    spriteFar: 'g',
    spriteDeath: ['   /\\ x /\\   ', '  (  ---  )  ', ' ..=======.. '],
  },
  spider: {
    id: 'spider',
    name: 'CAVE SPIDER',
    shortGlyph: 'x',
    hp: 28,
    atk: 10,
    def: 3,
    exp: 28,
    goldMin: 12,
    goldMax: 22,
    special: 'poison',
    spriteNear: [
      '  /\\ (o) /\\  ',
      ' / /\\___/\\ \\ ',
      '/ / (o_o) \\ \\',
      '\\ \\  \\_/  / /',
      ' \\/       \\/ ',
    ],
    spriteMid: [' /\\o/\\ ', '/ \\_/ \\', '\\/   \\/'],
    spriteFar: 'x',
    spriteDeath: ['  \\  x  /  ', ' --(___)-- ', '  /     \\  '],
  },
  orc: {
    id: 'orc',
    name: 'ORC BRUTE',
    shortGlyph: 'O',
    hp: 36,
    atk: 12,
    def: 4,
    exp: 34,
    goldMin: 15,
    goldMax: 28,
    special: 'none',
    spriteNear: [
      '   [=====]   ',
      '  ( O _ O )  ',
      '   \\_^_^_/   ',
      '  /|#####|\\  ',
      ' / |#####| \\ ',
      '   ||   ||   ',
      '  _||   ||_  ',
    ],
    spriteMid: [' [===] ', ' (O_O) ', ' /|#|\\ ', ' || || '],
    spriteFar: 'O',
    spriteDeath: ['  _[=====]_  ', ' (  x _ x  ) ', '..#########..'],
  },
  ice_wraith: {
    id: 'ice_wraith',
    name: 'ICE WRAITH',
    shortGlyph: 'W',
    hp: 38,
    atk: 13,
    def: 4,
    exp: 42,
    goldMin: 18,
    goldMax: 34,
    special: 'slow',
    spriteNear: [
      '   /^^^^^\\   ',
      '  ( *   * )  ',
      '  /| ~~~ |\\  ',
      ' / |~~~~~| \\ ',
      '   ~  ~  ~   ',
    ],
    spriteMid: [' /^^^\\ ', ' (* *) ', '  ~~~  '],
    spriteFar: 'W',
    spriteDeath: ['   *  ~  *   ', '  ~ (x x) ~  ', '  . ~~~~~ .  '],
  },
  frost_zombie: {
    id: 'frost_zombie',
    name: 'FROST ZOMBIE',
    shortGlyph: 'Z',
    hp: 46,
    atk: 14,
    def: 5,
    exp: 46,
    goldMin: 20,
    goldMax: 36,
    special: 'slow',
    spriteNear: [
      '    .===.    ',
      '   | x x |   ',
      '   | === |   ',
      '  /|=====|\\  ',
      '   |  |  |   ',
      '  _|  |  |_  ',
    ],
    spriteMid: [' .===. ', ' |x x| ', ' /|=|\\ ', '  | |  '],
    spriteFar: 'Z',
    spriteDeath: ['  ..=====..  ', ' | x === x | ', ' ..=======.. '],
  },
  ice_golem: {
    id: 'ice_golem',
    name: 'ICE GOLEM',
    shortGlyph: 'G',
    hp: 58,
    atk: 15,
    def: 8,
    exp: 56,
    goldMin: 26,
    goldMax: 44,
    special: 'slow',
    spriteNear: [
      '  [=======]  ',
      '  | *   * |  ',
      ' /|#######|\\ ',
      '| |#######| |',
      '  ||     ||  ',
      ' [||]   [||] ',
    ],
    spriteMid: [' [===] ', ' |* *| ', '/|###|\\', ' || || '],
    spriteFar: 'G',
    spriteDeath: ['  /==x=x==\\  ', ' |#########| ', '..[].....[]..'],
  },
  shade: {
    id: 'shade',
    name: 'SHADOW SHADE',
    shortGlyph: 'h',
    hp: 44,
    atk: 17,
    def: 5,
    exp: 60,
    goldMin: 28,
    goldMax: 46,
    special: 'drain',
    spriteNear: [
      '    /^^^\\    ',
      '   ( . . )   ',
      '  / |   | \\  ',
      ' /  |~~~|  \\ ',
      '    ~ ~ ~    ',
    ],
    spriteMid: ['  /^\\  ', ' ( . ) ', ' ~ ~ ~ '],
    spriteFar: 'h',
    spriteDeath: ['   .  ~  .   ', '  (  x x  )  ', '   ~  .  ~   '],
  },
  dark_mage: {
    id: 'dark_mage',
    name: 'DARK MAGE',
    shortGlyph: 'M',
    hp: 48,
    atk: 19,
    def: 5,
    exp: 68,
    goldMin: 32,
    goldMax: 52,
    special: 'drain',
    spriteNear: [
      '    _/\\_     ',
      '   /    \\    ',
      '  ( o  o )   ',
      ' * |====| *  ',
      '   |____|    ',
      '  /______\\   ',
    ],
    spriteMid: ['  /^\\  ', ' (o_o) ', '*|===|*', ' /___\\ '],
    spriteFar: 'M',
    spriteDeath: ['   * _/_ *   ', '  (  x_x  )  ', '  ./_____\\.  '],
  },
  gargoyle: {
    id: 'gargoyle',
    name: 'GARGOYLE',
    shortGlyph: 'Y',
    hp: 62,
    atk: 18,
    def: 9,
    exp: 72,
    goldMin: 34,
    goldMax: 56,
    special: 'none',
    spriteNear: [
      ' /\\ /\\^/\\ /\\ ',
      '/ |( o o )| \\',
      '\\ | ===== | /',
      '  /|     |\\  ',
      '  ||     ||  ',
      ' /_\\     /_\\ ',
    ],
    spriteMid: [' /\\^/\\ ', '|(o o)|', ' /| |\\ '],
    spriteFar: 'Y',
    spriteDeath: [' \\/  x x  \\/ ', '  |=======|  ', ' ./_\\   /_\\. '],
  },
  drowned: {
    id: 'drowned',
    name: 'DROWNED DEAD',
    shortGlyph: 'd',
    hp: 64,
    atk: 20,
    def: 7,
    exp: 82,
    goldMin: 40,
    goldMax: 66,
    special: 'poison',
    spriteNear: [
      '   ~=====~   ',
      '  | O   o |  ',
      '  /|~~~~~|\\  ',
      ' / |~~~~~| \\ ',
      '   |  |  |   ',
      '  ~   ~   ~  ',
    ],
    spriteMid: [' ~==~ ', ' |Oo| ', ' /|~\\ ', ' ~  ~ '],
    spriteFar: 'd',
    spriteDeath: ['  ~ x   x ~  ', ' ..~~~~~~~.. '],
  },
  eel: {
    id: 'eel',
    name: 'GIANT EEL',
    shortGlyph: 'e',
    hp: 58,
    atk: 22,
    def: 6,
    exp: 86,
    goldMin: 42,
    goldMax: 68,
    special: 'poison',
    spriteNear: [
      '    /\\       ',
      '  ~(oo)~~~   ',
      '    \\_____\\  ',
      '  ~~~~   ~~~~',
    ],
    spriteMid: [' ~(oo)~ ', '  \\___\\ '],
    spriteFar: 'e',
    spriteDeath: ['  ~(xx)~~~  ', '  ~~~~~~~~  '],
  },
  crab: {
    id: 'crab',
    name: 'BONE CRAB',
    shortGlyph: 'c',
    hp: 72,
    atk: 21,
    def: 10,
    exp: 92,
    goldMin: 46,
    goldMax: 74,
    special: 'poison',
    spriteNear: [
      '  (\\_____/)  ',
      '  (  o_o  )  ',
      ' /|=======|\\ ',
      '/ |_______| \\',
      '/ \\       / \\',
    ],
    spriteMid: [' (\\__/) ', ' (o__o) ', '/|====|\\'],
    spriteFar: 'c',
    spriteDeath: ['  (\\ x_x /)  ', ' ..=======.. '],
  },
  imp: {
    id: 'imp',
    name: 'FIRE IMP',
    shortGlyph: 'i',
    hp: 70,
    atk: 24,
    def: 7,
    exp: 102,
    goldMin: 52,
    goldMax: 84,
    special: 'burn',
    spriteNear: [
      '   /\\   /\\   ',
      '  ( * _ * )  ',
      '  /|=====|\\  ',
      ' / |_____| \\ ',
      '   /     \\   ',
    ],
    spriteMid: [' /\\ /\\ ', ' (*_*) ', ' /|=|\\ '],
    spriteFar: 'i',
    spriteDeath: ['   * x_x *   ', '  .=======.  '],
  },
  beetle: {
    id: 'beetle',
    name: 'MAGMA BEETLE',
    shortGlyph: 'm',
    hp: 82,
    atk: 23,
    def: 11,
    exp: 110,
    goldMin: 56,
    goldMax: 90,
    special: 'burn',
    spriteNear: [
      '   \\_===_/   ',
      '  /( o o )\\  ',
      ' |#########| ',
      '/ \\       / \\',
    ],
    spriteMid: [' \\_=_/ ', '/(o o)\\', '|#####|'],
    spriteFar: 'm',
    spriteDeath: ['  /( x x )\\  ', '..#########..'],
  },
  lava_golem: {
    id: 'lava_golem',
    name: 'LAVA GOLEM',
    shortGlyph: 'L',
    hp: 98,
    atk: 26,
    def: 12,
    exp: 125,
    goldMin: 64,
    goldMax: 104,
    special: 'burn',
    spriteNear: [
      '  [=======]  ',
      '  | *   * |  ',
      ' /|#######|\\ ',
      '  |#######|  ',
      '  ||     ||  ',
      ' [||]   [||] ',
    ],
    spriteMid: [' [===] ', ' |* *| ', '/|###|\\', ' || || '],
    spriteFar: 'L',
    spriteDeath: ['  /==x=x==\\  ', '..#########..'],
  },
  skel_knight: {
    id: 'skel_knight',
    name: 'SKEL KNIGHT',
    shortGlyph: 'K',
    hp: 94,
    atk: 28,
    def: 12,
    exp: 140,
    goldMin: 72,
    goldMax: 116,
    special: 'none',
    spriteNear: [
      '   _/===\\_   ',
      '  | O   O |  ',
      '+/|#######|\\+',
      '  |#######|  ',
      '  ||     ||  ',
      ' _||     ||_ ',
    ],
    spriteMid: [' _/=_ ', ' |OO| ', '/|##|\\', '||  ||'],
    spriteFar: 'K',
    spriteDeath: ['  _/ x x \\_  ', '+.#########.+'],
  },
  necromancer: {
    id: 'necromancer',
    name: 'NECROMANCER',
    shortGlyph: 'N',
    hp: 88,
    atk: 30,
    def: 9,
    exp: 152,
    goldMin: 78,
    goldMax: 124,
    special: 'summon',
    spriteNear: [
      '    _/\\_     ',
      '   ( X_X )   ',
      ' * |#####| * ',
      '   |_____|   ',
      '  /_______\\  ',
    ],
    spriteMid: [' _/\\_ ', ' (XX) ', '*|##|*', '/____\\'],
    spriteFar: 'N',
    spriteDeath: ['   * _/_ *   ', ' ..( x_x ).. '],
  },
  pale_wraith: {
    id: 'pale_wraith',
    name: 'PALE WRAITH',
    shortGlyph: 'P',
    hp: 96,
    atk: 29,
    def: 10,
    exp: 148,
    goldMin: 76,
    goldMax: 120,
    special: 'drain',
    spriteNear: [
      '   /^^^^^\\   ',
      '  ( O   O )  ',
      '  /| ~~~ |\\  ',
      '   ~  ~  ~   ',
    ],
    spriteMid: [' /^^^\\ ', ' (O O) ', '  ~~~  '],
    spriteFar: 'P',
    spriteDeath: ['  ~ (x x) ~  ', '  . ~~~~~ .  '],
  },
  echo_sentinel: {
    id: 'echo_sentinel',
    name: 'ECHO SENTINEL',
    shortGlyph: 'E',
    hp: 116,
    atk: 32,
    def: 14,
    exp: 180,
    goldMin: 95,
    goldMax: 148,
    special: 'drain',
    spriteNear: [
      '  [=/^^^\\=]  ',
      '  |  (O)  |  ',
      ' /|#######|\\ ',
      '  |#######|  ',
      '  ||     ||  ',
    ],
    spriteMid: [' [=^=] ', ' |(O)| ', '/|###|\\'],
    spriteFar: 'E',
    spriteDeath: ['  [=/ x \\=]  ', '..#########..'],
  },
  abyss_knight: {
    id: 'abyss_knight',
    name: 'ABYSS KNIGHT',
    shortGlyph: 'A',
    hp: 128,
    atk: 35,
    def: 15,
    exp: 196,
    goldMin: 105,
    goldMax: 162,
    special: 'burn',
    spriteNear: [
      ' \\_/=====\\_/ ',
      '  | @   @ |  ',
      '+/|#######|\\+',
      '  |#######|  ',
      '  ||     ||  ',
    ],
    spriteMid: [' \\_=_/ ', ' |@ @| ', '/|###|\\'],
    spriteFar: 'A',
    spriteDeath: [' \\_/ x x \\_/ ', '+.#########.+'],
  },
  void_wraith: {
    id: 'void_wraith',
    name: 'VOID WRAITH',
    shortGlyph: 'V',
    hp: 112,
    atk: 34,
    def: 12,
    exp: 188,
    goldMin: 100,
    goldMax: 156,
    special: 'slow',
    spriteNear: [
      '   /^~~~^\\   ',
      '  ( @   @ )  ',
      '  /| ~~~ |\\  ',
      '   ~  ~  ~   ',
    ],
    spriteMid: [' /^~^\\ ', ' (@ @) ', '  ~~~  '],
    spriteFar: 'V',
    spriteDeath: ['  ~ (x x) ~  ', '  . ~~~~~ .  '],
  },

  // 8 MAP BOSSES (taller 6-8 line dramatic ASCII sprites)
  boss_goblin: {
    id: 'boss_goblin',
    name: 'GOBLIN CHIEF',
    shortGlyph: 'B',
    hp: 62,
    atk: 11,
    def: 3,
    exp: 80,
    goldMin: 50,
    goldMax: 80,
    special: 'none',
    isBoss: true,
    bossSpecialName: 'WAR CLUB SMASH',
    spriteNear: [
      '    _/\\_/\\_    ',
      '   /\\_____/\\   ',
      '   ( >___< )   ',
      '  /|#######|\\  ',
      ' / ||#####|| \\ ',
      '   ||     ||   ',
      '  _||     ||_  ',
    ],
    spriteMid: [' _/\\_ ', ' (>_<)', '/|##|\\', ' || ||'],
    spriteFar: 'B',
    spriteDeath: ['  _/\\ x_x /\\_  ', '..###########..'],
  },
  boss_orc: {
    id: 'boss_orc',
    name: 'ORC WARLORD',
    shortGlyph: 'B',
    hp: 110,
    atk: 16,
    def: 5,
    exp: 160,
    goldMin: 95,
    goldMax: 140,
    special: 'none',
    isBoss: true,
    bossSpecialName: 'CLEAVING ROAR',
    spriteNear: [
      '  \\_=======_/  ',
      '  (  O _ O  )  ',
      '  |\\_=_^_=_/|  ',
      '+/|#########|\\+',
      '  ||#######||  ',
      '  ||       ||  ',
      ' /__\\     /__\\ ',
    ],
    spriteMid: [' _===_ ', ' (O_O) ', '/|###|\\', ' || || '],
    spriteFar: 'B',
    spriteDeath: ['  \\_ x _ x _/  ', '..###########..'],
  },
  boss_frozen: {
    id: 'boss_frozen',
    name: 'THE FROZEN KING',
    shortGlyph: 'B',
    hp: 170,
    atk: 20,
    def: 8,
    exp: 260,
    goldMin: 150,
    goldMax: 220,
    special: 'slow',
    isBoss: true,
    bossSpecialName: 'GLACIAL SHARD',
    spriteNear: [
      '  _/^\\/^\\/^\\_  ',
      '  |  (*   *)  | ',
      '  |   \\===/   | ',
      ' /||#########||\\',
      '  ||#########|  ',
      '  ||         || ',
      ' /__\\       /__\\',
    ],
    spriteMid: [' _/^^\\_ ', ' |(**)| ', '/|####|\\', ' ||  || '],
    spriteFar: 'B',
    spriteDeath: ['  *  x   x  *  ', '..###########..'],
  },
  boss_tower: {
    id: 'boss_tower',
    name: 'LORD OF THE TOWER',
    shortGlyph: 'B',
    hp: 230,
    atk: 25,
    def: 10,
    exp: 390,
    goldMin: 220,
    goldMax: 310,
    special: 'drain',
    isBoss: true,
    bossSpecialName: 'VOID SIPHON',
    spriteNear: [
      '    __/|\\__    ',
      '   ( o _ o )   ',
      '  *|#######|*  ',
      '  /|#######|\\  ',
      ' / |_______| \\ ',
      '   /_______\\   ',
    ],
    spriteMid: [' _/|\\_ ', ' (o_o) ', '*|###|*', ' /___\\ '],
    spriteFar: 'B',
    spriteDeath: ['  * ( x _ x ) * ', ' .._________..  '],
  },
  boss_priest: {
    id: 'boss_priest',
    name: 'THE DROWNED PRIEST',
    shortGlyph: 'B',
    hp: 300,
    atk: 29,
    def: 12,
    exp: 540,
    goldMin: 300,
    goldMax: 420,
    special: 'poison',
    isBoss: true,
    bossSpecialName: 'ABYSSAL MIASMA',
    spriteNear: [
      '   ~~/_+\\_~~   ',
      '   ( X _ X )   ',
      '  ~|#######|~  ',
      '  /|#######|\\  ',
      '   |_______|   ',
      '  ~~~~~~~~~~~  ',
    ],
    spriteMid: [' ~/_\\~ ', ' (X_X) ', '~|###|~', ' ~~~~~ '],
    spriteFar: 'B',
    spriteDeath: ['  ~ ( x_x ) ~  ', '  ..~~~~~~~..  '],
  },
  boss_drake: {
    id: 'boss_drake',
    name: 'ASHEN DRAKE',
    shortGlyph: 'B',
    hp: 390,
    atk: 34,
    def: 14,
    exp: 740,
    goldMin: 400,
    goldMax: 560,
    special: 'burn',
    isBoss: true,
    bossSpecialName: 'CINDER BREATH',
    spriteNear: [
      ' /\\_/\\_^_/\\_/\\ ',
      '/  ( * _ * )  \\',
      '\\ /|#######|\\ /',
      ' \\/|#######|\\/ ',
      '   / /   \\ \\   ',
      '  * /     \\ *  ',
    ],
    spriteMid: [' /\\_^_/\\ ', ' ( *_* ) ', '/|#####|\\', '  /   \\  '],
    spriteFar: 'B',
    spriteDeath: [' /\\ ( x_x ) /\\ ', '..###########..'],
  },
  boss_bishop: {
    id: 'boss_bishop',
    name: 'THE BISHOP OF BONES',
    shortGlyph: 'B',
    hp: 490,
    atk: 39,
    def: 16,
    exp: 980,
    goldMin: 540,
    goldMax: 740,
    special: 'summon',
    isBoss: true,
    bossSpecialName: 'BONE LITANY',
    spriteNear: [
      '     _/+\\_     ',
      '   ( O _ O )   ',
      '  +|#######|+  ',
      ' / ||#####|| \\ ',
      '   ||_____||   ',
      '   /_______\\   ',
    ],
    spriteMid: ['  /+\\  ', ' (O_O) ', '+|###|+', ' /___\\ '],
    spriteFar: 'B',
    spriteDeath: ['   + (x_x) +   ', '..___________..'],
  },
  boss_echo: {
    id: 'boss_echo',
    name: 'THE ECHO KING',
    shortGlyph: 'B',
    hp: 650,
    atk: 46,
    def: 19,
    exp: 1400,
    goldMin: 800,
    goldMax: 1200,
    special: 'drain',
    isBoss: true,
    bossSpecialName: 'ECHO CATACLYSM',
    spriteNear: [
      '  _/\\_/\\_/\\_/\\_  ',
      ' |  (@)   (@)  | ',
      ' |    \\===/    | ',
      '/||###########||\\',
      '* |    =#=    | *',
      '  ||         ||  ',
      ' /__\\       /__\\ ',
    ],
    spriteMid: [' _/\\_/\\_ ', '| (@)(@) |', '/|######|\\', ' ||    || '],
    spriteFar: 'B',
    spriteDeath: ['  _ (x) (x) _  ', '..###########..'],
  },

  // OVERWORLD ZONE MONSTERS (Levels 1-10 max)
  green_slime: {
    id: 'green_slime',
    name: 'GREEN SLIME',
    shortGlyph: 'o',
    level: 1,
    hp: 13,
    atk: 4,
    def: 1,
    exp: 11,
    goldMin: 3,
    goldMax: 8,
    special: 'none',
    spriteNear: [
      '    ._____.    ',
      '  ./  o  o \\.  ',
      ' |   .____.  | ',
      ' |___________| ',
    ],
    spriteMid: [' .___. ', '| o o |', '|_____|'],
    spriteFar: 'o',
    spriteDeath: ['  ..__x___x__..  ', ' ~~~~~~~~~~~~~~~ '],
  },
  crow: {
    id: 'crow',
    name: 'CARRION CROW',
    shortGlyph: 'v',
    level: 2,
    hp: 15,
    atk: 6,
    def: 1,
    exp: 13,
    goldMin: 4,
    goldMax: 10,
    special: 'none',
    spriteNear: [
      '  /\\   ^   /\\  ',
      ' /  \\(o> )/  \\ ',
      '/    \\___/    \\',
      '     /   \\     ',
    ],
    spriteMid: [' /\\^/\\ ', '/(o> )\\', '  / \\  '],
    spriteFar: 'v',
    spriteDeath: ['   \\  .  /   ', '  -- x x --  '],
  },
  wild_dog: {
    id: 'wild_dog',
    name: 'WILD DOG',
    shortGlyph: 'd',
    level: 2,
    hp: 18,
    atk: 7,
    def: 1,
    exp: 15,
    goldMin: 5,
    goldMax: 12,
    special: 'none',
    spriteNear: [
      '  /\\_/\\      ',
      ' ( o.o )===\\ ',
      '  \\ ^ /|   | ',
      '  /| | |   | ',
      '   | | |   | ',
    ],
    spriteMid: [' /\\_/\\ ', '( o.o )', ' /| |\\ '],
    spriteFar: 'd',
    spriteDeath: ['  /\\ x_x /\\  ', ' ..=======.. '],
  },
  wolf: {
    id: 'wolf',
    name: 'TIMBER WOLF',
    shortGlyph: 'w',
    level: 4,
    hp: 24,
    atk: 9,
    def: 2,
    exp: 22,
    goldMin: 8,
    goldMax: 16,
    special: 'none',
    spriteNear: [
      '  /\\   /\\    ',
      ' /  \\_/  \\   ',
      ' ( *   * )==\\',
      '  \\ VVV /   |',
      '  /|   ||   |',
    ],
    spriteMid: [' /\\_/\\ ', ' (* *) ', ' /| |\\ '],
    spriteFar: 'w',
    spriteDeath: ['  /\\ x_x /\\  ', '..=========..'],
  },
  boar: {
    id: 'boar',
    name: 'WILD BOAR',
    shortGlyph: 'b',
    level: 4,
    hp: 28,
    atk: 9,
    def: 3,
    exp: 24,
    goldMin: 9,
    goldMax: 18,
    special: 'none',
    spriteNear: [
      '   .=====.   ',
      ' \\( o _ o )/ ',
      '  \\__===__/  ',
      '  /|#####|\\  ',
      '   ||   ||   ',
    ],
    spriteMid: [' .===. ', '\\(o_o)/', ' || || '],
    spriteFar: 'b',
    spriteDeath: ['  \\ x _ x /  ', '..#########..'],
  },
  forest_spider: {
    id: 'forest_spider',
    name: 'FOREST SPIDER',
    shortGlyph: 'x',
    level: 5,
    hp: 26,
    atk: 10,
    def: 2,
    exp: 26,
    goldMin: 10,
    goldMax: 20,
    special: 'poison',
    spriteNear: [
      '  /\\ (o) /\\  ',
      ' / /\\___/\\ \\ ',
      '/ / (o_o) \\ \\',
      '\\ \\  \\_/  / /',
      ' \\/       \\/ ',
    ],
    spriteMid: [' /\\o/\\ ', '/ \\_/ \\', '\\/   \\/'],
    spriteFar: 'x',
    spriteDeath: ['  \\  x  /  ', ' --(___)-- '],
  },
  goblin_scout: {
    id: 'goblin_scout',
    name: 'GOBLIN SCOUT',
    shortGlyph: 'g',
    level: 6,
    hp: 30,
    atk: 11,
    def: 3,
    exp: 29,
    goldMin: 12,
    goldMax: 22,
    special: 'none',
    spriteNear: [
      '  /\\_____/\\  ',
      '  (  >_<  )  ',
      '   \\ --- /   ',
      '  /|=====|\\  ',
      '   /     \\   ',
    ],
    spriteMid: [' /\\_/\\ ', ' (>_<) ', ' /|=|\\ '],
    spriteFar: 'g',
    spriteDeath: ['   /\\ x /\\   ', ' ..=======.. '],
  },
  giant_frog: {
    id: 'giant_frog',
    name: 'GIANT FROG',
    shortGlyph: 'f',
    level: 3,
    hp: 20,
    atk: 7,
    def: 2,
    exp: 18,
    goldMin: 6,
    goldMax: 14,
    special: 'none',
    spriteNear: [
      '   (o)___(o)   ',
      '  /   ___   \\  ',
      ' (   (___)   ) ',
      ' /\\_________/\\ ',
    ],
    spriteMid: [' (o)_(o) ', '/ (___) \\', '/\\_____/\\'],
    spriteFar: 'f',
    spriteDeath: ['  (x)___(x)  ', ' .._______.. '],
  },
  river_crab: {
    id: 'river_crab',
    name: 'RIVER CRAB',
    shortGlyph: 'c',
    level: 4,
    hp: 24,
    atk: 8,
    def: 3,
    exp: 21,
    goldMin: 8,
    goldMax: 16,
    special: 'none',
    spriteNear: [
      '  (\\_____/)  ',
      '  (  o_o  )  ',
      ' /|=======|\\ ',
      '/ \\       / \\',
    ],
    spriteMid: [' (\\__/) ', ' (o__o) ', '/|====|\\'],
    spriteFar: 'c',
    spriteDeath: ['  (\\ x_x /)  ', ' ..=======.. '],
  },
  zombie: {
    id: 'zombie',
    name: 'ZOMBIE',
    shortGlyph: 'z',
    level: 6,
    hp: 32,
    atk: 10,
    def: 3,
    exp: 30,
    goldMin: 12,
    goldMax: 22,
    special: 'slow',
    spriteNear: [
      '    .===.    ',
      '   | x o |   ',
      '   | === |   ',
      '  /|=====|\\  ',
      '  _|  |  |_  ',
    ],
    spriteMid: [' .===. ', ' |x o| ', ' /|=|\\ ', '  | |  '],
    spriteFar: 'z',
    spriteDeath: ['  ..=====..  ', ' | x === x | '],
  },
  ghoul: {
    id: 'ghoul',
    name: 'GHOUL',
    shortGlyph: 'G',
    level: 7,
    hp: 36,
    atk: 12,
    def: 3,
    exp: 34,
    goldMin: 14,
    goldMax: 26,
    special: 'poison',
    spriteNear: [
      '   _/===\\_   ',
      '  ( X   X )  ',
      '  /|\\___/|\\  ',
      ' / |     | \\ ',
      '   /     \\   ',
    ],
    spriteMid: [' _/=_ ', ' (XX) ', '/|\\_/|\\'],
    spriteFar: 'G',
    spriteDeath: ['  _/ x x \\_  ', ' ..=======.. '],
  },
  rock_lizard: {
    id: 'rock_lizard',
    name: 'ROCK LIZARD',
    shortGlyph: 'l',
    level: 7,
    hp: 36,
    atk: 12,
    def: 4,
    exp: 35,
    goldMin: 14,
    goldMax: 26,
    special: 'none',
    spriteNear: [
      '   /\\___/\\   ',
      '  < o   o >  ',
      ' /|#######|\\ ',
      '  /|_____|\\  ',
    ],
    spriteMid: [' /\\_/\\ ', '< o o >', ' /|#|\\ '],
    spriteFar: 'l',
    spriteDeath: ['  < x   x >  ', '..#########..'],
  },
  mountain_goblin: {
    id: 'mountain_goblin',
    name: 'MTN GOBLIN',
    shortGlyph: 'g',
    level: 8,
    hp: 38,
    atk: 13,
    def: 4,
    exp: 38,
    goldMin: 16,
    goldMax: 30,
    special: 'none',
    spriteNear: [
      '  /\\_____/\\  ',
      '  (  O_O  )  ',
      ' +/|#####|\\+ ',
      '   ||   ||   ',
      '  _||   ||_  ',
    ],
    spriteMid: [' /\\_/\\ ', ' (O_O) ', '+|###|+'],
    spriteFar: 'g',
    spriteDeath: ['   /\\ x /\\   ', '..#########..'],
  },
  cave_bat: {
    id: 'cave_bat',
    name: 'CAVE BAT',
    shortGlyph: 'b',
    level: 6,
    hp: 27,
    atk: 11,
    def: 2,
    exp: 28,
    goldMin: 11,
    goldMax: 21,
    special: 'none',
    spriteNear: [
      ' /\\   ^   /\\ ',
      '/  \\ (.) /  \\',
      '\\   \\___/   /',
      ' \\/ /   \\ \\/ ',
    ],
    spriteMid: [' /\\^/\\ ', '/ (.) \\', '  / \\  '],
    spriteFar: 'b',
    spriteDeath: ['   \\ . /   ', '  -- x --  '],
  },
  shade_wisp: {
    id: 'shade_wisp',
    name: 'SHADE WISP',
    shortGlyph: 'h',
    level: 8,
    hp: 36,
    atk: 14,
    def: 3,
    exp: 42,
    goldMin: 18,
    goldMax: 32,
    special: 'drain',
    spriteNear: [
      '    /^^^\\    ',
      '   ( . . )   ',
      '  / |~~~| \\  ',
      '    ~ ~ ~    ',
    ],
    spriteMid: ['  /^\\  ', ' ( . ) ', ' ~ ~ ~ '],
    spriteFar: 'h',
    spriteDeath: ['   .  ~  .   ', '  (  x x  )  '],
  },
  scarecrow: {
    id: 'scarecrow',
    name: 'SCARECROW',
    shortGlyph: 'S',
    level: 9,
    hp: 44,
    atk: 14,
    def: 4,
    exp: 46,
    goldMin: 20,
    goldMax: 36,
    special: 'slow',
    spriteNear: [
      '    _/\\_     ',
      '   ( *_* )   ',
      '--==|###|==--',
      '    |___|    ',
      '    /   \\    ',
    ],
    spriteMid: [' _/\\_ ', ' (*_*)', '-|#|#-'],
    spriteFar: 'S',
    spriteDeath: ['   * x_x *   ', '--==|___|==--'],
  },
  dark_acolyte: {
    id: 'dark_acolyte',
    name: 'DARK ACOLYTE',
    shortGlyph: 'k',
    level: 10,
    hp: 46,
    atk: 15,
    def: 4,
    exp: 52,
    goldMin: 24,
    goldMax: 42,
    special: 'drain',
    spriteNear: [
      '    _/\\_     ',
      '   /    \\    ',
      '  ( o  o )   ',
      ' * |====| *  ',
      '  /______\\   ',
    ],
    spriteMid: ['  /^\\  ', ' (o_o) ', '*|===|*'],
    spriteFar: 'k',
    spriteDeath: ['   * _/_ *   ', '  (  x_x  )  '],
  },
  boss_grave_ghoul: {
    id: 'boss_grave_ghoul',
    name: 'GRAVE WIGHT',
    shortGlyph: 'B',
    level: 4,
    hp: 55,
    atk: 12,
    def: 3,
    exp: 75,
    goldMin: 35,
    goldMax: 55,
    special: 'slow',
    isBoss: true,
    bossSpecialName: 'GRAVE CHILL',
    spriteNear: [
      '   ~~/===\\~~   ',
      '   ( X   X )   ',
      '  ~|#######|~  ',
      '  /|#######|\\  ',
      '   |_______|   ',
      '   /       \\   ',
    ],
    spriteMid: [' ~/=\\~ ', ' (X X) ', '/|###|\\', '  / \\  '],
    spriteFar: 'B',
    spriteDeath: ['  ~ x   x ~  ', ' ..=======.. '],
  },
  boss_mtn_crag: {
    id: 'boss_mtn_crag',
    name: 'CRAG BEHEMOTH',
    shortGlyph: 'B',
    level: 5,
    hp: 75,
    atk: 14,
    def: 5,
    exp: 95,
    goldMin: 45,
    goldMax: 70,
    special: 'none',
    isBoss: true,
    bossSpecialName: 'BOULDER CRUSH',
    spriteNear: [
      '  [=======]  ',
      '  | O   O |  ',
      ' /|#######|\\ ',
      '| |#######| |',
      '  ||     ||  ',
      ' [||]   [||] ',
    ],
    spriteMid: [' [===] ', ' |O O| ', '/|###|\\', ' || || '],
    spriteFar: 'B',
    spriteDeath: ['  /==x=x==\\  ', '..#########..'],
  },
};

export const MAPS_CONFIG: readonly MapConfig[] = [
  {
    index: 0,
    id: 'dungeon',
    name: 'DUNGEON',
    reqLevel: 1,
    recLevel: '1-4',
    difficulty: 1,
    tierMultiplier: 1.0,
    lootTier: 1,
    monsters: ['rat', 'bat', 'skeleton', 'goblin'],
    bossId: 'boss_goblin',
    bossName: 'Goblin Chief',
    areaNames: ['DAMP ENTRY', 'STONE CELLARS', 'CHIEF DEN'],
    keyName: 'IRON KEY',
    questItemName: 'CRYPT RELIC',
  },
  {
    index: 1,
    id: 'deeper_dungeon',
    name: 'DEEPER DUNGEON',
    reqLevel: 5,
    recLevel: '5-8',
    difficulty: 2,
    tierMultiplier: 1.45,
    lootTier: 2,
    monsters: ['skeleton', 'spider', 'orc'],
    bossId: 'boss_orc',
    bossName: 'Orc Warlord',
    areaNames: ['BONE CORRIDOR', 'SPIDER NESTS', 'WARLORD HALL'],
    keyName: 'BRONZE KEY',
    questItemName: 'ORCISH TOTEM',
  },
  {
    index: 2,
    id: 'frozen_crypt',
    name: 'FROZEN CRYPT',
    reqLevel: 9,
    recLevel: '9-12',
    difficulty: 3,
    tierMultiplier: 1.95,
    lootTier: 3,
    monsters: ['ice_wraith', 'frost_zombie', 'ice_golem'],
    bossId: 'boss_frozen',
    bossName: 'The Frozen King',
    areaNames: ['RIME PASSAGE', 'GLACIAL VAULT', 'FROST THRONE'],
    keyName: 'FROST KEY',
    questItemName: 'RIME SHARD',
  },
  {
    index: 3,
    id: 'tower_darkness',
    name: 'TOWER OF DARKNESS',
    reqLevel: 13,
    recLevel: '13-17',
    difficulty: 4,
    tierMultiplier: 2.55,
    lootTier: 4,
    monsters: ['shade', 'dark_mage', 'gargoyle'],
    bossId: 'boss_tower',
    bossName: 'Lord of the Tower',
    areaNames: ['SHADOW STEPS', 'ARCANE GALLERY', 'SPIRE SUMMIT'],
    keyName: 'OBSIDIAN KEY',
    questItemName: 'SHADOW TOME',
  },
  {
    index: 4,
    id: 'sunken_catacombs',
    name: 'SUNKEN CATACOMBS',
    reqLevel: 18,
    recLevel: '18-22',
    difficulty: 5,
    tierMultiplier: 3.25,
    lootTier: 5,
    monsters: ['drowned', 'eel', 'crab'],
    bossId: 'boss_priest',
    bossName: 'The Drowned Priest',
    areaNames: ['FLOODED CRYPT', 'BRINE CANAL', 'SUNKEN ALTAR'],
    keyName: 'CORAL KEY',
    questItemName: 'SALT RELIC',
  },
  {
    index: 5,
    id: 'ember_caverns',
    name: 'EMBER CAVERNS',
    reqLevel: 23,
    recLevel: '23-28',
    difficulty: 6,
    tierMultiplier: 4.1,
    lootTier: 6,
    monsters: ['imp', 'beetle', 'lava_golem'],
    bossId: 'boss_drake',
    bossName: 'Ashen Drake',
    areaNames: ['SMOLDERING RIFT', 'MAGMA TUNNELS', 'DRAKE CALDERA'],
    keyName: 'CINDER KEY',
    questItemName: 'EMBER CORE',
  },
  {
    index: 6,
    id: 'bone_cathedral',
    name: 'BONE CATHEDRAL',
    reqLevel: 29,
    recLevel: '29-34',
    difficulty: 7,
    tierMultiplier: 5.1,
    lootTier: 7,
    monsters: ['skel_knight', 'necromancer', 'pale_wraith'],
    bossId: 'boss_bishop',
    bossName: 'The Bishop of Bones',
    areaNames: ['OSSUARY NAVE', 'CHANCEL OF ASH', 'BISHOP SANCTUM'],
    keyName: 'IVORY KEY',
    questItemName: 'OSSUARY CROWN',
  },
  {
    index: 7,
    id: 'throne_of_echoes',
    name: 'THRONE OF ECHOES',
    reqLevel: 35,
    recLevel: '35-40',
    difficulty: 8,
    tierMultiplier: 6.3,
    lootTier: 8,
    monsters: ['echo_sentinel', 'abyss_knight', 'void_wraith'],
    bossId: 'boss_echo',
    bossName: 'The Echo King',
    areaNames: ['ECHOING HALL', 'ABYSSAL NAVE', 'ROYAL THRONE'],
    keyName: 'CROWN KEY',
    questItemName: 'ECHO SIGIL',
  },
];

export const QUESTS_CONFIG: readonly QuestDef[] = [
  // EMBERFALL REGION — STARTER GUILD QUESTS (8)
  {
    id: 'sq_rats',
    mapId: 'emberfall_region',
    title: 'Cull Plains Rats',
    kind: 'kill',
    level: 1,
    targetId: 'rat',
    targetName: 'Plains Rat',
    targetCount: 4,
    rewardGold: 40,
    rewardExp: 50,
  },
  {
    id: 'sq_wolves',
    mapId: 'emberfall_region',
    title: 'Hunt Timber Wolves',
    kind: 'kill',
    level: 2,
    targetId: 'wolf',
    targetName: 'Timber Wolf',
    targetCount: 3,
    rewardGold: 55,
    rewardExp: 70,
    rewardGearSlot: 'weapon',
  },
  {
    id: 'sq_skeletons',
    mapId: 'emberfall_region',
    title: 'Purge Graveyard Skeletons',
    kind: 'kill',
    level: 3,
    targetId: 'skeleton',
    targetName: 'Skeleton',
    targetCount: 3,
    rewardGold: 60,
    rewardExp: 75,
  },
  {
    id: 'sq_herbs',
    mapId: 'emberfall_region',
    title: 'Gather Plains Herbs',
    kind: 'collect',
    level: 1,
    targetId: 'plains_herbs',
    targetName: 'Plains Herbs',
    targetCount: 3,
    rewardGold: 45,
    rewardExp: 55,
  },
  {
    id: 'sq_pelts',
    mapId: 'emberfall_region',
    title: 'Collect Wolf Pelts',
    kind: 'collect',
    level: 2,
    targetId: 'wolf_pelt',
    targetName: 'Wolf Pelt',
    targetCount: 2,
    rewardGold: 55,
    rewardExp: 65,
  },
  {
    id: 'sq_explore',
    mapId: 'emberfall_region',
    title: 'Scout Region Landmarks',
    kind: 'explore',
    level: 3,
    targetId: 'landmarks',
    targetName: 'Tomb, Cave & Tower',
    targetCount: 3,
    rewardGold: 75,
    rewardExp: 90,
    rewardGearSlot: 'armor',
  },
  {
    id: 'sq_boss_grave',
    mapId: 'emberfall_region',
    title: 'Slay the Grave Wight',
    kind: 'boss',
    level: 4,
    targetId: 'boss_grave_ghoul',
    targetName: 'Grave Wight',
    targetCount: 1,
    rewardGold: 120,
    rewardExp: 150,
    rewardGearSlot: 'charm',
  },
  {
    id: 'sq_boss_crag',
    mapId: 'emberfall_region',
    title: 'Slay Crag Behemoth',
    kind: 'boss',
    level: 5,
    targetId: 'boss_mtn_crag',
    targetName: 'Crag Behemoth',
    targetCount: 1,
    rewardGold: 140,
    rewardExp: 180,
    rewardGearSlot: 'weapon',
  },

  // Map 1: Dungeon
  {
    id: 'q1_rats',
    mapId: 'dungeon',
    title: 'Clear the Cellar Rats',
    kind: 'kill',
    targetId: 'rat',
    targetName: 'Crypt Rat',
    targetCount: 4,
    rewardGold: 35,
    rewardExp: 45,
  },
  {
    id: 'q1_relics',
    mapId: 'dungeon',
    title: 'Recover Crypt Relics',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Crypt Relic',
    targetCount: 3,
    rewardGold: 45,
    rewardExp: 60,
    rewardGearSlot: 'charm',
  },
  {
    id: 'q1_boss',
    mapId: 'dungeon',
    title: 'Slay the Goblin Chief',
    kind: 'boss',
    targetId: 'boss_goblin',
    targetName: 'Goblin Chief',
    targetCount: 1,
    rewardGold: 90,
    rewardExp: 120,
    rewardGearSlot: 'weapon',
  },

  // Map 2: Deeper Dungeon
  {
    id: 'q2_spiders',
    mapId: 'deeper_dungeon',
    title: 'Cull Cave Spiders',
    kind: 'kill',
    targetId: 'spider',
    targetName: 'Cave Spider',
    targetCount: 5,
    rewardGold: 85,
    rewardExp: 140,
    requiresPriorBoss: true,
  },
  {
    id: 'q2_totems',
    mapId: 'deeper_dungeon',
    title: 'Gather Orcish Totems',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Orcish Totem',
    targetCount: 3,
    rewardGold: 100,
    rewardExp: 165,
  },
  {
    id: 'q2_boss',
    mapId: 'deeper_dungeon',
    title: 'Defeat the Orc Warlord',
    kind: 'boss',
    targetId: 'boss_orc',
    targetName: 'Orc Warlord',
    targetCount: 1,
    rewardGold: 175,
    rewardExp: 260,
    rewardGearSlot: 'armor',
  },

  // Map 3: Frozen Crypt
  {
    id: 'q3_wraiths',
    mapId: 'frozen_crypt',
    title: 'Banish Ice Wraiths',
    kind: 'kill',
    targetId: 'ice_wraith',
    targetName: 'Ice Wraith',
    targetCount: 5,
    rewardGold: 160,
    rewardExp: 280,
    requiresPriorBoss: true,
  },
  {
    id: 'q3_shards',
    mapId: 'frozen_crypt',
    title: 'Collect Rime Shards',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Rime Shard',
    targetCount: 4,
    rewardGold: 190,
    rewardExp: 320,
    rewardGearSlot: 'charm',
  },
  {
    id: 'q3_boss',
    mapId: 'frozen_crypt',
    title: 'Dethrone the Frozen King',
    kind: 'boss',
    targetId: 'boss_frozen',
    targetName: 'The Frozen King',
    targetCount: 1,
    rewardGold: 300,
    rewardExp: 480,
    rewardGearSlot: 'weapon',
  },

  // Map 4: Tower of Darkness
  {
    id: 'q4_mages',
    mapId: 'tower_darkness',
    title: 'Silence Dark Mages',
    kind: 'kill',
    targetId: 'dark_mage',
    targetName: 'Dark Mage',
    targetCount: 5,
    rewardGold: 260,
    rewardExp: 460,
    requiresPriorBoss: true,
  },
  {
    id: 'q4_tomes',
    mapId: 'tower_darkness',
    title: 'Seize Shadow Tomes',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Shadow Tome',
    targetCount: 4,
    rewardGold: 300,
    rewardExp: 520,
  },
  {
    id: 'q4_boss',
    mapId: 'tower_darkness',
    title: 'Fall of the Tower Lord',
    kind: 'boss',
    targetId: 'boss_tower',
    targetName: 'Lord of the Tower',
    targetCount: 1,
    rewardGold: 460,
    rewardExp: 780,
    rewardGearSlot: 'armor',
  },

  // Map 5: Sunken Catacombs
  {
    id: 'q5_crabs',
    mapId: 'sunken_catacombs',
    title: 'Crack the Bone Crabs',
    kind: 'kill',
    targetId: 'crab',
    targetName: 'Bone Crab',
    targetCount: 6,
    rewardGold: 400,
    rewardExp: 720,
    requiresPriorBoss: true,
  },
  {
    id: 'q5_relics',
    mapId: 'sunken_catacombs',
    title: 'Salvage Salt Relics',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Salt Relic',
    targetCount: 4,
    rewardGold: 440,
    rewardExp: 800,
    rewardGearSlot: 'charm',
  },
  {
    id: 'q5_boss',
    mapId: 'sunken_catacombs',
    title: 'Purge the Drowned Priest',
    kind: 'boss',
    targetId: 'boss_priest',
    targetName: 'The Drowned Priest',
    targetCount: 1,
    rewardGold: 660,
    rewardExp: 1120,
    rewardGearSlot: 'weapon',
  },

  // Map 6: Ember Caverns
  {
    id: 'q6_golems',
    mapId: 'ember_caverns',
    title: 'Shatter Lava Golems',
    kind: 'kill',
    targetId: 'lava_golem',
    targetName: 'Lava Golem',
    targetCount: 5,
    rewardGold: 560,
    rewardExp: 1050,
    requiresPriorBoss: true,
  },
  {
    id: 'q6_cores',
    mapId: 'ember_caverns',
    title: 'Harvest Ember Cores',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Ember Core',
    targetCount: 4,
    rewardGold: 620,
    rewardExp: 1150,
  },
  {
    id: 'q6_boss',
    mapId: 'ember_caverns',
    title: 'Slay the Ashen Drake',
    kind: 'boss',
    targetId: 'boss_drake',
    targetName: 'Ashen Drake',
    targetCount: 1,
    rewardGold: 920,
    rewardExp: 1650,
    rewardGearSlot: 'armor',
  },

  // Map 7: Bone Cathedral
  {
    id: 'q7_necro',
    mapId: 'bone_cathedral',
    title: 'Halt the Necromancers',
    kind: 'kill',
    targetId: 'necromancer',
    targetName: 'Necromancer',
    targetCount: 5,
    rewardGold: 780,
    rewardExp: 1500,
    requiresPriorBoss: true,
  },
  {
    id: 'q7_crowns',
    mapId: 'bone_cathedral',
    title: 'Claim Ossuary Crowns',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Ossuary Crown',
    targetCount: 4,
    rewardGold: 860,
    rewardExp: 1650,
    rewardGearSlot: 'charm',
  },
  {
    id: 'q7_boss',
    mapId: 'bone_cathedral',
    title: 'End the Bishop of Bones',
    kind: 'boss',
    targetId: 'boss_bishop',
    targetName: 'The Bishop of Bones',
    targetCount: 1,
    rewardGold: 1300,
    rewardExp: 2300,
    rewardGearSlot: 'weapon',
  },

  // Map 8: Throne of Echoes
  {
    id: 'q8_elites',
    mapId: 'throne_of_echoes',
    title: 'Break the Abyssal Guard',
    kind: 'kill',
    targetId: 'abyss_knight',
    targetName: 'Abyss Knight',
    targetCount: 6,
    rewardGold: 1100,
    rewardExp: 2200,
    requiresPriorBoss: true,
  },
  {
    id: 'q8_sigils',
    mapId: 'throne_of_echoes',
    title: 'Gather Echo Sigils',
    kind: 'collect',
    targetId: 'quest_item',
    targetName: 'Echo Sigil',
    targetCount: 4,
    rewardGold: 1200,
    rewardExp: 2400,
  },
  {
    id: 'q8_boss',
    mapId: 'throne_of_echoes',
    title: 'Defeat the Echo King',
    kind: 'boss',
    targetId: 'boss_echo',
    targetName: 'The Echo King',
    targetCount: 1,
    rewardGold: 2200,
    rewardExp: 4000,
    rewardGearSlot: 'armor',
  },
];

const TIER_PREFIXES = [
  'RUSTY',
  'IRON',
  'FROST',
  'SHADOW',
  'CORAL',
  'EMBER',
  'BONE',
  'ECHO',
];

const WEAPON_BASES = [
  'DAGGER',
  'SHORTSWORD',
  'BROADSWORD',
  'GREATSWORD',
  'WAR AXE',
  'FLAIL',
  'SCYTHE',
  'RUNEBLADE',
];

const ARMOR_BASES = [
  'TUNIC',
  'LEATHER',
  'RINGMAIL',
  'CHAINMAIL',
  'SCALE ARMOR',
  'PLATE MAIL',
  'WARDPLATE',
  'ROYAL PLATE',
];

const CHARM_BASES = [
  'PEBBLE',
  'TALISMAN',
  'AMULET',
  'PENDANT',
  'SIGIL',
  'MEDALLION',
  'RELIC',
  'CROWN',
];

let uidCounter = 1;
export function nextItemUid(prefix = 'it'): string {
  uidCounter++;
  return `${prefix}_${uidCounter}_${Math.floor(Math.random() * 9999)}`;
}

export function createStarterWeapon(): Extract<InventoryItem, { kind: 'gear' }> {
  return {
    uid: 'starter_dagger',
    kind: 'gear',
    slot: 'weapon',
    name: 'RUSTY DAGGER',
    tier: 1,
    atkBonus: 3,
    defBonus: 0,
    hpBonus: 0,
    epBonus: 0,
    reqLevel: 1,
    reqStr: 5,
    value: 12,
  };
}

export function createStarterArmor(): Extract<InventoryItem, { kind: 'gear' }> {
  return {
    uid: 'starter_tunic',
    kind: 'gear',
    slot: 'armor',
    name: 'LINEN TUNIC',
    tier: 1,
    atkBonus: 0,
    defBonus: 1,
    hpBonus: 0,
    epBonus: 0,
    reqLevel: 1,
    reqStr: 5,
    value: 10,
  };
}

export interface TrinketTemplate {
  name: string;
  baseValue: number;
}

export const TRINKETS_BY_MAP: Readonly<Record<string, readonly TrinketTemplate[]>> = {
  dungeon: [
    { name: 'CRACKED SEAL', baseValue: 12 },
    { name: 'RUSTY COIN', baseValue: 9 },
    { name: 'BONE FRAGMENT', baseValue: 10 },
    { name: 'CHIPPED GOBLET', baseValue: 14 },
    { name: 'TARNISHED BUCKLE', baseValue: 11 },
  ],
  deeper_dungeon: [
    { name: 'CHIPPED FANG', baseValue: 11 },
    { name: 'BRONZE MEDALLION', baseValue: 14 },
    { name: 'SNAPPED SPEARHEAD', baseValue: 12 },
    { name: 'BENT LOCKPICK', baseValue: 10 },
    { name: 'IRON SHACKLE', baseValue: 13 },
  ],
  frozen_crypt: [
    { name: 'FROZEN SHARD', baseValue: 13 },
    { name: 'RIME BROOCH', baseValue: 15 },
    { name: 'FROSTED CHARM', baseValue: 14 },
    { name: 'PALE AMBER', baseValue: 16 },
    { name: 'GLACIAL PEBBLE', baseValue: 11 },
  ],
  tower_darkness: [
    { name: 'ASHEN QUILL', baseValue: 13 },
    { name: 'CHARRED CANDLESTICK', baseValue: 15 },
    { name: 'OBSIDIAN SLIVER', baseValue: 14 },
    { name: 'DULL PENTACLE', baseValue: 16 },
    { name: 'SCORCHED LOCKET', baseValue: 17 },
  ],
  sunken_catacombs: [
    { name: 'CORAL IDOL', baseValue: 15 },
    { name: 'BARNACLE COIN', baseValue: 12 },
    { name: 'PEARL BUTTON', baseValue: 16 },
    { name: 'DRIFTWOOD CARVING', baseValue: 13 },
    { name: 'SALTED COMPASS', baseValue: 17 },
  ],
  ember_caverns: [
    { name: 'SLAG NUGGET', baseValue: 14 },
    { name: 'CINDER SCALE', baseValue: 16 },
    { name: 'MOLTEN BEAD', baseValue: 15 },
    { name: 'SOOTY CHALICE', baseValue: 18 },
    { name: 'PUMICE FIGURINE', baseValue: 13 },
  ],
  bone_cathedral: [
    { name: 'IVORY DIE', baseValue: 15 },
    { name: 'SILVER CENSER', baseValue: 18 },
    { name: 'WAXEN SIGIL', baseValue: 14 },
    { name: 'HOLLOW CHIME', baseValue: 17 },
    { name: 'GILDED TOOTH', baseValue: 16 },
  ],
  throne_of_echoes: [
    { name: 'ECHO PRISM', baseValue: 18 },
    { name: 'HOLLOW CROWNLET', baseValue: 20 },
    { name: 'RESONANT RING', baseValue: 17 },
    { name: 'FADED SIGNET', baseValue: 16 },
    { name: 'ASTRAL SPLINTER', baseValue: 19 },
  ],
};

export function generateTrinket(
  mapCfg: MapConfig,
  rng: () => number = Math.random,
  forcedName?: string
): Extract<InventoryItem, { kind: 'trinket' }> {
  const pool = TRINKETS_BY_MAP[mapCfg.id] ?? TRINKETS_BY_MAP.dungeon!;
  const chosen =
    (forcedName ? pool.find((t) => t.name === forcedName) : undefined) ??
    pool[Math.floor(rng() * pool.length)] ??
    pool[0]!;
  const sellVal = Math.max(4, Math.round(chosen.baseValue * mapCfg.tierMultiplier));
  return {
    uid: nextItemUid('trk'),
    kind: 'trinket',
    name: chosen.name,
    tier: mapCfg.lootTier,
    value: sellVal,
  };
}

export function getItemSellValue(item: InventoryItem): number {
  if (item.kind === 'trinket') return Math.max(1, item.value);
  return Math.max(1, Math.round(item.value * GAME2_CONFIG.sellPriceRatio));
}

export function createPotionItem(potionId: PotionId): Extract<InventoryItem, { kind: 'potion' }> {
  const def = POTION_DEFS[potionId];
  return {
    uid: nextItemUid('pot'),
    kind: 'potion',
    potionId: def.id,
    name: def.name,
    power: def.power,
    restoresEp: def.restoresEp,
    value: def.price,
  };
}

export function generateGear(
  tier: number,
  slot: EquipSlot,
  rng: () => number = Math.random
): Extract<InventoryItem, { kind: 'gear' }> {
  const t = Math.max(1, Math.min(8, Math.round(tier)));
  const prefix = TIER_PREFIXES[t - 1]!;
  const roll = Math.floor(rng() * 3);
  const reqLevel = Math.max(1, (t - 1) * 4 + 1);
  const reqStr = slot === 'charm' ? 5 : Math.max(5, 4 + t * 2 + roll);

  if (slot === 'weapon') {
    const base = WEAPON_BASES[Math.min(WEAPON_BASES.length - 1, t - 1 + (roll === 2 ? 1 : 0))]!;
    const atkBonus = Math.round(3 + t * 3.5 + roll * 2);
    return {
      uid: nextItemUid('wpn'),
      kind: 'gear',
      slot: 'weapon',
      name: `${prefix} ${base}`,
      tier: t,
      atkBonus,
      defBonus: 0,
      hpBonus: 0,
      epBonus: 0,
      reqLevel,
      reqStr,
      value: 25 + t * 35 + roll * 15,
    };
  }

  if (slot === 'armor') {
    const base = ARMOR_BASES[Math.min(ARMOR_BASES.length - 1, t - 1 + (roll === 2 ? 1 : 0))]!;
    const defBonus = Math.round(2 + t * 2.2 + roll);
    const hpBonus = t >= 3 ? t * 4 : 0;
    return {
      uid: nextItemUid('arm'),
      kind: 'gear',
      slot: 'armor',
      name: `${prefix} ${base}`,
      tier: t,
      atkBonus: 0,
      defBonus,
      hpBonus,
      epBonus: 0,
      reqLevel,
      reqStr,
      value: 24 + t * 34 + roll * 14,
    };
  }

  const base = CHARM_BASES[Math.min(CHARM_BASES.length - 1, t - 1)]!;
  return {
    uid: nextItemUid('chm'),
    kind: 'gear',
    slot: 'charm',
    name: `${prefix} ${base}`,
    tier: t,
    atkBonus: t >= 4 ? Math.floor(t / 2) : 0,
    defBonus: Math.max(1, Math.floor(t / 2)),
    hpBonus: 6 + t * 5,
    epBonus: 4 + t * 3,
    reqLevel,
    reqStr: 5,
    value: 30 + t * 40 + roll * 12,
  };
}

export function scaleMonsterForMap(
  templateId: string,
  mapCfg: MapConfig,
  targetLevel = mapCfg.reqLevel
): MonsterDef {
  const tpl = MONSTER_TEMPLATES[templateId] ?? MONSTER_TEMPLATES.rat!;
  const mult = Math.max(mapCfg.tierMultiplier, tierMultiplier(targetLevel));
  const finalMult = tpl.isBoss ? Math.max(1, mult / Math.max(1, mapCfg.tierMultiplier)) : mult;
  return {
    ...tpl,
    hp: Math.max(6, Math.round(tpl.hp * finalMult)),
    atk: Math.max(2, Math.round(tpl.atk * (1 + (finalMult - 1) * 0.55))),
    def: Math.max(1, Math.round(tpl.def * (1 + (finalMult - 1) * 0.5))),
    exp: Math.max(8, Math.round(tpl.exp * finalMult)),
    goldMin: Math.max(2, Math.round(tpl.goldMin * finalMult)),
    goldMax: Math.max(4, Math.round(tpl.goldMax * finalMult)),
  };
}

// ============================================================================
// WALKABLE EMBERFALL TOWN MAP (28x13 FIXED GRID)
// ============================================================================

export type TownLocationId =
  | 'square'
  | 'blacksmith'
  | 'alchemist'
  | 'inn'
  | 'guild'
  | 'gate'
  | 'hero';

export const TOWN_MAP_WIDTH = 28;
export const TOWN_MAP_HEIGHT = 13;

/**
 * Fixed walkable layout for Emberfall Town:
 *   # = wall / building    ^ = North Town Gate    P = Portal Pad
 *   B = Blacksmith door    A = Alchemist door     G = Guild door     I = Inn door
 *   () = Central fountain  n = Townsfolk NPC      . = Cobblestone plaza
 */
export const TOWN_MAP_ROWS: readonly string[] = [
  '#############^^#############',
  '#..........................#',
  '#.#####..............#####.#',
  '#.#####..............#####.#',
  '#.##B##..............##A##.#',
  '#........n........n........#',
  '#............()............#',
  '#..........................#',
  '#.##G##......PP......##I##.#',
  '#.#####..............#####.#',
  '#.#####.....n..n.....#####.#',
  '#..........................#',
  '############################',
];

export const TOWN_SPAWN_POS = { x: 13, y: 8, facing: 0 as Facing };

export interface TownBuildingInfo {
  doorChar: 'B' | 'A' | 'G' | 'I' | '^';
  id: TownLocationId;
  sign: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  doorPos: { x: number; y: number };
  exitStandPos: { x: number; y: number; facing: Facing };
  hasChimney: boolean;
}

export const TOWN_BUILDINGS: readonly TownBuildingInfo[] = [
  {
    doorChar: 'B',
    id: 'blacksmith',
    sign: 'BLACKSMITH',
    x0: 2,
    y0: 2,
    x1: 6,
    y1: 4,
    doorPos: { x: 4, y: 4 },
    exitStandPos: { x: 4, y: 5, facing: 0 },
    hasChimney: true,
  },
  {
    doorChar: 'A',
    id: 'alchemist',
    sign: 'ALCHEMIST',
    x0: 21,
    y0: 2,
    x1: 25,
    y1: 4,
    doorPos: { x: 23, y: 4 },
    exitStandPos: { x: 23, y: 5, facing: 0 },
    hasChimney: false,
  },
  {
    doorChar: 'G',
    id: 'guild',
    sign: 'GUILD',
    x0: 2,
    y0: 8,
    x1: 6,
    y1: 10,
    doorPos: { x: 4, y: 8 },
    exitStandPos: { x: 4, y: 7, facing: 2 },
    hasChimney: false,
  },
  {
    doorChar: 'I',
    id: 'inn',
    sign: 'INN',
    x0: 21,
    y0: 8,
    x1: 25,
    y1: 10,
    doorPos: { x: 23, y: 8 },
    exitStandPos: { x: 23, y: 7, facing: 2 },
    hasChimney: true,
  },
  {
    doorChar: '^',
    id: 'gate',
    sign: 'TOWN GATE',
    x0: 13,
    y0: 0,
    x1: 14,
    y1: 0,
    doorPos: { x: 13, y: 0 },
    exitStandPos: { x: 13, y: 1, facing: 0 },
    hasChimney: false,
  },
];

export interface TownNpcInfo {
  x: number;
  y: number;
  name: string;
  line: string;
}

export const TOWN_NPCS: readonly TownNpcInfo[] = [
  {
    x: 9,
    y: 5,
    name: 'Guard Harlan',
    line: 'Guard: Keep your torch high past the Stone Gate!',
  },
  {
    x: 18,
    y: 5,
    name: 'Bard Lyra',
    line: 'Lyra: The Guild Board posts fresh bounties each realm.',
  },
  {
    x: 12,
    y: 10,
    name: 'Scholar Vera',
    line: 'Vera: The Portal Pad shimmers at the heart of the square.',
  },
  {
    x: 15,
    y: 10,
    name: 'Miner Orin',
    line: 'Orin: Hearth Inn lets you rest or rename your crest.',
  },
];

export const TOWN_MAP_LEGEND = 'B=Blacksmith A=Alchemist G=Guild I=Inn ^=Gate P=Portal';

export function getTownBuildingAt(x: number, y: number): TownBuildingInfo | null {
  for (const b of TOWN_BUILDINGS) {
    if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) {
      return b;
    }
  }
  return null;
}

export const TOWN_ART: Record<TownLocationId, string[]> = {
  square: [
    '        /\\        EMBERFALL       ',
    '       /  \\    /\\  GATEHOUSE      ',
    '  /\\  /____\\  /  \\    __          ',
    ' /  \\ | [] | /____\\  /  \\         ',
    '/____\\|____| | [] | /____\\        ',
    '| [][] |  |  |____| | [] |        ',
    '|______|__|__|____|_|____|________',
  ],
  blacksmith: [
    '        (  )   ANVIL & FORGE      ',
    '       ( )                        ',
    '     /======\\   BLACKSMITH        ',
    '    /________\\                    ',
    '    |  [||]  |   _______          ',
    '    |__|__|__|  /_______\\         ',
  ],
  alchemist: [
    '       /\\     ALCHEMIST           ',
    '      /  \\    APOTHECARY          ',
    '     /____\\                       ',
    '    |  ()  |    __    ___         ',
    '    | /  \\ |   /  \\  (   )        ',
    '    |______|   |__|   _|_         ',
  ],
  inn: [
    '     ______________________       ',
    '    /   THE HEARTH INN     \\      ',
    '   /________________________\\     ',
    '   |  [##]    [##]    [##]  |     ',
    '   |    ___   (  )   ___    |     ',
    '   |___|___|__|__|__|___|___|     ',
  ],
  guild: [
    '     ______________________       ',
    '    /  ADVENTURERS GUILD   \\      ',
    '   /________________________\\     ',
    '   |  +------------------+  |     ',
    '   |  | ! BOUNTY  ? REWD |  |     ',
    '   |__|__________________|__|     ',
  ],
  gate: [
    '        ___/========\\___          ',
    '       /   STONE GATE   \\         ',
    '      |   /\\        /\\   |        ',
    '      |  |  |  **  |  |  |        ',
    '     _|__|__|______|__|__|_       ',
  ],
  hero: [
    '         .----------.             ',
    '        /  CHARACTER \\            ',
    '       |    (o  o)    |           ',
    '        \\    \\__/    /            ',
  ],
};

export function createInitialInventory(): InventoryItem[] {
  return [createPotionItem('pot_small')];
}

export const STARTER_HERO_NAME = 'HERO';
export const DEFAULT_EXP_GOAL = GAME2_CONFIG.expToNextLevel(1);
