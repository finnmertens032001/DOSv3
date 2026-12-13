/**
 * ============================================================================
 * CRYPT OF ECHOES III — EDITABLE ASCII STAMP TABLES & STRUCTURE STYLES
 * True MS-DOS CP437 multi-cell stamps painted at 1x1 character scale on BLACK
 * background. Features 4-8 variants for common props/trees/structures and
 * 11 editable regional style color palettes.
 * ============================================================================
 */

import type { BiomeId } from './config';
import type { SettlementKind, StampKind, StructureStyleId } from './types';

export interface StyleColorPalette {
  canopyLit: number;
  canopyDark: number;
  trunk: number;
  stone: number;
  stoneDark: number;
  wood: number;
  woodDark: number;
  water: number;
  waterDeep: number;
  fire: number;
  fireBright: number;
  accent: number;
  label: number;
  moss: number;
}

export const STRUCTURE_STYLE_PALETTES: Record<StructureStyleId, StyleColorPalette> = {
  village: {
    canopyLit: 10,
    canopyDark: 2,
    trunk: 6,
    stone: 7,
    stoneDark: 8,
    wood: 6,
    woodDark: 8,
    water: 11,
    waterDeep: 9,
    fire: 12,
    fireBright: 14,
    accent: 14,
    label: 15,
    moss: 2,
  },
  city: {
    canopyLit: 10,
    canopyDark: 2,
    trunk: 6,
    stone: 15,
    stoneDark: 7,
    wood: 6,
    woodDark: 8,
    water: 11,
    waterDeep: 9,
    fire: 12,
    fireBright: 14,
    accent: 14,
    label: 15,
    moss: 2,
  },
  castle: {
    canopyLit: 10,
    canopyDark: 2,
    trunk: 6,
    stone: 7,
    stoneDark: 8,
    wood: 6,
    woodDark: 8,
    water: 11,
    waterDeep: 1,
    fire: 12,
    fireBright: 14,
    accent: 12,
    label: 14,
    moss: 2,
  },
  ruins: {
    canopyLit: 2,
    canopyDark: 2,
    trunk: 8,
    stone: 7,
    stoneDark: 8,
    wood: 8,
    woodDark: 8,
    water: 3,
    waterDeep: 1,
    fire: 12,
    fireBright: 14,
    accent: 13,
    label: 7,
    moss: 10,
  },
  frozen: {
    canopyLit: 11,
    canopyDark: 3,
    trunk: 7,
    stone: 15,
    stoneDark: 11,
    wood: 7,
    woodDark: 8,
    water: 15,
    waterDeep: 11,
    fire: 12,
    fireBright: 14,
    accent: 11,
    label: 15,
    moss: 3,
  },
  desert: {
    canopyLit: 10,
    canopyDark: 2,
    trunk: 6,
    stone: 14,
    stoneDark: 6,
    wood: 14,
    woodDark: 6,
    water: 11,
    waterDeep: 3,
    fire: 12,
    fireBright: 14,
    accent: 12,
    label: 14,
    moss: 6,
  },
  swamp: {
    canopyLit: 2,
    canopyDark: 8,
    trunk: 6,
    stone: 8,
    stoneDark: 2,
    wood: 6,
    woodDark: 8,
    water: 3,
    waterDeep: 2,
    fire: 12,
    fireBright: 14,
    accent: 10,
    label: 10,
    moss: 10,
  },
  fey: {
    canopyLit: 13,
    canopyDark: 5,
    trunk: 11,
    stone: 15,
    stoneDark: 5,
    wood: 3,
    woodDark: 5,
    water: 11,
    waterDeep: 9,
    fire: 13,
    fireBright: 15,
    accent: 14,
    label: 13,
    moss: 11,
  },
  cave: {
    canopyLit: 11,
    canopyDark: 3,
    trunk: 6,
    stone: 7,
    stoneDark: 8,
    wood: 6,
    woodDark: 8,
    water: 11,
    waterDeep: 9,
    fire: 12,
    fireBright: 14,
    accent: 13,
    label: 15,
    moss: 2,
  },
  mine: {
    canopyLit: 14,
    canopyDark: 6,
    trunk: 6,
    stone: 7,
    stoneDark: 8,
    wood: 6,
    woodDark: 8,
    water: 3,
    waterDeep: 1,
    fire: 12,
    fireBright: 14,
    accent: 14,
    label: 14,
    moss: 6,
  },
  crypt: {
    canopyLit: 7,
    canopyDark: 8,
    trunk: 8,
    stone: 7,
    stoneDark: 8,
    wood: 6,
    woodDark: 8,
    water: 3,
    waterDeep: 1,
    fire: 12,
    fireBright: 14,
    accent: 12,
    label: 15,
    moss: 2,
  },
};

export function resolveStructureStyle(
  settlementKind?: SettlementKind,
  biome?: BiomeId
): StructureStyleId {
  if (settlementKind === 'castle' || settlementKind === 'fort') return 'castle';
  if (settlementKind === 'capital' || settlementKind === 'city') return 'city';
  if (settlementKind === 'ruin_village') return 'ruins';
  if (biome === 'tundra' || biome === 'frozen_plains' || biome === 'glacier' || biome === 'taiga') {
    return 'frozen';
  }
  if (biome === 'desert' || biome === 'savanna') return 'desert';
  if (biome === 'swamp') return 'swamp';
  if (biome === 'magical_forest') return 'fey';
  if (biome === 'cursed') return 'crypt';
  return 'village';
}

/**
 * Role characters inside stamp role grids:
 *  . = transparent (skip)
 *  K = canopyLit     k = canopyDark    T = trunk
 *  S = stone         s = stoneDark     W = wood       w = woodDark
 *  B = water         b = waterDeep     F = fire       f = fireBright
 *  A = accent        L = label/white   M = moss       P = paper/tent/sail
 */
export interface RawAsciiStamp {
  anchorX: number; // relative to width, column standing on anchor wx
  anchorY: number; // relative to height, row standing on anchor wy
  overhangRows: number; // rows above base that count as canopy/roof overhang
  rows: readonly string[];
  roles: readonly string[];
}

export interface StampTemplate {
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
  overhangRows: number;
  rows: readonly string[];
  roles: readonly string[];
}

function makeStamp(
  anchorX: number,
  anchorY: number,
  overhangRows: number,
  rows: readonly string[],
  roles: readonly string[]
): StampTemplate {
  return {
    w: rows[0]?.length ?? 1,
    h: rows.length,
    anchorX,
    anchorY,
    overhangRows,
    rows,
    roles,
  };
}

// ---------------------------------------------------------------------------
// TREE STAMPS (8 variants for oak/forest, 4+ for pine, birch, palm, dead, magic, giant)
// ---------------------------------------------------------------------------
const TREE_OAK_VARIANTS: readonly StampTemplate[] = [
  makeStamp(
    3,
    3,
    3,
    [
      ' (&&&) ',
      '(&%$&&)',
      ' #&&&# ',
      '  | |  ',
    ],
    [
      ' kKKKk ',
      'kKAKKKk',
      ' kKKKk ',
      '  T T  ',
    ]
  ),
  makeStamp(
    4,
    3,
    3,
    [
      '  (&&&&)  ',
      ' ($%&&&&) ',
      '  ##&&##  ',
      '   ||||   ',
    ],
    [
      '  kKKKKk  ',
      ' kAKKKKKk ',
      '  kKKKKk  ',
      '   TTTT   ',
    ]
  ),
  makeStamp(
    3,
    2,
    2,
    [
      ' (&&&) ',
      '(&&&&&)',
      '  |||  ',
    ],
    [
      ' kKKKk ',
      'kKKKKKk',
      '  TTT  ',
    ]
  ),
  makeStamp(
    3,
    3,
    3,
    [
      ' ,&&&, ',
      '(&$%&&)',
      ' (&&&) ',
      '  |/|  ',
    ],
    [
      ' kKKKk ',
      'kKAAKKk',
      ' kKKKk ',
      '  TTT  ',
    ]
  ),
  makeStamp(
    4,
    3,
    3,
    [
      '  (&&&)  ',
      ' (&&%&&) ',
      '(&&&&&&&)',
      '   | |   ',
    ],
    [
      '  kKKKk  ',
      ' kKKAKKk ',
      'kKKKKKKKk',
      '   T T   ',
    ]
  ),
  makeStamp(
    2,
    2,
    2,
    [
      ' (&&) ',
      '(&%%&)',
      '  ||  ',
    ],
    [
      ' kKKk ',
      'kKAAKk',
      '  TT  ',
    ]
  ),
  makeStamp(
    3,
    3,
    3,
    [
      ' (&%&) ',
      '(&&&&&)',
      ' #&&#  ',
      '  ||   ',
    ],
    [
      ' kKAKk ',
      'kKKKKKk',
      ' kKKk  ',
      '  TT   ',
    ]
  ),
  makeStamp(
    3,
    2,
    2,
    [
      ' ♣♠♣ ',
      '(♣&♠)',
      '  |  ',
    ],
    [
      ' KKK ',
      'kKKKk',
      '  T  ',
    ]
  ),
];

const TREE_PINE_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 3, 3, ['  ▲  ', ' /▲\\ ', '/▲♠▲\\', '  |  '], ['  K  ', ' KkK ', 'kKKKk', '  T  ']),
  makeStamp(2, 3, 3, ['  ♠  ', ' /♣\\ ', '/♠♣♠\\', '  |  '], ['  K  ', ' KkK ', 'kKKKk', '  T  ']),
  makeStamp(2, 2, 2, ['  ▲  ', ' /♠\\ ', '  |  '], ['  K  ', ' kKk ', '  T  ']),
  makeStamp(3, 3, 3, ['   ▲   ', '  /♠\\  ', ' /♠♣♠\\ ', '   |   '], ['   K   ', '  kKk  ', ' kKKKk ', '   T   ']),
];

const TREE_BIRCH_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 2, 2, [' (♣♣) ', '(&&&&)', '  ¦   '], [' kKKk ', 'kKKKKk', '  L   ']),
  makeStamp(2, 2, 2, [' ,&&, ', '(&&&&)', '  |   '], [' kKKk ', 'kKKKKk', '  L   ']),
  makeStamp(2, 2, 2, [' (&&) ', '(♣&&♣)', '  ¦   '], [' kKKk ', 'KkkkkK', '  L   ']),
  makeStamp(2, 2, 2, [' (♠♣) ', ' ,&&, ', '  |   '], [' kKKk ', ' kKKk ', '  L   ']),
];

const TREE_PALM_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 2, 2, [' \\¥/ ', ' /|\\ ', '  |  '], [' KKK ', ' kTk ', '  T  ']),
  makeStamp(2, 2, 2, [' ~¥~ ', ' / \\ ', '  \\  '], [' KKK ', ' k k ', '  T  ']),
  makeStamp(2, 2, 2, [' \\♣/ ', ' /|\\ ', '  /  '], [' KKK ', ' kTk ', '  T  ']),
  makeStamp(2, 2, 2, [' -¥- ', ' /|\\ ', '  |  '], [' KKK ', ' KTK ', '  T  ']),
];

const TREE_DEAD_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 2, 2, ['\\|/', ' | ', ' | '], ['TTT', ' T ', ' T ']),
  makeStamp(1, 2, 2, ['┌|┐', ' | ', '/ \\'], ['wTw', ' T ', 'T T']),
  makeStamp(1, 1, 1, ['\\|/', ' | '], ['wTw', ' T ']),
  makeStamp(1, 2, 2, ['\\Y/', ' | ', ' | '], ['wTw', ' T ', ' w ']),
];

const TREE_MAGIC_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 2, 2, [' *♦* ', '(&♣&)', '  |  '], [' AAK ', 'kKKKk', '  T  ']),
  makeStamp(3, 3, 3, ['  *♠*  ', ' (*&*) ', '(&&♦&&)', '  | |  '], ['  AKA  ', ' kAKAk ', 'kKKAKKk', '  T T  ']),
  makeStamp(2, 2, 2, [' (♦) ', '(*&*)', '  |  '], [' kAk ', 'kAKAk', '  T  ']),
  makeStamp(2, 2, 2, [' ♀*♀ ', '(&&&)', '  |  '], [' KAK ', 'kKKKk', '  T  ']),
];

const TREE_GIANT_VARIANTS: readonly StampTemplate[] = [
  makeStamp(
    5,
    5,
    4,
    [
      '  (&&&&&&&)  ',
      ' (&&&%$&&&&) ',
      '(&&&&&&&&&&&)',
      '  ###&&&###  ',
      '    | | |    ',
      '    | | |    ',
    ],
    [
      '  kKKKKKKKk  ',
      ' kKKKAAKKKKk ',
      'kKKKKKKKKKKKk',
      '  kkKKKKKkk  ',
      '    T T T    ',
      '    T T T    ',
    ]
  ),
  makeStamp(
    5,
    5,
    4,
    [
      '  (♣&&&&&♠)  ',
      ' (&&$&&&%&&) ',
      '(&&&&♣&♠&&&&)',
      '  ##&&&&&##  ',
      '   /| | |\\   ',
      '    | | |    ',
    ],
    [
      '  kKKKKKKKk  ',
      ' kKKAKKKAKKk ',
      'kKKKKKKKKKKKk',
      '  kkKKKKKkk  ',
      '   TTTTTTT   ',
      '    T T T    ',
    ]
  ),
  makeStamp(
    5,
    5,
    4,
    [
      '   (&&&&&)   ',
      ' (&&&&%&&&&) ',
      '(&&&♣&&&♠&&&)',
      '  ###&&&###  ',
      '    || ||    ',
      '    || ||    ',
    ],
    [
      '   kKKKKKk   ',
      ' kKKKKAKKKKk ',
      'kKKKKKKKKKKKk',
      '  kkKKKKKkk  ',
      '    TT TT    ',
      '    TT TT    ',
    ]
  ),
  makeStamp(
    5,
    5,
    4,
    [
      '  (&&♣&♠&&)  ',
      ' ($&&&&&&%&) ',
      '(&&&&&&&&&&&)',
      '  ##&&&###   ',
      '    | | |    ',
      '   /| | |\\   ',
    ],
    [
      '  kKKKKKKKk  ',
      ' kAKKKKKKAKk ',
      'kKKKKKKKKKKKk',
      '  kkKKKKKkk  ',
      '    T T T    ',
      '   TTTTTTT   ',
    ]
  ),
];

// ---------------------------------------------------------------------------
// ROCK, BUSH, LOG, STUMP, FLORA, GRAVE STAMPS (4-6 variants each)
// ---------------------------------------------------------------------------
const BUSH_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, ['(&&)'], ['kKKk']),
  makeStamp(1, 0, 0, [',%%,'], ['kKKk']),
  makeStamp(1, 0, 0, ['(♣*)'], ['kKAk']),
  makeStamp(1, 0, 0, ['♣&♣'], ['KKk']),
];

const ROCK_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, ['(O)'], ['sSs']),
  makeStamp(1, 1, 1, ['/#\\', 'sSs'], ['sSs', 'sss']),
  makeStamp(1, 0, 0, ['oOo'], ['sSs']),
  makeStamp(1, 1, 1, ['/%\\', 'OOO'], ['sSs', 'sSs']),
  makeStamp(1, 0, 0, ['[O]'], ['sSs']),
];

const LOG_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 0, 0, ['(====)'], ['wWWWWw']),
  makeStamp(1, 0, 0, ['[==]'], ['wWWw']),
  makeStamp(2, 0, 0, ['o===o'], ['WwwwW']),
  makeStamp(1, 0, 0, ['(==)'], ['wWWw']),
];

const STUMP_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, ['[o]'], ['wWw']),
  makeStamp(1, 0, 0, ['/o\\'], ['wWw']),
  makeStamp(0, 0, 0, ['o'], ['W']),
  makeStamp(1, 0, 0, ['(o)'], ['wWw']),
];

const CACTUS_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 1, 1, [' Ψ ', ' | '], [' K ', ' K ']),
  makeStamp(1, 1, 1, ['\\|/', ' | '], ['KKK', ' K ']),
  makeStamp(0, 1, 1, ['Ψ', '|'], ['K', 'K']),
  makeStamp(1, 0, 0, ['oΨo'], ['kKk']),
];

const MUSHROOM_VARIANTS: readonly StampTemplate[] = [
  makeStamp(0, 0, 0, ['♣'], ['A']),
  makeStamp(1, 0, 0, ['o♣o'], ['kAk']),
  makeStamp(1, 0, 0, ['*♦*'], ['kAk']),
  makeStamp(0, 0, 0, ['♦'], ['A']),
];

const REEDS_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, ['ƒ|ƒ'], ['MKM']),
  makeStamp(1, 0, 0, ['|ƒ|'], ['KMK']),
  makeStamp(1, 0, 0, ['/ƒ\\'], ['MKM']),
  makeStamp(0, 0, 0, ['ƒ'], ['M']),
];

const FLOWER_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, ['*.*'], ['AKA']),
  makeStamp(1, 0, 0, ['o*o'], ['KAK']),
  makeStamp(1, 0, 0, ['*o*'], ['AKA']),
  makeStamp(1, 0, 0, [',*,'], ['kAk']),
];

const GRAVE_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, [' † '], [' S ']),
  makeStamp(1, 1, 1, [' † ', '[=]'], [' S ', 'sSs']),
  makeStamp(0, 0, 0, ['†'], ['S']),
  makeStamp(1, 0, 0, ['(†)'], ['sSs']),
];

// ---------------------------------------------------------------------------
// BRIDGE, SIGNPOST, CAMPFIRE, WELL, FOUNTAIN, MARKET, CART, BOAT, RUINS
// ---------------------------------------------------------------------------
const BRIDGE_H_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, ['I===I', 'X   X'], ['WAAAW', 'S   S']),
  makeStamp(2, 1, 1, ['|===|', 's   s'], ['WWWWw', 'S   S']),
  makeStamp(2, 1, 1, ['I===I', '#   #'], ['WAAAW', 's   s']),
  makeStamp(2, 1, 1, ['|═=═|', 'X   X'], ['WWWWw', 'S   S']),
];

const BRIDGE_V_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 1, 0, ['I=I', 'I=I', 'X X'], ['WAW', 'WAW', 'S S']),
  makeStamp(1, 1, 0, ['|=|', '|=|', '# #'], ['WWW', 'WWW', 's s']),
  makeStamp(1, 1, 0, ['I║I', 'I║I', 'X X'], ['WAW', 'WAW', 'S S']),
  makeStamp(1, 1, 0, ['|║|', '|║|', 's s'], ['WWW', 'WWW', 'S S']),
];

const CAMPFIRE_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 1, 1, [' * ', '=#='], [' f ', 'WFW']),
  makeStamp(1, 1, 1, ['^*^', '/=\\'], ['FfF', 'WwW']),
  makeStamp(1, 1, 1, [' ☼ ', '=#='], [' f ', 'WFW']),
  makeStamp(1, 1, 1, [' * ', '(═)'], [' F ', 'wWw']),
];

const WELL_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 1, 1, ['┌─┐', '[○]'], ['WWW', 'SBS']),
  makeStamp(1, 1, 1, ['/^\\', '[○]'], ['WWW', 'SBS']),
  makeStamp(1, 1, 1, ['[○]', 'sSs'], ['SBS', 'sSs']),
  makeStamp(1, 0, 0, ['[○]'], ['SBS']),
];

const FOUNTAIN_VARIANTS: readonly StampTemplate[] = [
  makeStamp(
    4,
    2,
    2,
    [
      '  [----]  ',
      ' [~~~~~~] ',
      '[~ [~O~] ~]',
      ' [~~~~~~] ',
      '  [----]  ',
    ],
    [
      '  SSSSSS  ',
      ' SBBBBBBs ',
      'SB SBLBS Bs',
      ' SBBBBBBs ',
      '  SSSSSS  ',
    ]
  ),
  makeStamp(
    3,
    1,
    1,
    [
      ' [----] ',
      '[~ [O] ~]',
      ' [~~~~] ',
    ],
    [
      ' SSSSSS ',
      'SB SLS Bs',
      ' SBBBBs ',
    ]
  ),
];

const MARKET_STALL_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, ['/=/=/', '[===]'], ['FAFAF', 'WWWWW']),
  makeStamp(2, 1, 1, ['/#/=/', '[o=■]'], ['AFAFA', 'WAAAW']),
  makeStamp(2, 1, 1, ['/≈/≈/', '[===]'], ['PLPLP', 'WWWWW']),
  makeStamp(2, 1, 1, ['/═/═/', '[≡=o]'], ['FAFAF', 'WWWWW']),
];

const CART_VARIANTS: readonly StampTemplate[] = [
  makeStamp(3, 0, 0, ['[_O=O_]'], ['LWSWSWL']),
  makeStamp(3, 0, 0, ['[=O=O=]'], ['WWWWWWW']),
  makeStamp(3, 0, 0, ['<o===o>'], ['SWWWWWS']),
  makeStamp(3, 0, 0, ['[_O═O_]'], ['LWSWSWL']),
];

const BOAT_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, ['[~|~]', '<###>'], ['BBLBB', 'WWWWW']),
  makeStamp(2, 1, 1, [' /|\\ ', '<###>'], [' PLL ', 'WWWWW']),
  makeStamp(2, 1, 1, ['[~▲~]', '<═#═>'], ['BBLBB', 'WWWWW']),
  makeStamp(2, 1, 1, [' [▲] ', '<###>'], [' BLL ', 'WWWWW']),
];

const DOCK_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 0, 0, ['I===I'], ['WAAAW']),
  makeStamp(2, 1, 0, ['|===|', '|===|'], ['WWWWw', 'WWWWw']),
  makeStamp(1, 1, 0, ['I=I', 'I=I'], ['WAW', 'WAW']),
  makeStamp(2, 0, 0, ['===== '], ['WWWWW ']),
];

const RUINS_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, ['I I I', '[───]'], ['S M S', 'sSSSs']),
  makeStamp(2, 1, 1, ['#   #', 'I═=═I'], ['S   S', 'sSSSs']),
  makeStamp(2, 1, 1, ['/I I\\', 's───s'], ['sSSSs', 'sSSSs']),
  makeStamp(2, 1, 1, ['I ♣ I', '[# #]'], ['S M S', 'sS Ss']),
];

const MONOLITH_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 2, 2, [' /\\ ', ' || ', '[♦♦]'], [' SS ', ' SA ', 'sSSs']),
  makeStamp(1, 2, 2, [' ╔╗ ', ' ║║ ', '[##]'], [' SS ', ' SA ', 'sSSs']),
  makeStamp(1, 1, 1, ['[♦]', 'sSs'], ['SAS', 'sSs']),
  makeStamp(1, 2, 2, [' /\\ ', ' ♦  ', ' ██ '], [' SS ', ' AA ', ' sS ']),
];

const SHRINE_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, ['[♦♦♦]', 'I───I'], ['SAAAS', 'sSSSs']),
  makeStamp(2, 1, 1, [' /☼\\ ', '[─±─]'], [' SfS ', 'SSASS']),
  makeStamp(1, 1, 1, [' ☼ ', '[±]'], [' f ', 'SAS']),
  makeStamp(2, 1, 1, ['[───]', 'I ♦ I'], ['SSSSS', 'S A S']),
];

const CAVE_MOUTH_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, ['/###\\', '# Ω #'], ['sSSSs', 'S A S']),
  makeStamp(2, 1, 1, ['╔═══╗', '║ Ω ║'], ['sSSSs', 'S A S']),
  makeStamp(1, 0, 0, ['[Ω]'], ['sAs']),
  makeStamp(2, 1, 1, ['/#▲#\\', '# Ω #'], ['sSSSs', 'S A S']),
];

const STAIRS_VARIANTS: readonly StampTemplate[] = [
  makeStamp(1, 0, 0, ['[>]'], ['SLS']),
  makeStamp(1, 0, 0, ['[<]'], ['SLS']),
  makeStamp(1, 0, 0, ['=>>'], ['SSA']),
  makeStamp(1, 0, 0, ['<<='], ['ASS']),
];

const GATE_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 0, 0, ['#╪╪╪#'], ['SAAAS']),
  makeStamp(2, 0, 0, ['█╪═╪█'], ['SAAAS']),
  makeStamp(1, 0, 0, ['╪╪╪'], ['AAA']),
  makeStamp(2, 0, 0, ['║╪╪╪║'], ['SAAAS']),
];

const TOWER_VARIANTS: readonly StampTemplate[] = [
  makeStamp(
    2,
    2,
    2,
    [
      '#=#=#',
      '█ # █',
      '▓═╪═▓',
    ],
    [
      'sSsSs',
      'S S S',
      'sSAAs',
    ]
  ),
  makeStamp(
    2,
    2,
    2,
    [
      '▀▄▀▄▀',
      '█[=]█',
      '▓═╦═▓',
    ],
    [
      'LSsSL',
      'SAWAS',
      'sSsSs',
    ]
  ),
  makeStamp(
    1,
    2,
    2,
    [
      '#=#',
      '█ █',
      '▓#▓',
    ],
    [
      'sSs',
      'S S',
      'sSs',
    ]
  ),
  makeStamp(
    2,
    2,
    2,
    [
      '#=#=#',
      '▓ * ▓',
      '█###█',
    ],
    [
      'sSsSs',
      'S f S',
      'sSSSs',
    ]
  ),
];

const TENT_VARIANTS: readonly StampTemplate[] = [
  makeStamp(2, 1, 1, [' /#\\ ', '/###\\'], [' PPP ', 'PWWWP']),
  makeStamp(2, 1, 1, [' /A\\ ', '/###\\'], [' PAP ', 'PWWWP']),
  makeStamp(1, 1, 1, ['/^\\', '/ \\'], ['PPP', 'P P']),
  makeStamp(2, 1, 1, ['╔═══╗', '║###║'], ['PPPPP', 'PWWWP']),
];

const VARIANT_MAP: Record<StampKind, readonly StampTemplate[]> = {
  tree_oak: TREE_OAK_VARIANTS,
  tree_pine: TREE_PINE_VARIANTS,
  tree_birch: TREE_BIRCH_VARIANTS,
  tree_palm: TREE_PALM_VARIANTS,
  tree_dead: TREE_DEAD_VARIANTS,
  tree_magic: TREE_MAGIC_VARIANTS,
  tree_giant: TREE_GIANT_VARIANTS,
  bush: BUSH_VARIANTS,
  rock: ROCK_VARIANTS,
  log: LOG_VARIANTS,
  stump: STUMP_VARIANTS,
  cactus: CACTUS_VARIANTS,
  mushroom: MUSHROOM_VARIANTS,
  reeds: REEDS_VARIANTS,
  flower_patch: FLOWER_VARIANTS,
  grave: GRAVE_VARIANTS,
  bridge_h: BRIDGE_H_VARIANTS,
  bridge_v: BRIDGE_V_VARIANTS,
  signpost: [makeStamp(4, 0, 0, ['[ SIGN ]'], ['LAAAAAAAL'])],
  campfire: CAMPFIRE_VARIANTS,
  well: WELL_VARIANTS,
  fountain: FOUNTAIN_VARIANTS,
  market_stall: MARKET_STALL_VARIANTS,
  cart: CART_VARIANTS,
  boat: BOAT_VARIANTS,
  dock: DOCK_VARIANTS,
  ruins: RUINS_VARIANTS,
  monolith: MONOLITH_VARIANTS,
  shrine: SHRINE_VARIANTS,
  cave_mouth: CAVE_MOUTH_VARIANTS,
  stairs: STAIRS_VARIANTS,
  gate: GATE_VARIANTS,
  tower: TOWER_VARIANTS,
  tent: TENT_VARIANTS,
};

export function getStampVariants(kind: StampKind): readonly StampTemplate[] {
  return VARIANT_MAP[kind] ?? ROCK_VARIANTS;
}

export function getStampTemplate(
  kind: StampKind,
  variant: number,
  label?: string
): StampTemplate {
  if (kind === 'signpost') {
    const clean = (label ?? 'SIGN').toUpperCase().slice(0, 14);
    const text = `[${clean}]`;
    const roleStr = 'L' + 'A'.repeat(Math.max(1, text.length - 2)) + 'L';
    return makeStamp(Math.floor(text.length / 2), 0, 0, [text], [roleStr]);
  }
  const pool = getStampVariants(kind);
  return pool[((variant % pool.length) + pool.length) % pool.length]!;
}

export function resolveRoleColor(role: string, style: StructureStyleId): number {
  const pal = STRUCTURE_STYLE_PALETTES[style] ?? STRUCTURE_STYLE_PALETTES.village;
  switch (role) {
    case 'K':
      return pal.canopyLit;
    case 'k':
      return pal.canopyDark;
    case 'T':
      return pal.trunk;
    case 'S':
      return pal.stone;
    case 's':
      return pal.stoneDark;
    case 'W':
      return pal.wood;
    case 'w':
      return pal.woodDark;
    case 'B':
      return pal.water;
    case 'b':
      return pal.waterDeep;
    case 'F':
      return pal.fire;
    case 'f':
      return pal.fireBright;
    case 'A':
      return pal.accent;
    case 'L':
      return pal.label;
    case 'M':
      return pal.moss;
    case 'P':
      return 15;
    default:
      return 7;
  }
}
