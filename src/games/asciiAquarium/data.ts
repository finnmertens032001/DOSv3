import { isCp437Char } from '../../engine/dosFont';
import type {
  DecorationDef,
  FoodTierDef,
  SpeciesDef,
  SpeciesId,
  SpriteFrame,
  WaterThemeDef,
} from './types';

/**
 * ============================================================================
 * ASCII AQUARIUM — DATA TABLES, SPRITES, PRICES, TUNING & CP437 SELF-CHECK
 * Every number, price, species sprite, decoration, and water theme lives here.
 * ============================================================================
 */

export const ASCII_AQUARIUM_TITLE = 'ASCII AQUARIUM';

export const TANK_BOUNDS = {
  cols: 80,
  rows: 25,
  topBarRow: 0,
  waterTopRow: 1, // surface waves on row 1
  swimMinRow: 2,
  swimMaxRow: 20,
  sandRowStart: 20, // gentle sand contour spans rows 20..22
  tankBottomRow: 22,
  hotkeyRow1: 23,
  hotkeyRow2: 24,
} as const;

export const AQUARIUM_CONFIG = {
  schemaVersion: 1 as const,
  storageKey: 'ascii_aquarium_save_v1',
  biosTicksPerSec: 18.2, // Authentic IBM PC BIOS timer (~18.2065 Hz)
  autosaveIntervalSec: 60,

  // Starting state
  defaultTankName: 'CORAL COVE',
  starterCoins: 100,
  starterCapacity: 4,
  starterFishNames: ['BUBBLES', 'PIPPIN'] as const,

  // Care & real-time hunger/cleanliness tuning (in real-time hours)
  overfeedThresholdHours: 12, // feeding < 12h after last feed counts as overfeeding
  hungryHours: 20, // pale & slow after ~20h
  veryHungryHours: 36, // sad two-note alert & strong coin incentive after ~36h
  sickHours: 48, // 2 days without food triggers sickness risk
  deathHours: 168, // ~7 days of neglect in NORMAL mode causes death

  // Water & Algae tuning
  dirtGainPerHourBase: 1.15,
  dirtGainPerFishHour: 0.25,
  overfeedDirtPenalty: 18,
  overfeedHealthPenalty: 7,
  snailAlgaeSlowFactor: 0.72,
  cleanMinDirtForReward: 15,
  cleanRewardMin: 3,
  cleanRewardMax: 10,

  // Feeding rewards (scaled ~10-40 coins/day depending on hunger + streak)
  feedBaseCoins: 6,
  feedPerFishCoins: 3,
  feedStreakBonusPerDay: 2,
  feedStreakBonusCap: 16,
  feedMaxSingleReward: 42,

  // Medicine & Recolor
  medicinePrice: 30,
  medicineHealAmount: 55,
  recolorPrice: 18,

  // Lamp auto schedule (real clock hours)
  lampOnHour: 7,
  lampOffHour: 21,

  // Events
  chestBonusCoinsMin: 12,
  chestBonusCoinsMax: 28,
} as const;

export const VGA_COLOR_NAMES: readonly string[] = [
  'BLACK',
  'BLUE',
  'GREEN',
  'CYAN',
  'RED',
  'MAGENTA',
  'BROWN/AMBER',
  'LIGHT GRAY',
  'DARK GRAY',
  'BRIGHT BLUE',
  'BRIGHT GREEN',
  'BRIGHT CYAN',
  'BRIGHT RED',
  'BRIGHT MAGENTA',
  'YELLOW',
  'WHITE',
];

export const WATER_THEMES: readonly WaterThemeDef[] = [
  {
    id: 'reef',
    name: 'Reef Blue',
    price: 0,
    waterBg: 1,
    surfaceFg: 11,
    shaftFg: 9,
    sandFg: 14,
    sandShadeFg: 6,
    bubbleFg: 15,
    barBg: 7,
    barFg: 0,
    uiBg: 1,
    uiFg: 15,
    uiHighlightBg: 3,
    uiHighlightFg: 15,
    description: 'Classic bright ocean reef in crisp DOS blue.',
  },
  {
    id: 'deepsea',
    name: 'Deep Sea',
    price: 75,
    waterBg: 0,
    surfaceFg: 9,
    shaftFg: 1,
    sandFg: 8,
    sandShadeFg: 1,
    bubbleFg: 11,
    barBg: 1,
    barFg: 15,
    uiBg: 0,
    uiFg: 11,
    uiHighlightBg: 1,
    uiHighlightFg: 15,
    glowingFish: true,
    description: 'Midnight abyss where fish glow in neon phosphor.',
  },
  {
    id: 'pond',
    name: 'Green Pond',
    price: 60,
    waterBg: 2,
    surfaceFg: 10,
    shaftFg: 14,
    sandFg: 6,
    sandShadeFg: 0,
    bubbleFg: 15,
    barBg: 7,
    barFg: 0,
    uiBg: 2,
    uiFg: 15,
    uiHighlightBg: 6,
    uiHighlightFg: 14,
    description: 'Warm freshwater lily pond with earthy moss tones.',
  },
  {
    id: 'tropical',
    name: 'Tropical Cyan',
    price: 90,
    waterBg: 3,
    surfaceFg: 15,
    shaftFg: 11,
    sandFg: 14,
    sandShadeFg: 6,
    bubbleFg: 15,
    barBg: 15,
    barFg: 1,
    uiBg: 3,
    uiFg: 15,
    uiHighlightBg: 1,
    uiHighlightFg: 14,
    description: 'Sunlit Caribbean shallows in vivid turquoise.',
  },
  {
    id: 'amber',
    name: 'Amber Monochrome',
    price: 85,
    waterBg: 0,
    surfaceFg: 14,
    shaftFg: 6,
    sandFg: 6,
    sandShadeFg: 8,
    bubbleFg: 14,
    barBg: 6,
    barFg: 0,
    uiBg: 0,
    uiFg: 14,
    uiHighlightBg: 6,
    uiHighlightFg: 14,
    monoPalette: 'amber',
    description: '1983 P3 Amber terminal display aesthetic.',
  },
  {
    id: 'phosphor',
    name: 'Green Phosphor',
    price: 85,
    waterBg: 0,
    surfaceFg: 10,
    shaftFg: 2,
    sandFg: 2,
    sandShadeFg: 8,
    bubbleFg: 10,
    barBg: 2,
    barFg: 0,
    uiBg: 0,
    uiFg: 10,
    uiHighlightBg: 2,
    uiHighlightFg: 15,
    monoPalette: 'phosphor',
    description: 'Classic P1 Green phosphor IBM monochrome screen.',
  },
];

export const FOOD_TIERS: readonly FoodTierDef[] = [
  {
    id: 'flakes',
    name: 'Basic Flakes',
    price: 0,
    glyph: '∙',
    color: 6,
    growthMult: 1.0,
    healthHeal: 4,
    description: 'Standard golden flakes. Keeps fish fed and happy.',
  },
  {
    id: 'pellets',
    name: 'Spirulina Pellets',
    price: 45,
    glyph: '·',
    color: 10,
    growthMult: 1.35,
    healthHeal: 8,
    description: 'Nutrient-rich algae pellets (+35% fry growth, +8 HP).',
  },
  {
    id: 'shrimp',
    name: 'Brine Shrimp Feast',
    price: 95,
    glyph: '*',
    color: 12,
    growthMult: 1.75,
    healthHeal: 12,
    description: 'Protein treat (+75% growth, +12 HP per meal).',
  },
  {
    id: 'royal',
    name: 'Golden Royal Flakes',
    price: 160,
    glyph: '♦',
    color: 14,
    growthMult: 2.25,
    healthHeal: 18,
    description: 'Finest breeder formula (+125% growth, +18 HP).',
  },
];

export const TANK_UPGRADES: readonly { capacity: number; name: string; price: number; description: string }[] = [
  { capacity: 6, name: '20-Gallon Brass Frame', price: 80, description: 'Expands tank room from 4 to 6 fish.' },
  { capacity: 8, name: '40-Gallon Breeder Tank', price: 150, description: 'Expands tank room to 8 fish.' },
  { capacity: 12, name: '75-Gallon Reef Glass', price: 260, description: 'Expands tank room to 12 fish.' },
  { capacity: 16, name: '125-Gallon Grand Hall', price: 420, description: 'Maximum 16-fish sanctuary tank.' },
];

export const MEDICINE_DEF = {
  name: 'Ich & Fin Cure Tonic',
  price: AQUARIUM_CONFIG.medicinePrice,
  description: 'Cures all sick fish in the tank and restores +55 HP.',
} as const;

export const SPECIES_DEFS: Record<SpeciesId, SpeciesDef> = {
  guppy: {
    id: 'guppy',
    name: 'Guppy',
    price: 25,
    sellValue: 12,
    minCapacity: 1,
    width: 5,
    height: 2,
    moveEveryTicks: 3,
    behavior: 'school',
    defaultColor: 14,
    finColor: 12,
    accentColor: 11,
    eyeColor: 15,
    adultDays: 2.0,
    purchasable: true,
    description: 'Lively schooling pet with bright ribbon tail.',
    framesRight: [
      { rows: ['  _  ', '>=(\'>'], mask: ['  F  ', 'FFBEB'] },
      { rows: ['  _  ', '}=(\'>'], mask: ['  F  ', 'FFBEB'] },
    ],
    framesLeft: [
      { rows: ['  _  ', '<\')=<'], mask: ['  F  ', 'BEBFF'] },
      { rows: ['  _  ', '<\')={'], mask: ['  F  ', 'BEBFF'] },
    ],
    fryRight: [{ rows: ['><\'>'], mask: ['FBEB'] }],
    fryLeft: [{ rows: ['<\'><'], mask: ['BEBF'] }],
  },
  tetra: {
    id: 'tetra',
    name: 'Neon Tetra',
    price: 38,
    sellValue: 18,
    minCapacity: 1,
    width: 5,
    height: 1,
    moveEveryTicks: 2,
    behavior: 'school',
    defaultColor: 11,
    finColor: 12,
    accentColor: 9,
    eyeColor: 15,
    adultDays: 2.0,
    purchasable: true,
    description: 'Swift jewel fish with electric cyan stripe.',
    framesRight: [
      { rows: ['>=-o>'], mask: ['FAAEB'] },
      { rows: ['}=-o>'], mask: ['FAAEB'] },
    ],
    framesLeft: [
      { rows: ['<o-=<'], mask: ['BEAAF'] },
      { rows: ['<o-={'], mask: ['BEAAF'] },
    ],
    fryRight: [{ rows: ['>->'], mask: ['FAF'] }],
    fryLeft: [{ rows: ['<-<'], mask: ['FAF'] }],
  },
  goldfish: {
    id: 'goldfish',
    name: 'Goldfish',
    price: 55,
    sellValue: 28,
    minCapacity: 1,
    width: 8,
    height: 3,
    moveEveryTicks: 4,
    behavior: 'wander',
    defaultColor: 14,
    finColor: 6,
    accentColor: 12,
    eyeColor: 15,
    adultDays: 3.0,
    purchasable: true,
    description: 'Plump golden classic with flowing veil tail.',
    framesRight: [
      { rows: ['  .--.  ', '\\/  o ) ', '/\\___/  '], mask: ['  FFFF  ', 'FFBBBEB ', 'FFBBBB  '] },
      { rows: ['  .--.  ', '\\\\  o ) ', '//___/  '], mask: ['  FFFF  ', 'FFBBBEB ', 'FFBBBB  '] },
    ],
    framesLeft: [
      { rows: ['  .--.  ', ' ( o  \\/', '  \\___/\\'], mask: ['  FFFF  ', ' BEBBBFF', '  BBBBFF'] },
      { rows: ['  .--.  ', ' ( o  //', '  \\___\\\\'], mask: ['  FFFF  ', ' BEBBBFF', '  BBBBFF'] },
    ],
    fryRight: [{ rows: ['>(o>'], mask: ['FBEB'] }],
    fryLeft: [{ rows: ['<o)<'], mask: ['BEBF'] }],
  },
  clownfish: {
    id: 'clownfish',
    name: 'Clownfish',
    price: 75,
    sellValue: 38,
    minCapacity: 1,
    width: 8,
    height: 3,
    moveEveryTicks: 3,
    behavior: 'wander',
    defaultColor: 12,
    finColor: 14,
    accentColor: 15,
    eyeColor: 15,
    adultDays: 3.0,
    purchasable: true,
    description: 'Coral reef favorite with bold white bands.',
    framesRight: [
      { rows: ['  .--.  ', '\\/=|=o) ', '/\\=|=/  '], mask: ['  AAAA  ', 'FFBABEB ', 'FFBABB  '] },
      { rows: ['  .--.  ', '\\\\=|=o) ', '//=|=/  '], mask: ['  AAAA  ', 'FFBABEB ', 'FFBABB  '] },
    ],
    framesLeft: [
      { rows: ['  .--.  ', ' (o=|=\\/', '  \\=|=/\\'], mask: ['  AAAA  ', ' BEBABFF', '  BBABFF'] },
      { rows: ['  .--.  ', ' (o=|=//', '  \\=|=\\\\'], mask: ['  AAAA  ', ' BEBABFF', '  BBABFF'] },
    ],
    fryRight: [{ rows: ['>=|\'>'], mask: ['FBFEB'] }],
    fryLeft: [{ rows: ['<\'|=<'], mask: ['BEFBF'] }],
  },
  angelfish: {
    id: 'angelfish',
    name: 'Angelfish',
    price: 115,
    sellValue: 58,
    minCapacity: 1,
    width: 7,
    height: 3,
    moveEveryTicks: 4,
    behavior: 'wander',
    defaultColor: 15,
    finColor: 14,
    accentColor: 8,
    eyeColor: 11,
    adultDays: 4.0,
    purchasable: true,
    description: 'Regal 3-row swimmer with sweeping dorsal plumes.',
    framesRight: [
      { rows: ['  /|\\  ', '>=__(\'>', '  \\|/  '], mask: ['  FAF  ', 'FFABBEB', '  FAF  '] },
      { rows: ['  /|\\  ', '}=-_(\'>', '  \\|/  '], mask: ['  FAF  ', 'FFABBEB', '  FAF  '] },
    ],
    framesLeft: [
      { rows: ['  /|\\  ', '<\')__=<', '  \\|/  '], mask: ['  FAF  ', 'BEBBAFF', '  FAF  '] },
      { rows: ['  /|\\  ', '<\')_-={', '  \\|/  '], mask: ['  FAF  ', 'BEBBAFF', '  FAF  '] },
    ],
    fryRight: [{ rows: [' /\\ ', '>=o>'], mask: [' FF ', 'FBEB'] }],
    fryLeft: [{ rows: [' /\\ ', '<o=<'], mask: [' FF ', 'BEBF'] }],
  },
  pufferfish: {
    id: 'pufferfish',
    name: 'Pufferfish',
    price: 135,
    sellValue: 68,
    minCapacity: 1,
    width: 7,
    height: 2,
    moveEveryTicks: 4,
    behavior: 'wander',
    defaultColor: 14,
    finColor: 6,
    accentColor: 15,
    eyeColor: 15,
    adultDays: 3.5,
    purchasable: true,
    description: 'Inflates into a spiky orb when glass is tapped!',
    framesRight: [
      { rows: [' .---. ', '>=:.:o)'], mask: [' BBBBB ', 'FBSSBEB'] },
      { rows: [' .---. ', '}=:.:o)'], mask: [' BBBBB ', 'FBSSBEB'] },
    ],
    framesLeft: [
      { rows: [' .---. ', '(o:.:=<'], mask: [' BBBBB ', 'BEBSSBF'] },
      { rows: [' .---. ', '(o:.:={'], mask: [' BBBBB ', 'BEBSSBF'] },
    ],
    puffedRight: [
      {
        rows: [' \\*___*/ ', '*(:.:.o)*', ' /*---*\\ '],
        mask: [' ABBBBBA ', 'ABBSSBEBA', ' ABBBBBA '],
      },
    ],
    puffedLeft: [
      {
        rows: [' \\*___*/ ', '*(o.:.:)*', ' /*---*\\ '],
        mask: [' ABBBBBA ', 'ABEBSSBBA', ' ABBBBBA '],
      },
    ],
    fryRight: [{ rows: ['>:o>'], mask: ['FBEB'] }],
    fryLeft: [{ rows: ['<o:<'], mask: ['BEBF'] }],
  },
  jellyfish: {
    id: 'jellyfish',
    name: 'Jellyfish',
    price: 145,
    sellValue: 72,
    minCapacity: 1,
    width: 7,
    height: 3,
    moveEveryTicks: 6,
    behavior: 'drift',
    defaultColor: 13,
    finColor: 5,
    accentColor: 15,
    eyeColor: 11,
    adultDays: 3.0,
    purchasable: true,
    description: 'Luminous drifter that pulses with rhythmic grace.',
    framesRight: [
      { rows: [' .---. ', '/ .:. \\', '(|)|(|)'], mask: [' BBBBB ', 'B BGB B', 'FAFAFAF'] },
      { rows: ['  .-.  ', ' (.:.) ', ' )|(|( '], mask: ['  BBB  ', ' BGGGB ', ' FAFAF '] },
      { rows: [' .---. ', '( .:. )', ' / | \\ '], mask: [' BBBBB ', 'B BGB B', ' F A F '] },
    ],
    framesLeft: [
      { rows: [' .---. ', '/ .:. \\', '(|)|(|)'], mask: [' BBBBB ', 'B BGB B', 'FAFAFAF'] },
      { rows: ['  .-.  ', ' (.:.) ', ' )|(|( '], mask: ['  BBB  ', ' BGGGB ', ' FAFAF '] },
      { rows: [' .---. ', '( .:. )', ' / | \\ '], mask: [' BBBBB ', 'B BGB B', ' F A F '] },
    ],
    fryRight: [{ rows: [' .-. ', ' )|( '], mask: [' BBB ', ' FAF '] }],
    fryLeft: [{ rows: [' .-. ', ' )|( '], mask: [' BBB ', ' FAF '] }],
  },
  seahorse: {
    id: 'seahorse',
    name: 'Seahorse',
    price: 125,
    sellValue: 62,
    minCapacity: 1,
    width: 5,
    height: 3,
    moveEveryTicks: 5,
    behavior: 'vertical',
    defaultColor: 14,
    finColor: 6,
    accentColor: 12,
    eyeColor: 15,
    adultDays: 3.0,
    purchasable: true,
    description: 'Upright dancer bobbing gently among tall kelp.',
    framesRight: [
      { rows: [' ,_o>', ' / ) ', '(__/ '], mask: [' FBEB', ' F B ', 'BBBF '] },
      { rows: [' ,_o>', ' | ) ', '(__\' '], mask: [' FBEB', ' F B ', 'BBBF '] },
    ],
    framesLeft: [
      { rows: ['<o_, ', ' ( \\ ', ' \\__)'], mask: ['BEBF ', ' B F ', ' FBBB'] },
      { rows: ['<o_, ', ' ( | ', ' \'__)'], mask: ['BEBF ', ' B F ', ' FBBB'] },
    ],
    fryRight: [{ rows: [' o>', ' ) '], mask: [' EB', ' B '] }],
    fryLeft: [{ rows: ['<o ', ' ( '], mask: ['BE ', ' B '] }],
  },
  eel: {
    id: 'eel',
    name: 'Moray Eel',
    price: 185,
    sellValue: 92,
    minCapacity: 1,
    width: 12,
    height: 2,
    moveEveryTicks: 3,
    behavior: 'wander',
    defaultColor: 10,
    finColor: 2,
    accentColor: 14,
    eyeColor: 12,
    adultDays: 4.5,
    purchasable: true,
    description: 'Long emerald serpent rippling gracefully through water.',
    framesRight: [
      { rows: ['  .--.  .-o>', '~\'    `\'    '], mask: ['  BBBB  BBEB', 'FA    AB    '] },
      { rows: [' .--.  .--o>', '\'    `\'     '], mask: [' BBBB  BBBEB', 'A    AA     '] },
      { rows: ['~--.  .--.o>', '    `\'      '], mask: ['FBBB  BBBBEB', '    AA      '] },
    ],
    framesLeft: [
      { rows: ['<o-.  .--.  ', '    \'`    \'~'], mask: ['BEBB  BBBB  ', '    BA    AF'] },
      { rows: ['<o--.  .--. ', '     \'`    \''], mask: ['BEBBB  BBBB ', '     AA    A'] },
      { rows: ['<o.--.  .--~', '      \'`    '], mask: ['BEBBBB  BBBF', '      AA    '] },
    ],
    fryRight: [{ rows: ['~.-.o>'], mask: ['FBBBEB'] }],
    fryLeft: [{ rows: ['<o.-.~'], mask: ['BEBBBF'] }],
  },
  crab: {
    id: 'crab',
    name: 'Hermit Crab',
    price: 85,
    sellValue: 42,
    minCapacity: 1,
    width: 6,
    height: 2,
    moveEveryTicks: 5,
    behavior: 'bottom',
    defaultColor: 12,
    finColor: 6,
    accentColor: 14,
    eyeColor: 15,
    adultDays: 2.5,
    purchasable: true,
    description: 'Feisty sand scavenger with snapping claws.',
    framesRight: [
      { rows: ['V oo V', '/(::)\\'], mask: ['A EE A', 'FBABBF'] },
      { rows: ['v oo v', '|(::)|'], mask: ['A EE A', 'FBABBF'] },
    ],
    framesLeft: [
      { rows: ['V oo V', '/(::)\\'], mask: ['A EE A', 'FBABBF'] },
      { rows: ['v oo v', '|(::)|'], mask: ['A EE A', 'FBABBF'] },
    ],
    fryRight: [{ rows: ['v..v', '/__\\'], mask: ['AEEA', 'FBBF'] }],
    fryLeft: [{ rows: ['v..v', '/__\\'], mask: ['AEEA', 'FBBF'] }],
  },
  snail: {
    id: 'snail',
    name: 'Mystery Snail',
    price: 65,
    sellValue: 32,
    minCapacity: 1,
    width: 6,
    height: 2,
    moveEveryTicks: 8,
    behavior: 'crawler',
    defaultColor: 14,
    finColor: 6,
    accentColor: 7,
    eyeColor: 15,
    adultDays: 2.0,
    purchasable: true,
    description: 'Crawls sand & glass walls; helps slow algae buildup.',
    framesRight: [
      { rows: [' .-. \'', '(@)_/ '], mask: [' FFF E', 'BABBB '] },
      { rows: [' .-. ,', '(@)_/ '], mask: [' FFF E', 'BABBB '] },
    ],
    framesLeft: [
      { rows: ['\' .-. ', ' \\_(@)'], mask: ['E FFF ', ' BBBAB'] },
      { rows: [', .-. ', ' \\_(@)'], mask: ['E FFF ', ' BBBAB'] },
    ],
    fryRight: [{ rows: ['\'_.', '(@)'], mask: ['EFF', 'BAB'] }],
    fryLeft: [{ rows: ['._\'', '(@)'], mask: ['FFE', 'BAB'] }],
  },
  shark: {
    id: 'shark',
    name: 'Reef Shark',
    price: 0,
    sellValue: 0,
    minCapacity: 99,
    width: 14,
    height: 3,
    moveEveryTicks: 2,
    behavior: 'predator',
    defaultColor: 7,
    finColor: 8,
    accentColor: 15,
    eyeColor: 12,
    adultDays: 1,
    purchasable: false,
    description: 'Rare majestic deep-water visitor passing through.',
    framesRight: [
      {
        rows: ['      /|      ', '\\  .-\':::::o\\ ', '/\'\'`---..___/ '],
        mask: ['      FF      ', 'F  BBBAAAAAEB ', 'FBBAAAAAAAAAB '],
      },
      {
        rows: ['      /|      ', '}  .-\':::::o\\ ', '}\'\'`---..___/ '],
        mask: ['      FF      ', 'F  BBBAAAAAEB ', 'FBBAAAAAAAAAB '],
      },
    ],
    framesLeft: [
      {
        rows: ['      |\\      ', ' /o:::::\'-.  /', ' \\___..---\'\'\'\\'],
        mask: ['      FF      ', ' BEAAAAABBB  F', ' BAAAAAAAAABBF'],
      },
      {
        rows: ['      |\\      ', ' /o:::::\'-.  {', ' \\___..---\'\'\'{'],
        mask: ['      FF      ', ' BEAAAAABBB  F', ' BAAAAAAAAABBF'],
      },
    ],
  },
};

export const BUYABLE_SPECIES_IDS: readonly SpeciesId[] = [
  'guppy',
  'tetra',
  'goldfish',
  'clownfish',
  'angelfish',
  'pufferfish',
  'jellyfish',
  'seahorse',
  'eel',
  'crab',
  'snail',
];

export const DECORATION_DEFS: Record<string, DecorationDef> = {
  kelp: {
    id: 'kelp',
    name: 'Kelp Forest',
    category: 'plants',
    price: 25,
    width: 3,
    height: 7,
    animTicks: 8,
    isHidingSpot: true,
    colorMap: { G: 10, D: 2 },
    description: 'Tall swaying kelp stalks. Fish hide here when startled.',
    frames: [
      {
        rows: [' ( ', '  )', ' ( ', '  )', ' ( ', '  )', ' ( '],
        mask: [' G ', '  D', ' G ', '  D', ' G ', '  D', ' D '],
      },
      {
        rows: ['  )', ' ( ', '  )', ' ( ', '  )', ' ( ', '  )'],
        mask: ['  G', ' D ', '  G', ' D ', '  G', ' D ', '  D'],
      },
      {
        rows: [' | ', ' ( ', '  )', ' | ', ' ( ', '  )', ' | '],
        mask: [' G ', ' G ', '  D', ' G ', ' D ', '  D', ' D '],
      },
    ],
  },
  swordplant: {
    id: 'swordplant',
    name: 'Amazon Sword',
    category: 'plants',
    price: 35,
    width: 5,
    height: 4,
    animTicks: 10,
    isHidingSpot: true,
    colorMap: { G: 10, D: 2 },
    description: 'Broad green leaves for shy swimmers to shelter behind.',
    frames: [
      {
        rows: [' \\|/ ', '\\ | /', ' \\|/ ', ' _|_ '],
        mask: [' GGG ', 'G G G', ' GDG ', ' DDD '],
      },
      {
        rows: [' /|/ ', '/ | /', ' \\|/ ', ' _|_ '],
        mask: [' GGG ', 'G G G', ' GDG ', ' DDD '],
      },
    ],
  },
  coral: {
    id: 'coral',
    name: 'Staghorn Coral',
    category: 'decorations',
    price: 45,
    width: 7,
    height: 3,
    animTicks: 14,
    isHidingSpot: true,
    colorMap: { P: 13, R: 12, Y: 14 },
    description: 'Vibrant branching reef coral in magenta and coral red.',
    frames: [
      {
        rows: ['*  o  *', '\\  | / ', ' \\_|/_ '],
        mask: ['Y  P  Y', 'P  R P ', ' PRPRP '],
      },
      {
        rows: ['o  *  o', '\\  | / ', ' \\_|/_ '],
        mask: ['P  Y  P', 'P  R P ', ' PRPRP '],
      },
    ],
  },
  rocks: {
    id: 'rocks',
    name: 'Slate Rock Pile',
    category: 'decorations',
    price: 20,
    width: 9,
    height: 3,
    animTicks: 0,
    isHidingSpot: true,
    colorMap: { L: 7, D: 8 },
    description: 'Layered slate boulders providing cave shelter.',
    frames: [
      {
        rows: ['  ▄▓▒▄   ', '▄▓▓▒░▓▓▄ ', '▓▒▒░░▓▓▒░'],
        mask: ['  DLLL   ', 'DDDLDLLD ', 'DLLLLDDLD'],
      },
    ],
  },
  castle: {
    id: 'castle',
    name: 'Stone Castle',
    category: 'decorations',
    price: 120,
    width: 15,
    height: 6,
    animTicks: 8,
    isHidingSpot: true,
    colorMap: { S: 7, D: 8, F: 12, W: 6 },
    description: 'Miniature medieval fortress with waving royal banner.',
    frames: [
      {
        rows: [
          '      T~~      ',
          '     /   \\     ',
          '[]_[_______]_[]',
          '|  -   _   -  |',
          '| [] /|||\\ [] |',
          '|____|||||____|',
        ],
        mask: [
          '      SFF      ',
          '     W   W     ',
          'SSSSSSSSSSSSSSS',
          'S  D   D   D  S',
          'S SS WWWWW SS S',
          'SSSSSWWWWWSSSSS',
        ],
      },
      {
        rows: [
          '      T-~      ',
          '     /   \\     ',
          '[]_[_______]_[]',
          '|  -   _   -  |',
          '| [] /|||\\ [] |',
          '|____|||||____|',
        ],
        mask: [
          '      SFF      ',
          '     W   W     ',
          'SSSSSSSSSSSSSSS',
          'S  D   D   D  S',
          'S SS WWWWW SS S',
          'SSSSSWWWWWSSSSS',
        ],
      },
    ],
  },
  shipwreck: {
    id: 'shipwreck',
    name: 'Sunken Galleon',
    category: 'decorations',
    price: 165,
    width: 15,
    height: 5,
    animTicks: 9,
    isHidingSpot: true,
    colorMap: { W: 6, D: 8, F: 15, S: 7, R: 12 },
    description: 'Tilted pirate hull with tattered crow-nest flag.',
    frames: [
      {
        rows: [
          '     |~~  |    ',
          '    /|   /|    ',
          '   (_(  (_(  / ',
          '\\__|_____|__/  ',
          ' \\__o___o__/   ',
        ],
        mask: [
          '     SRR  S    ',
          '    SS   SS    ',
          '   FFF  FFF  W ',
          'WSSSWWWWWWWWS  ',
          ' WWWDWWWDWWW   ',
        ],
      },
      {
        rows: [
          '     |-~  |    ',
          '    /|   /|    ',
          '   (_(  (_(  / ',
          '\\__|_____|__/  ',
          ' \\__o___o__/   ',
        ],
        mask: [
          '     SRR  S    ',
          '    SS   SS    ',
          '   FFF  FFF  W ',
          'WSSSWWWWWWWWS  ',
          ' WWWDWWWDWWW   ',
        ],
      },
    ],
  },
  chest: {
    id: 'chest',
    name: 'Treasure Chest',
    category: 'decorations',
    price: 140,
    width: 7,
    height: 3,
    animTicks: 32,
    emitsBubbles: true,
    colorMap: { W: 6, G: 14, B: 11, D: 8 },
    description: 'Periodically opens to release bubbles and bonus coins!',
    frames: [
      {
        rows: [' .---. ', '|=[#]=|', '|_____|'],
        mask: [' GGGGG ', 'WGWGWGW', 'WWWWWWW'],
      },
      {
        rows: ['\\.*.*./', '|=[$]=|', '|_____|'],
        mask: ['GBGBGBG', 'WGWGWGW', 'WWWWWWW'],
      },
    ],
  },
  anchor: {
    id: 'anchor',
    name: 'Rusty Anchor',
    category: 'decorations',
    price: 55,
    width: 5,
    height: 4,
    animTicks: 0,
    colorMap: { M: 7, R: 6 },
    description: 'Salt-weathered iron anchor resting in the sand.',
    frames: [
      {
        rows: ['  o  ', '--|--', '\\ | /', '`\\_/\''],
        mask: ['  M  ', 'RMMMR', 'M M M', 'RMMMR'],
      },
    ],
  },
  skull: {
    id: 'skull',
    name: 'Sunken Skull',
    category: 'decorations',
    price: 50,
    width: 7,
    height: 3,
    animTicks: 0,
    colorMap: { W: 15, S: 7, D: 8 },
    description: 'Bleached reef relic with cavernous eye sockets.',
    frames: [
      {
        rows: [' .---. ', '/ o o \\', '\\_|||_/'],
        mask: [' WWWWW ', 'W D D W', 'SSSSSSS'],
      },
    ],
  },
  bubbler: {
    id: 'bubbler',
    name: 'Air Stone Bubbler',
    category: 'decorations',
    price: 65,
    width: 5,
    height: 2,
    animTicks: 6,
    emitsBubbles: true,
    colorMap: { S: 7, B: 11, D: 8 },
    description: 'Steadily pumps sparkling oxygen bubbles to the surface.',
    frames: [
      { rows: [' °∙° ', '/▓▓▓\\'], mask: [' BBB ', 'SDDDS'] },
      { rows: [' ∙°∙ ', '/▓▓▓\\'], mask: [' BBB ', 'SDDDS'] },
    ],
  },
  crtmonitor: {
    id: 'crtmonitor',
    name: 'Sunken CRT PC',
    category: 'decorations',
    price: 95,
    width: 7,
    height: 4,
    animTicks: 10,
    emitsBubbles: true,
    colorMap: { C: 7, G: 10, D: 8 },
    description: 'Waterproof 1989 CRT still blinking C:\\> under the sea.',
    frames: [
      {
        rows: ['┌─────┐', '│C:\\>_│', '└┬───┬┘', ' ▀▀▀▀▀ '],
        mask: ['CCCCCCC', 'CGGGGGC', 'CCCCCCC', ' DDDDD '],
      },
      {
        rows: ['┌─────┐', '│C:\\> │', '└┬───┬┘', ' ▀▀▀▀▀ '],
        mask: ['CCCCCCC', 'CGGGGGC', 'CCCCCCC', ' DDDDD '],
      },
    ],
  },
};

export const TOMBSTONE_SPRITE: SpriteFrame = {
  rows: ['┌─┐', '│+│', '┴─┴'],
  mask: ['SSS', 'SAS', 'DDD'],
};

// ============================================================================
// CP437 STARTUP SELF-CHECK
// Warns in the console if any sprite character or UI string uses non-CP437.
// ============================================================================

export function findInvalidCp437Chars(text: string): string[] {
  const bad: string[] = [];
  for (const ch of text) {
    if (!isCp437Char(ch) && !bad.includes(ch)) {
      bad.push(ch);
    }
  }
  return bad;
}

let selfCheckCompleted = false;

export function runCp437SelfCheck(force = false): string[] {
  if (selfCheckCompleted && !force) return [];
  selfCheckCompleted = true;

  const warnings: string[] = [];
  const checkText = (label: string, text: string): void => {
    const bad = findInvalidCp437Chars(text);
    if (bad.length > 0) {
      const msg = `[ASCII AQUARIUM CP437 CHECK] ${label} contains non-CP437 chars: ${bad.join(' ')}`;
      warnings.push(msg);
      console.warn(msg);
    }
  };

  checkText('Title', ASCII_AQUARIUM_TITLE);

  const checkFrames = (label: string, frames?: readonly SpriteFrame[]): void => {
    if (!frames) return;
    frames.forEach((f, idx) => {
      f.rows.forEach((row, r) => checkText(`${label}[${idx}].row[${r}]`, row));
    });
  };

  for (const sp of Object.values(SPECIES_DEFS)) {
    checkText(`Species(${sp.id}).name`, sp.name);
    checkText(`Species(${sp.id}).desc`, sp.description);
    checkFrames(`Species(${sp.id}).right`, sp.framesRight);
    checkFrames(`Species(${sp.id}).left`, sp.framesLeft);
    checkFrames(`Species(${sp.id}).fryR`, sp.fryRight);
    checkFrames(`Species(${sp.id}).fryL`, sp.fryLeft);
    checkFrames(`Species(${sp.id}).puffR`, sp.puffedRight);
    checkFrames(`Species(${sp.id}).puffL`, sp.puffedLeft);
  }

  for (const dec of Object.values(DECORATION_DEFS)) {
    checkText(`Deco(${dec.id}).name`, dec.name);
    checkText(`Deco(${dec.id}).desc`, dec.description);
    checkFrames(`Deco(${dec.id})`, dec.frames);
  }

  for (const th of WATER_THEMES) {
    checkText(`Theme(${th.id}).name`, th.name);
    checkText(`Theme(${th.id}).desc`, th.description);
  }

  for (const fd of FOOD_TIERS) {
    checkText(`Food(${fd.id}).name`, fd.name);
    checkText(`Food(${fd.id}).glyph`, fd.glyph);
    checkText(`Food(${fd.id}).desc`, fd.description);
  }

  checkFrames('Tombstone', [TOMBSTONE_SPRITE]);

  return warnings;
}
