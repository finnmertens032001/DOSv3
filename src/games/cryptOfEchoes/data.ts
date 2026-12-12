/**
 * ============================================================================
 * CRYPT OF ECHOES — DATA TABLES & DUNGEON FLOORS
 * Easy to expand: add monsters, items, events, or handmade maps below.
 * ============================================================================
 */

export type Facing = 0 | 1 | 2 | 3; // 0: North, 1: East, 2: South, 3: West

export interface MonsterDef {
  id: string;
  name: string;
  hp: number;
  atk: number;
  def: number;
  goldMin: number;
  goldMax: number;
  isBoss?: boolean;
  taunt: string;
  art: string[];
}

export interface ItemDef {
  id: string;
  name: string;
  kind: 'potion' | 'weapon' | 'armor' | 'gold';
  power: number;
  description: string;
}

export interface EventDef {
  id: string;
  title: string;
  message: string;
  heal?: number;
  gold?: number;
  atkBonus?: number;
}

export interface FloorDef {
  floor: number;
  name: string;
  keyName: string;
  spawn: { x: number; y: number; facing: Facing };
  layout: string[];
  eventId: string;
  chestLoot: string[];
}

export const MONSTERS: Record<string, MonsterDef> = {
  rat: {
    id: 'rat',
    name: 'CRYPT RAT',
    hp: 14,
    atk: 4,
    def: 1,
    goldMin: 4,
    goldMax: 9,
    taunt: 'A gaunt crypt rat lunges from the damp stone!',
    art: [
      '         __            ',
      '        /  \\   /\\      ',
      '       / o  \\_/  \\     ',
      '  ====(   _   _   )    ',
      '       \\  \\/ \\/  /     ',
      '        \\_______/      ',
      '      ___/ / \\ \\___    ',
      '     (___/     \\___)   ',
    ],
  },
  skeleton: {
    id: 'skeleton',
    name: 'TOMB SKELETON',
    hp: 24,
    atk: 7,
    def: 2,
    goldMin: 10,
    goldMax: 18,
    taunt: 'Rusted mail clatters as bone jaws snap!',
    art: [
      '        .-------.      ',
      '       /  _   _  \\     ',
      '      |  (_) (_)  |    ',
      '      |    /^\\    |    ',
      '       \\  |||||  /     ',
      '      __|_______|__    ',
      '     /  |  ===  |  \\   ',
      '    /   |  ===  |   \\  ',
      '   |    |___|___|    | ',
      '        | |   | |      ',
    ],
  },
  ghoul: {
    id: 'ghoul',
    name: 'HOLLOW GHOUL',
    hp: 34,
    atk: 10,
    def: 3,
    goldMin: 16,
    goldMax: 28,
    taunt: 'Pale claws scrape the flagstones ahead!',
    art: [
      '        .---.          ',
      '       / x x \\   /|    ',
      '      |   ^   | / |    ',
      '       \\ === / /  /    ',
      '     ___)   (_/  /     ',
      '    /  /|   |\\__/      ',
      '   /  / |   |          ',
      '  w  w  | | |          ',
      '        | | |          ',
    ],
  },
  lich_boss: {
    id: 'lich_boss',
    name: 'VAELKOR, ECHO LICH',
    hp: 58,
    atk: 13,
    def: 4,
    goldMin: 80,
    goldMax: 120,
    isBoss: true,
    taunt: 'Cold green fire ignites an ancient iron crown!',
    art: [
      '      _  /\\_/\\  _      ',
      '     / \\/     \\/ \\     ',
      '    |   (O) (O)   |    ',
      '     \\    /^\\    /     ',
      '    __\\__|||||__/__    ',
      '   /  /|  ===  |\\  \\   ',
      '  /  / |  /#\\  | \\  \\  ',
      ' *  *  | |   | |  *  * ',
      '       |_|   |_|       ',
      '      /___\\ /___\\      ',
    ],
  },
};

export const ITEMS: Record<string, ItemDef> = {
  potion: {
    id: 'potion',
    name: 'ELIXIR VIAL',
    kind: 'potion',
    power: 18,
    description: 'Restores 18 HP.',
  },
  iron_blade: {
    id: 'iron_blade',
    name: 'IRON BROADSWORD',
    kind: 'weapon',
    power: 3,
    description: '+3 ATK.',
  },
  runed_sword: {
    id: 'runed_sword',
    name: 'RUNED CRYPTBLADE',
    kind: 'weapon',
    power: 6,
    description: '+6 ATK.',
  },
  leather_armor: {
    id: 'leather_armor',
    name: 'STUDDED JERKIN',
    kind: 'armor',
    power: 2,
    description: '+2 DEF.',
  },
  bone_plate: {
    id: 'bone_plate',
    name: 'WARDED MAIL',
    kind: 'armor',
    power: 4,
    description: '+4 DEF.',
  },
  gold_pouch: {
    id: 'gold_pouch',
    name: 'ANCIENT COINS',
    kind: 'gold',
    power: 25,
    description: '+25 Gold.',
  },
};

export const EVENTS: Record<string, EventDef> = {
  fountain: {
    id: 'fountain',
    title: 'STILL CISTERN',
    message: 'You drink cold spring water. (+10 HP)',
    heal: 10,
  },
  inscription: {
    id: 'inscription',
    title: 'CARVED PILLAR',
    message: 'Runes sharpen your stance. (+1 ATK)',
    atkBonus: 1,
  },
  brazier: {
    id: 'brazier',
    title: 'ASHEN BRAZIER',
    message: 'You uncover offerings in the embers. (+18 GOLD)',
    gold: 18,
  },
};

/**
 * Handmade 12x11 dungeon floors.
 * Legend:
 *   # = Stone wall
 *   . = Open floor
 *   P = Player start
 *   K = Floor key
 *   D = Locked door (requires floor key)
 *   S = Stairs down (Floor 3: Crown Exit Altar)
 *   C = Treasure chest
 *   E = Dungeon shrine/event
 *   1 = Rat, 2 = Skeleton, 3 = Ghoul, B = Echo Lich Boss
 */
export const FLOORS: FloorDef[] = [
  {
    floor: 1,
    name: 'SUNKEN VESTIBULE',
    keyName: 'BRASS KEY',
    spawn: { x: 1, y: 4, facing: 0 },
    eventId: 'fountain',
    chestLoot: ['iron_blade', 'potion'],
    layout: [
      '############',
      '#...1..C...#',
      '#.#.####.#.#',
      '#.#....#.#.#',
      '#P#.##.#K#.#',
      '#...##...#.#',
      '###.########',
      '#C..2..D.S.#',
      '#.##########',
      '#........E.#',
      '############',
    ],
  },
  {
    floor: 2,
    name: 'HALLS OF BONE',
    keyName: 'BONE KEY',
    spawn: { x: 1, y: 5, facing: 0 },
    eventId: 'inscription',
    chestLoot: ['leather_armor', 'potion'],
    layout: [
      '############',
      '#...2..C#K.#',
      '#.#####.#..#',
      '#.#..E#3##.#',
      '#.#.#.#....#',
      '#P..#...##.#',
      '###.###.##.#',
      '#C..3....#.#',
      '#.##########',
      '#......D.S##',
      '############',
    ],
  },
  {
    floor: 3,
    name: 'ECHO SANCTUM',
    keyName: 'OBSIDIAN KEY',
    spawn: { x: 1, y: 5, facing: 0 },
    eventId: 'brazier',
    chestLoot: ['runed_sword', 'bone_plate'],
    layout: [
      '############',
      '#C.3...E..K#',
      '#.####.###.#',
      '#.#..#.#...#',
      '#.#....3.###',
      '#P..##.#...#',
      '###.##.###.#',
      '#...3....#.#',
      '#.##########',
      '#C...D.B.S##',
      '############',
    ],
  },
];

/**
 * Ready-to-use procedural floor generator for expanding past Floor 3.
 * Uses a deterministic PRNG so seeded dungeons are reproducible.
 */
export function generateProceduralFloor(floorNum: number, seed = floorNum * 7919): FloorDef {
  const width = 12;
  const height = 11;
  let state = seed >>> 0;
  const rand = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  const grid: string[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => '#')
  );

  // Carve rooms and corridors using odd-coordinate DFS
  const carve = (x: number, y: number): void => {
    grid[y][x] = '.';
    const dirs = [
      [0, -2],
      [2, 0],
      [0, 2],
      [-2, 0],
    ];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    for (const [dx, dy] of dirs) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx > 0 && nx < width - 1 && ny > 0 && ny < height - 1 && grid[ny][nx] === '#') {
        grid[y + dy / 2][x + dx / 2] = '.';
        carve(nx, ny);
      }
    }
  };

  carve(1, 5);

  // Ensure open view North from spawn (1,5)
  grid[5][1] = 'P';
  grid[4][1] = '.';
  grid[3][1] = '.';

  // Seal bottom-right stairs cell behind a locked door
  grid[9][7] = 'D';
  grid[9][8] = '.';
  grid[9][9] = 'S';
  grid[8][8] = '#';
  grid[8][9] = '#';
  grid[9][6] = '.';
  grid[9][5] = '.';

  // Place Key in upper-right region
  grid[1][9] = 'K';
  grid[1][8] = '.';
  grid[2][9] = '.';

  // Place a chest and two monsters on open tiles
  const openTiles: Array<[number, number]> = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (grid[y][x] === '.' && !(x === 1 && y >= 3 && y <= 5) && !(x >= 7 && y === 9)) {
        openTiles.push([x, y]);
      }
    }
  }
  if (openTiles.length > 0) {
    const [cx, cy] = openTiles[Math.floor(rand() * openTiles.length)];
    grid[cy][cx] = 'C';
  }
  if (openTiles.length > 2) {
    const [mx, my] = openTiles[Math.floor(rand() * openTiles.length)];
    if (grid[my][mx] === '.') grid[my][mx] = floorNum >= 3 ? '3' : '2';
  }

  return {
    floor: floorNum,
    name: `DEEP VAULT ${floorNum}`,
    keyName: `VAULT KEY ${floorNum}`,
    spawn: { x: 1, y: 5, facing: 0 },
    eventId: 'fountain',
    chestLoot: ['potion', 'gold_pouch'],
    layout: grid.map((row) => row.join('')),
  };
}
