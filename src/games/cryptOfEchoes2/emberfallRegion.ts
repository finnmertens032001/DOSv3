import type { CellColor } from '../../engine/grid';
import { EMBERFALL_REGION_CONFIG, OVERWORLD_MONSTER_CONFIG } from './config';
import {
  MAPS_CONFIG,
  MONSTER_TEMPLATES,
  TOWN_MAP_HEIGHT,
  TOWN_MAP_ROWS,
  TOWN_MAP_WIDTH,
  TOWN_SPAWN_POS,
  type MonsterDef,
  type QuestDef,
} from './data';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: EMBERFALL REGION OVERWORLD MAP (200x150)
 * Fixed-seed grass plains surrounding the unchanged Emberfall town layout.
 * True flat ASCII/CP437 glyphs and exact IBM VGA16 palette colors only.
 * ============================================================================
 */

export const EMBERFALL_REGION_WIDTH = EMBERFALL_REGION_CONFIG.width;
export const EMBERFALL_REGION_HEIGHT = EMBERFALL_REGION_CONFIG.height;

export const TOWN_ORIGIN_X = Math.floor((EMBERFALL_REGION_WIDTH - TOWN_MAP_WIDTH) / 2);
export const TOWN_ORIGIN_Y = Math.floor((EMBERFALL_REGION_HEIGHT - TOWN_MAP_HEIGHT) / 2);

export const TOWN_PORTAL_REGION_POS = {
  x: TOWN_ORIGIN_X + TOWN_SPAWN_POS.x,
  y: TOWN_ORIGIN_Y + TOWN_SPAWN_POS.y,
  facing: TOWN_SPAWN_POS.facing,
} as const;

export interface RegionTileStyle {
  glyph: string;
  color: CellColor;
  walkable: boolean;
  water?: boolean;
  label: string;
}

export const UNKNOWN_TILE_GLYPH = '?';
export const UNKNOWN_TILE_COLOR: CellColor = '#ff55ff'; // Bright Magenta VGA#13

export const EMBERFALL_COLOR_TABLE: Readonly<Record<string, RegionTileStyle>> = {
  ' ': { glyph: ' ', color: 'dim', walkable: true, label: 'Grass Plain' },
  '.': { glyph: '.', color: 'dim', walkable: true, label: 'Sparse Grass' },
  ',': { glyph: ',', color: 'dim', walkable: true, label: 'Sparse Grass' },
  "'": { glyph: "'", color: 'dim', walkable: true, label: 'Sparse Grass' },
  '&': { glyph: '&', color: '#00aa00', walkable: true, label: 'Pine Tree' },
  '%': { glyph: '%', color: '#55ff55', walkable: true, label: 'Oak Tree' },
  '|': { glyph: '|', color: '#aa5500', walkable: false, label: 'Tree Trunk' },
  O: { glyph: 'O', color: '#aaaaaa', walkable: false, label: 'Rock' },
  '*': { glyph: '*', color: '#ffff55', walkable: true, label: 'Wildflower' },
  '~': { glyph: '~', color: '#55ffff', walkable: false, water: true, label: 'River Water' },
  '≈': { glyph: '≈', color: '#5555ff', walkable: false, water: true, label: 'Moat Water' },
  '#': { glyph: '#', color: '#aaaaaa', walkable: false, label: 'Stone Wall' },
  X: { glyph: 'X', color: '#555555', walkable: false, label: 'Dark Stone Wall' },
  '^': { glyph: '^', color: '#55ffff', walkable: true, label: 'Stone Gate' },
  P: { glyph: 'P', color: '#55ffff', walkable: true, label: 'Portal Pad' },
  B: { glyph: 'B', color: '#ffff55', walkable: true, label: 'Blacksmith' },
  A: { glyph: 'A', color: '#ffff55', walkable: true, label: 'Alchemist' },
  G: { glyph: 'G', color: '#ffff55', walkable: true, label: 'Guild' },
  I: { glyph: 'I', color: '#ffff55', walkable: true, label: 'Inn' },
  '(': { glyph: '(', color: '#55ffff', walkable: false, water: true, label: 'Fountain' },
  ')': { glyph: ')', color: '#55ffff', walkable: false, water: true, label: 'Fountain' },
  n: { glyph: 'n', color: '#ffff55', walkable: false, label: 'Townsfolk' },
  g: { glyph: 'g', color: '#55ffff', walkable: false, label: 'Gate Guard' },
  '=': { glyph: '=', color: '#aa5500', walkable: true, label: 'Wood Bridge' },
  H: { glyph: 'H', color: '#aaaaaa', walkable: false, label: 'Stone Pillar' },
  '-': { glyph: '-', color: '#aa5500', walkable: true, label: 'Dirt Road' },
  ':': { glyph: ':', color: '#ffff55', walkable: true, label: 'Tan Road' },
  T: { glyph: 'T', color: '#ffff55', walkable: false, label: 'Signpost' },
  '+': { glyph: '+', color: '#aaaaaa', walkable: false, label: 'Fence Post' },
  '─': { glyph: '─', color: '#aaaaaa', walkable: false, label: 'Fence' },
  '│': { glyph: '│', color: '#aaaaaa', walkable: false, label: 'Fence' },
  '†': { glyph: '†', color: '#aaaaaa', walkable: false, label: 'Tombstone' },
  Y: { glyph: 'Y', color: '#aa5500', walkable: false, label: 'Dead Tree' },
  '/': { glyph: '/', color: '#aaaaaa', walkable: false, label: 'Mountain Slope' },
  '\\': { glyph: '\\', color: '#555555', walkable: false, label: 'Mountain Slope' },
  M: { glyph: 'M', color: '#aaaaaa', walkable: false, label: 'Mountain Crag' },
  m: { glyph: 'A', color: '#555555', walkable: false, label: 'Mountain Ridge' },
  p: { glyph: '^', color: '#aaaaaa', walkable: false, label: 'Mountain Peak' },
  S: { glyph: '^', color: '#ffffff', walkable: false, label: 'Snow Peak' },
  s: { glyph: 'M', color: '#ffffff', walkable: false, label: 'Snow Ridge' },
  a: { glyph: 'A', color: '#ffffff', walkable: false, label: 'Snow Cap' },
  f: { glyph: '☼', color: '#ffff55', walkable: false, label: 'Torch' },
  t: { glyph: '∩', color: '#555555', walkable: true, label: 'Tomb Door' },
  c: { glyph: '∩', color: '#555555', walkable: true, label: 'Cave Mouth' },
  w: { glyph: '∩', color: '#555555', walkable: true, label: 'Tower Door' },
};

export interface RegionLegendEntry {
  glyph: string;
  name: string;
  color: CellColor;
}

export const EMBERFALL_REGION_LEGEND: readonly RegionLegendEntry[] = [
  { glyph: '.', name: 'Grass', color: 'dim' },
  { glyph: '&', name: 'Tree', color: '#00aa00' },
  { glyph: '%', name: 'Tree', color: '#55ff55' },
  { glyph: 'O', name: 'Rock', color: '#aaaaaa' },
  { glyph: '*', name: 'Flower', color: '#ffff55' },
  { glyph: '#', name: 'Wall', color: '#aaaaaa' },
  { glyph: 'X', name: 'Stone', color: '#555555' },
  { glyph: '≈', name: 'Moat', color: '#5555ff' },
  { glyph: '~', name: 'River', color: '#55ffff' },
  { glyph: '=', name: 'Bridge', color: '#aa5500' },
  { glyph: ':', name: 'Road', color: '#ffff55' },
  { glyph: 'T', name: 'Sign', color: '#ffff55' },
  { glyph: 'g', name: 'Guard', color: '#55ffff' },
  { glyph: '^', name: 'Gate', color: '#55ffff' },
  { glyph: '†', name: 'Grave', color: '#aaaaaa' },
  { glyph: '∩', name: 'Door', color: '#555555' },
  { glyph: 'P', name: 'Portal', color: '#55ffff' },
];

export const EMBERFALL_REGION_LEGEND_TEXT = '#X:Wl ≈:Mt ~:Rv =:Bg †:Grv ∩:Dr T:Sg';

export interface RegionSignpost {
  x: number;
  y: number;
  text: string;
}

export const BRIDGE_X_MIN = 98;
export const BRIDGE_X_MAX = 101;
export const BRIDGE_RAIL_LEFT_X = 97;
export const BRIDGE_RAIL_RIGHT_X = 102;
export const BRIDGE_Y_MIN = 44;
export const BRIDGE_Y_MAX = 47;

export const MOAT_BRIDGE_Y_MIN = 59;
export const MOAT_BRIDGE_Y_MAX = 62;

export const WALL_X_MIN = TOWN_ORIGIN_X - 2; // 84
export const WALL_X_MAX = TOWN_ORIGIN_X + TOWN_MAP_WIDTH + 1; // 115
export const WALL_Y_MIN = TOWN_ORIGIN_Y - 2; // 66
export const WALL_Y_MAX = TOWN_ORIGIN_Y + TOWN_MAP_HEIGHT + 1; // 82

export const MOAT_OUTER_X_MIN = 77;
export const MOAT_OUTER_X_MAX = 122;
export const MOAT_OUTER_Y_MIN = 59;
export const MOAT_OUTER_Y_MAX = 89;

export const GATE_GUARD_POSITIONS: ReadonlyArray<{ x: number; y: number; name: string; line: string }> = [
  { x: 97, y: 65, name: 'Gate Captain Vane', line: 'Gate Guard: Keep watch beyond the moat, traveler!' },
  { x: 102, y: 65, name: 'Sentry Kael', line: 'Gate Guard: Stay on the bridge—the moat runs deep.' },
];

export interface RegionEntrance {
  id: 'tomb' | 'cave' | 'tower';
  tile: 't' | 'c' | 'w';
  title: string;
  prompt: string;
  mapId: string;
  rx: number;
  ry: number;
  outsideRX: number;
  outsideRY: number;
  outsideFacing: 0 | 1 | 2 | 3;
}

export const REGION_ENTRANCES: readonly RegionEntrance[] = [
  {
    id: 'tomb',
    tile: 't',
    title: 'GRAVEYARD TOMB',
    prompt: 'ENTER THE TOMB? Y/N',
    mapId: EMBERFALL_REGION_CONFIG.tombMapId,
    rx: 99,
    ry: 8,
    outsideRX: 99,
    outsideRY: 9,
    outsideFacing: 2,
  },
  {
    id: 'cave',
    tile: 'c',
    title: 'MOUNTAIN CAVE',
    prompt: 'ENTER THE CAVE? Y/N',
    mapId: EMBERFALL_REGION_CONFIG.caveMapId,
    rx: 178,
    ry: 22,
    outsideRX: 178,
    outsideRY: 23,
    outsideFacing: 2,
  },
  {
    id: 'tower',
    tile: 'w',
    title: 'STONE TOWER',
    prompt: 'ENTER THE TOWER? Y/N',
    mapId: EMBERFALL_REGION_CONFIG.towerMapId,
    rx: 99,
    ry: 115,
    outsideRX: 99,
    outsideRY: 114,
    outsideFacing: 0,
  },
];

export function getEntranceAtRegionPos(rx: number, ry: number): RegionEntrance | null {
  return REGION_ENTRANCES.find((e) => e.rx === rx && e.ry === ry) ?? null;
}

export function getEntranceByMapId(mapId: string): RegionEntrance | null {
  return REGION_ENTRANCES.find((e) => e.mapId === mapId) ?? null;
}

export const REGION_SIGNPOSTS: readonly RegionSignpost[] = [
  { x: 97, y: 57, text: 'N: RVR BRDG  E: S TOWER' },
  { x: 98, y: 52, text: 'W: WHISPER WOODS  N: BRDG' },
  { x: 102, y: 49, text: 'WOOD BRIDGE -> N PLAINS' },
  { x: 101, y: 34, text: 'N: GRAVEYARD  E: CAVE MT' },
  { x: 98, y: 17, text: 'N: NORTH GRAVEYARD & TOMB' },
  { x: 161, y: 34, text: 'N: MOUNTAIN CAVE PATH' },
  { x: 101, y: 111, text: 'S: STONE TOWER' },
  { x: 54, y: 61, text: 'WHISPER WOODS CLEARING' },
  { x: 138, y: 31, text: 'SUNLIT GROVE CLEARING' },
];

export function getSignpostAtRegionPos(rx: number, ry: number): RegionSignpost | null {
  return REGION_SIGNPOSTS.find((s) => s.x === rx && s.y === ry) ?? null;
}

export function getNearbySignpost(rx: number, ry: number): RegionSignpost | null {
  let best: RegionSignpost | null = null;
  let bestDist = Infinity;
  for (const s of REGION_SIGNPOSTS) {
    const dx = Math.abs(rx - s.x);
    const dy = Math.abs(ry - s.y);
    if (dx <= 2 && dy <= 1) {
      const dist = dx + dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = s;
      }
    }
  }
  return best;
}

/**
 * Shared water check used by both movement and spawning.
 */
export function isWater(glyph: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(EMBERFALL_COLOR_TABLE, glyph)) {
    return false;
  }
  return Boolean(EMBERFALL_COLOR_TABLE[glyph]?.water);
}

/**
 * Shared walkability check used by both movement and spawning.
 */
export function isWalkable(glyph: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(EMBERFALL_COLOR_TABLE, glyph)) {
    return false;
  }
  if (isWater(glyph)) {
    return false;
  }
  return Boolean(EMBERFALL_COLOR_TABLE[glyph]?.walkable);
}

export function getRegionTileStyle(glyph: string): { glyph: string; color: CellColor } {
  if (!Object.prototype.hasOwnProperty.call(EMBERFALL_COLOR_TABLE, glyph)) {
    return { glyph: UNKNOWN_TILE_GLYPH, color: UNKNOWN_TILE_COLOR };
  }
  const entry = EMBERFALL_COLOR_TABLE[glyph]!;
  return { glyph: entry.glyph, color: entry.color };
}

export function townToRegionCoords(tx: number, ty: number): { x: number; y: number } {
  return {
    x: TOWN_ORIGIN_X + tx,
    y: TOWN_ORIGIN_Y + ty,
  };
}

export function isInsideEmberfallTown(tx: number, ty: number): boolean {
  return tx >= 0 && tx < TOWN_MAP_WIDTH && ty >= 0 && ty < TOWN_MAP_HEIGHT;
}

export function isInsideTownWalls(rx: number, ry: number): boolean {
  return rx >= WALL_X_MIN && rx <= WALL_X_MAX && ry >= WALL_Y_MIN && ry <= WALL_Y_MAX;
}

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isGateApron(rx: number, ry: number): boolean {
  const gateLeft = TOWN_ORIGIN_X + 12;
  const gateRight = TOWN_ORIGIN_X + 15;
  const gateY = TOWN_ORIGIN_Y;
  return rx >= gateLeft && rx <= gateRight && ry >= gateY - 4 && ry <= gateY - 1;
}

function getRiverBounds(x: number): { topY: number; botY: number } {
  // Flat west-to-east channel across the bridge zone so bridge is strictly perpendicular
  if (x >= 93 && x <= 105) {
    return { topY: BRIDGE_Y_MIN, botY: BRIDGE_Y_MAX }; // width 4
  }
  const distBridge = x < 93 ? 93 - x : x - 105;
  const blend = Math.min(1, distBridge / 14);
  const wave = Math.sin((x - 99) * 0.055) * 3.5 + Math.cos((x - 99) * 0.11) * 1.4;
  const centerY = Math.round(45.5 + wave * blend);
  const widthMod = (Math.floor(x / 7) + Math.abs(Math.round(Math.sin(x * 0.13) * 2))) % 3;
  const width = 3 + widthMod; // always 3, 4, or 5 tiles wide
  const topY = Math.max(10, centerY - Math.floor(width / 2));
  const botY = topY + width - 1;
  return { topY, botY };
}

function paintRoadTile(grid: string[][], rx: number, ry: number): void {
  if (ry < 0 || ry >= EMBERFALL_REGION_HEIGHT || rx < 0 || rx >= EMBERFALL_REGION_WIDTH) return;
  // Tan (':') and Brown ('-') alternating pattern
  grid[ry]![rx] = (rx + ry * 2) % 3 === 0 ? ':' : '-';
}

function paintForestZone(
  grid: string[][],
  rng: () => number,
  cfg: {
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    clearings: ReadonlyArray<{ x: number; y: number; r: number }>;
    pathPoints: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number }>;
  }
): void {
  const forestCells: Array<{ x: number; y: number }> = [];
  const xStart = Math.max(2, cfg.cx - cfg.rx - 2);
  const xEnd = Math.min(EMBERFALL_REGION_WIDTH - 3, cfg.cx + cfg.rx + 2);
  const yStart = Math.max(2, cfg.cy - cfg.ry - 2);
  const yEnd = Math.min(EMBERFALL_REGION_HEIGHT - 3, cfg.cy + cfg.ry + 2);

  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      const nx = (x - cfg.cx) / cfg.rx;
      const ny = (y - cfg.cy) / cfg.ry;
      const edgeNoise = 0.14 * Math.sin(x * 0.25 + y * 0.15) + 0.08 * Math.cos(x * 0.4 - y * 0.3);
      if (nx * nx + ny * ny > 1.0 + edgeNoise) continue;
      // Stay clear of river & fortified town/moat
      const rb = getRiverBounds(x);
      if (y >= rb.topY - 2 && y <= rb.botY + 2) continue;
      if (
        x >= MOAT_OUTER_X_MIN - 2 &&
        x <= MOAT_OUTER_X_MAX + 2 &&
        y >= MOAT_OUTER_Y_MIN - 2 &&
        y <= MOAT_OUTER_Y_MAX + 2
      ) {
        continue;
      }

      forestCells.push({ x, y });

      // Clearings stay open meadow with occasional wildflowers
      const inClearing = cfg.clearings.some((cl) => {
        const dx = x - cl.x;
        const dy = y - cl.y;
        return dx * dx + dy * dy <= cl.r * cl.r;
      });
      if (inClearing) {
        const r = rng();
        grid[y]![x] = r < 0.06 ? '*' : r < 0.18 ? '.' : ' ';
        continue;
      }

      // Clustered tree stands with open spaces between clusters
      const cluster =
        Math.sin(x * 0.29 + cfg.cx * 0.1) * Math.cos(y * 0.31 + cfg.cy * 0.1) +
        0.55 * Math.sin((x - y) * 0.21);
      const r = rng();
      if (cluster > -0.05 && r < 0.68) {
        grid[y]![x] = r < 0.4 ? '&' : '%';
      } else if (r < 0.04) {
        grid[y]![x] = 'O';
      } else if (r < 0.08) {
        grid[y]![x] = '*';
      } else {
        grid[y]![x] = r < 0.22 ? ',' : ' ';
      }
    }
  }

  // Carve 2-tile-wide forest paths between clearings
  for (const seg of cfg.pathPoints) {
    const steps = Math.max(Math.abs(seg.x1 - seg.x0), Math.abs(seg.y1 - seg.y0));
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const px = Math.round(seg.x0 + (seg.x1 - seg.x0) * t);
      const py = Math.round(seg.y0 + (seg.y1 - seg.y0) * t);
      for (let oy = 0; oy <= 1; oy++) {
        for (let ox = 0; ox <= 1; ox++) {
          paintRoadTile(grid, px + ox, py + oy);
        }
      }
    }
  }

  // Guarantee at least 35% of forest cells remain open/walkable (>= 30% open requirement)
  let openCount = 0;
  for (const c of forestCells) {
    if (isWalkable(grid[c.y]![c.x]!)) openCount++;
  }
  const minOpen = Math.ceil(forestCells.length * 0.35);
  for (let i = 0; i < forestCells.length && openCount < minOpen; i++) {
    const c = forestCells[(i * 17) % forestCells.length]!;
    const ch = grid[c.y]![c.x]!;
    if (!isWalkable(ch) && !isWater(ch)) {
      grid[c.y]![c.x] = i % 5 === 0 ? '.' : ' ';
      openCount++;
    }
  }
}

function buildEmberfallRegionRows(): readonly string[] {
  const rng = createSeededRng(EMBERFALL_REGION_CONFIG.seed);
  const grid: string[][] = new Array<string[]>(EMBERFALL_REGION_HEIGHT);

  const groundChars = ['.', ',', "'"] as const;
  const { groundDensity, treeChance, rockChance, flowerChance } = EMBERFALL_REGION_CONFIG;

  for (let y = 0; y < EMBERFALL_REGION_HEIGHT; y++) {
    const row = new Array<string>(EMBERFALL_REGION_WIDTH);
    for (let x = 0; x < EMBERFALL_REGION_WIDTH; x++) {
      const r = rng();
      if (isGateApron(x, y)) {
        // Keep approach outside North Stone Gate open walkable grass
        row[x] = r < groundDensity ? groundChars[Math.floor(rng() * groundChars.length)]! : ' ';
      } else if (r < treeChance) {
        row[x] = rng() < 0.58 ? '&' : '%';
      } else if (r < treeChance + rockChance) {
        row[x] = 'O';
      } else if (r < treeChance + rockChance + flowerChance) {
        row[x] = '*';
      } else if (r < treeChance + rockChance + flowerChance + groundDensity) {
        row[x] = groundChars[Math.floor(rng() * groundChars.length)]!;
      } else {
        row[x] = ' ';
      }
    }
    grid[y] = row;
  }

  // Two distinct forests with clustered stands, >=30% open, paths & clearings
  paintForestZone(grid, rng, {
    cx: 52,
    cy: 68,
    rx: 21,
    ry: 16,
    clearings: [
      { x: 52, y: 60, r: 4 },
      { x: 43, y: 74, r: 4 },
    ],
    pathPoints: [
      { x0: 52, y0: 54, x1: 52, y1: 60 },
      { x0: 52, y0: 60, x1: 43, y1: 73 },
      { x0: 43, y0: 74, x1: 62, y1: 75 },
    ],
  });

  paintForestZone(grid, rng, {
    cx: 138,
    cy: 23,
    rx: 20,
    ry: 12,
    clearings: [
      { x: 138, y: 31, r: 4 },
      { x: 129, y: 19, r: 4 },
    ],
    pathPoints: [
      { x0: 118, y0: 32, x1: 138, y1: 31 },
      { x0: 138, y0: 30, x1: 129, y1: 19 },
      { x0: 129, y0: 19, x1: 152, y1: 21 },
    ],
  });

  // River crossing west-to-east north of town (3-5 tiles wide)
  for (let x = 0; x < EMBERFALL_REGION_WIDTH; x++) {
    const { topY, botY } = getRiverBounds(x);
    for (let y = topY; y <= botY; y++) {
      grid[y]![x] = '~';
    }
  }

  // Land on both ends of the river bridge (y=41..43 and y=48..50, x=95..103)
  for (let x = 95; x <= 103; x++) {
    for (let y = 41; y <= 43; y++) {
      if (!isWalkable(grid[y]![x]!)) grid[y]![x] = ' ';
    }
    for (let y = 48; y <= 50; y++) {
      if (!isWalkable(grid[y]![x]!)) grid[y]![x] = ' ';
    }
  }

  // Inner land berm around the fortified town & corner towers (81..118, 63..85), symmetric around x=99.5
  for (let y = 63; y <= 85; y++) {
    for (let x = 81; x <= 118; x++) {
      const symX = Math.min(x, 199 - x);
      grid[y]![x] = (symX + y) % 5 === 0 ? '.' : ' ';
    }
  }

  // 4-tile-wide blue water moat ('≈', non-walkable) enclosing the town & berm
  for (let y = MOAT_OUTER_Y_MIN; y <= MOAT_OUTER_Y_MAX; y++) {
    for (let x = MOAT_OUTER_X_MIN; x <= MOAT_OUTER_X_MAX; x++) {
      if (x >= 81 && x <= 118 && y >= 63 && y <= 85) continue;
      grid[y]![x] = '≈';
    }
  }

  // Land just north of the moat bridge (x=95..103, y=56..58)
  for (let y = 56; y <= 58; y++) {
    for (let x = 95; x <= 103; x++) {
      if (!isWalkable(grid[y]![x]!)) grid[y]![x] = ' ';
    }
  }

  // 2-tile-wide tan & brown roads connecting Town Gate -> Moat Bridge -> River Bridge -> Graveyard / Mountain / Tower
  // 1) Approach across inner berm from town gate (y=65..63)
  for (let y = 63; y <= 65; y++) {
    paintRoadTile(grid, 99, y);
    paintRoadTile(grid, 100, y);
  }
  // 2) Main N-S road between moat bridge (y=58) and river bridge (y=48)
  for (let y = 48; y <= 58; y++) {
    paintRoadTile(grid, 99, y);
    paintRoadTile(grid, 100, y);
  }
  // 3) Main N-S road north of river into the Graveyard (y=43 northward to y=9)
  for (let y = 9; y <= 43; y++) {
    paintRoadTile(grid, 99, y);
    paintRoadTile(grid, 100, y);
  }
  // 4) West branch road (2 tiles wide, y=53..54) from Main Road west to Whispering Woods
  for (let x = 52; x <= 98; x++) {
    paintRoadTile(grid, x, 53);
    paintRoadTile(grid, x, 54);
  }
  for (let y = 55; y <= 60; y++) {
    paintRoadTile(grid, 52, y);
    paintRoadTile(grid, 53, y);
  }
  // 5) East branch road (2 tiles wide, y=32..33) through Sunlit Grove toward the Mountain
  for (let x = 101; x <= 178; x++) {
    paintRoadTile(grid, x, 32);
    paintRoadTile(grid, x, 33);
  }
  // 6) South branch road (2 tiles wide) skirting east around the moat down to the South Tower
  for (let x = 101; x <= 127; x++) {
    paintRoadTile(grid, x, 56);
    paintRoadTile(grid, x, 57);
  }
  for (let y = 58; y <= 113; y++) {
    paintRoadTile(grid, 126, y);
    paintRoadTile(grid, 127, y);
  }
  for (let x = 99; x <= 125; x++) {
    paintRoadTile(grid, x, 112);
    paintRoadTile(grid, x, 113);
  }
  paintRoadTile(grid, 99, 114);
  paintRoadTile(grid, 100, 114);

  // ONE wood bridge over the RIVER (4 tiles wide deck 98..101, railings 97 & 102, stone pillars H)
  for (let y = BRIDGE_Y_MIN; y <= BRIDGE_Y_MAX; y++) {
    grid[y]![BRIDGE_RAIL_LEFT_X] = '|';
    for (let x = BRIDGE_X_MIN; x <= BRIDGE_X_MAX; x++) {
      grid[y]![x] = '=';
    }
    grid[y]![BRIDGE_RAIL_RIGHT_X] = '|';
  }
  grid[BRIDGE_Y_MIN - 1]![BRIDGE_RAIL_LEFT_X] = 'H';
  grid[BRIDGE_Y_MIN - 1]![BRIDGE_RAIL_RIGHT_X] = 'H';
  grid[BRIDGE_Y_MAX + 1]![BRIDGE_RAIL_LEFT_X] = 'H';
  grid[BRIDGE_Y_MAX + 1]![BRIDGE_RAIL_RIGHT_X] = 'H';
  grid[BRIDGE_Y_MIN - 1]![BRIDGE_X_MIN] = ' ';
  grid[BRIDGE_Y_MIN - 1]![BRIDGE_X_MAX] = ' ';
  grid[BRIDGE_Y_MAX + 1]![BRIDGE_X_MIN] = ' ';
  grid[BRIDGE_Y_MAX + 1]![BRIDGE_X_MAX] = ' ';
  paintRoadTile(grid, 99, BRIDGE_Y_MIN - 1);
  paintRoadTile(grid, 100, BRIDGE_Y_MIN - 1);
  paintRoadTile(grid, 99, BRIDGE_Y_MAX + 1);
  paintRoadTile(grid, 100, BRIDGE_Y_MAX + 1);

  // ONE wood bridge over the MOAT in front of the gate (perpendicular to water, 4 tiles wide, railings, land on both ends)
  for (let y = MOAT_BRIDGE_Y_MIN; y <= MOAT_BRIDGE_Y_MAX; y++) {
    grid[y]![BRIDGE_RAIL_LEFT_X] = '|';
    for (let x = BRIDGE_X_MIN; x <= BRIDGE_X_MAX; x++) {
      grid[y]![x] = '=';
    }
    grid[y]![BRIDGE_RAIL_RIGHT_X] = '|';
  }
  grid[MOAT_BRIDGE_Y_MIN - 1]![BRIDGE_RAIL_LEFT_X] = 'H';
  grid[MOAT_BRIDGE_Y_MIN - 1]![BRIDGE_RAIL_RIGHT_X] = 'H';
  grid[MOAT_BRIDGE_Y_MAX + 1]![BRIDGE_RAIL_LEFT_X] = 'H';
  grid[MOAT_BRIDGE_Y_MAX + 1]![BRIDGE_RAIL_RIGHT_X] = 'H';
  grid[MOAT_BRIDGE_Y_MIN - 1]![BRIDGE_X_MIN] = ' ';
  grid[MOAT_BRIDGE_Y_MIN - 1]![BRIDGE_X_MAX] = ' ';
  grid[MOAT_BRIDGE_Y_MAX + 1]![BRIDGE_X_MIN] = ' ';
  grid[MOAT_BRIDGE_Y_MAX + 1]![BRIDGE_X_MAX] = ' ';
  paintRoadTile(grid, 99, MOAT_BRIDGE_Y_MIN - 1);
  paintRoadTile(grid, 100, MOAT_BRIDGE_Y_MIN - 1);
  paintRoadTile(grid, 99, MOAT_BRIDGE_Y_MAX + 1);
  paintRoadTile(grid, 100, MOAT_BRIDGE_Y_MAX + 1);

  // 3-tile-thick stone wall (# and X in two greys) enclosing the town
  for (let y = WALL_Y_MIN; y <= WALL_Y_MAX; y++) {
    for (let x = WALL_X_MIN; x <= WALL_X_MAX; x++) {
      const insideTownInterior =
        x > TOWN_ORIGIN_X &&
        x < TOWN_ORIGIN_X + TOWN_MAP_WIDTH - 1 &&
        y > TOWN_ORIGIN_Y &&
        y < TOWN_ORIGIN_Y + TOWN_MAP_HEIGHT - 1;
      if (!insideTownInterior) {
        grid[y]![x] = (x + y) % 2 === 0 ? '#' : 'X';
      }
    }
  }

  // Four 5x5 corner towers (# and X in two greys)
  const towerCorners: ReadonlyArray<{ x0: number; y0: number }> = [
    { x0: 82, y0: 64 }, // NW 5x5
    { x0: 113, y0: 64 }, // NE 5x5
    { x0: 82, y0: 80 }, // SW 5x5
    { x0: 113, y0: 80 }, // SE 5x5
  ];
  for (const tc of towerCorners) {
    for (let dy = 0; dy < 5; dy++) {
      for (let dx = 0; dx < 5; dx++) {
        const tx = tc.x0 + dx;
        const ty = tc.y0 + dy;
        grid[ty]![tx] = (tx + ty) % 2 === 0 ? '#' : 'X';
      }
    }
  }

  // ONE gate through the 3-tile north wall aligned with Emberfall's Stone Gate (x=99..100, y=66..68)
  for (let y = WALL_Y_MIN; y <= TOWN_ORIGIN_Y; y++) {
    grid[y]![99] = '^';
    grid[y]![100] = '^';
  }

  // Guards stationed at the north gate
  for (const gd of GATE_GUARD_POSITIONS) {
    grid[gd.y]![gd.x] = 'g';
  }

  // GRAVEYARD on the north edge (x=85..113, y=2..15): fence, tombstones †, dead trees Y, 7x5 tomb with dark door
  for (let y = 3; y <= 14; y++) {
    for (let x = 86; x <= 112; x++) {
      grid[y]![x] = (x + y) % 6 === 0 ? '.' : ' ';
    }
  }
  for (let x = 85; x <= 113; x++) {
    grid[2]![x] = x === 85 || x === 113 ? '+' : '─';
    if (x !== 99 && x !== 100) {
      grid[15]![x] = x === 85 || x === 113 || x === 98 || x === 101 ? '+' : '─';
    }
  }
  for (let y = 3; y <= 14; y++) {
    grid[y]![85] = '│';
    grid[y]![113] = '│';
  }
  // Path inside graveyard from south gate up to Tomb door
  for (let y = 9; y <= 15; y++) {
    paintRoadTile(grid, 99, y);
    paintRoadTile(grid, 100, y);
  }
  // Tidy rows of tombstones (†) and dead trees (Y)
  for (const gx of [88, 90, 92, 94, 104, 106, 108, 110]) {
    for (const gy of [5, 8, 11, 13]) {
      grid[gy]![gx] = '†';
    }
  }
  for (const [dx, dy] of [
    [87, 4],
    [93, 12],
    [105, 4],
    [111, 11],
    [89, 10],
    [109, 7],
    [95, 13],
    [103, 13],
  ] as const) {
    grid[dy]![dx] = 'Y';
  }
  // 7x5 stone Tomb (x=96..102, y=4..8) with dark door 't' at (99, 8)
  for (let y = 4; y <= 8; y++) {
    for (let x = 96; x <= 102; x++) {
      grid[y]![x] = (x + y) % 2 === 0 ? '#' : 'X';
    }
  }
  grid[8]![99] = 't';

  // MOUNTAIN in top-right corner (x=162..199, y=0..38): / \ A M ^ in greys, white snow caps, path, cave mouth + torches
  const mountainPeaks: ReadonlyArray<{ px: number; py: number; halfBase: number; snowRows: number }> = [
    { px: 178, py: 2, halfBase: 19, snowRows: 7 },
    { px: 191, py: 4, halfBase: 16, snowRows: 7 },
    { px: 169, py: 8, halfBase: 13, snowRows: 5 },
  ];
  for (let y = 0; y <= 38; y++) {
    for (let x = 162; x <= 199; x++) {
      let bestDepth = -1;
      let bestOffset = 0;
      let bestPeak: (typeof mountainPeaks)[number] | null = null;
      for (const pk of mountainPeaks) {
        const dy = y - pk.py;
        if (dy < 0 || dy > pk.halfBase + 10) continue;
        const maxSpan = Math.min(pk.halfBase, Math.round(dy * 0.9 + 1));
        const dx = x - pk.px;
        if (Math.abs(dx) <= maxSpan) {
          const depth = maxSpan - Math.abs(dx);
          if (depth > bestDepth) {
            bestDepth = depth;
            bestOffset = dx;
            bestPeak = pk;
          }
        }
      }
      if (!bestPeak || bestDepth < 0) continue;
      const dy = y - bestPeak.py;
      const isSnow = dy <= bestPeak.snowRows;
      if (bestDepth === 0) {
        grid[y]![x] = bestOffset < 0 ? '/' : bestOffset > 0 ? '\\' : isSnow ? 'S' : 'p';
      } else if (isSnow) {
        grid[y]![x] = dy <= 2 ? 'S' : (x + y) % 2 === 0 ? 's' : 'a';
      } else {
        const mod = (x * 3 + y * 5) % 5;
        grid[y]![x] = mod === 0 ? 'p' : mod === 1 ? 'm' : mod === 2 ? 'M' : bestOffset < 0 ? '/' : '\\';
      }
    }
  }
  // Carve mountain approach path & clearing up to Cave Mouth (178, 22)
  for (let x = 161; x <= 178; x++) {
    paintRoadTile(grid, x, 32);
    paintRoadTile(grid, x, 33);
  }
  for (let y = 23; y <= 32; y++) {
    paintRoadTile(grid, 177, y);
    paintRoadTile(grid, 178, y);
    paintRoadTile(grid, 179, y);
  }
  for (let y = 24; y <= 26; y++) {
    for (let x = 175; x <= 181; x++) {
      grid[y]![x] = (x + y) % 2 === 0 ? ':' : '-';
    }
  }
  // Cave cliff surround, dark Cave Mouth 'c' at (178, 22), and two flanking torches 'f'
  for (let y = 19; y <= 22; y++) {
    for (let x = 175; x <= 181; x++) {
      grid[y]![x] = (x + y) % 2 === 0 ? '#' : 'X';
    }
  }
  grid[22]![178] = 'c';
  grid[23]![177] = 'f';
  grid[23]![179] = 'f';

  // TOWER in the south (x=95..103, y=115..123): 9x9 stone block, crenellations, dark door 'w', two torches 'f'
  for (let y = 111; y <= 125; y++) {
    for (let x = 93; x <= 105; x++) {
      if (!isWalkable(grid[y]![x]!)) grid[y]![x] = ' ';
    }
  }
  paintRoadTile(grid, 99, 113);
  paintRoadTile(grid, 100, 113);
  paintRoadTile(grid, 99, 114);
  paintRoadTile(grid, 100, 114);
  for (let y = 115; y <= 123; y++) {
    for (let x = 95; x <= 103; x++) {
      grid[y]![x] = (x + y) % 2 === 0 ? '#' : 'X';
    }
  }
  grid[115]![99] = 'w';
  grid[114]![98] = 'f';
  grid[114]![100] = 'f';

  // Place roadside signposts (never blocking the 2-tile-wide road)
  for (const s of REGION_SIGNPOSTS) {
    grid[s.y]![s.x] = 'T';
  }

  // Stamp unchanged Emberfall Town layout right in the center
  for (let ty = 0; ty < TOWN_MAP_HEIGHT; ty++) {
    const townRow = TOWN_MAP_ROWS[ty]!;
    const ry = TOWN_ORIGIN_Y + ty;
    for (let tx = 0; tx < TOWN_MAP_WIDTH; tx++) {
      const rx = TOWN_ORIGIN_X + tx;
      grid[ry]![rx] = townRow[tx]!;
    }
  }

  // Validate portal pad spawn via the shared walkable/water check
  const portalCell = grid[TOWN_PORTAL_REGION_POS.y]![TOWN_PORTAL_REGION_POS.x]!;
  if (!isWalkable(portalCell)) {
    grid[TOWN_PORTAL_REGION_POS.y]![TOWN_PORTAL_REGION_POS.x] = 'P';
  }

  return grid.map((row) => row.join(''));
}

export const EMBERFALL_REGION_ROWS: readonly string[] = buildEmberfallRegionRows();

export interface RegionConnectivityReport {
  allEntrancesReachable: boolean;
  townSealedExceptNorthGate: boolean;
  unreachableEntrances: string[];
  escapedOutsideTiles: number;
}

export function validateEmberfallRegionConnectivity(
  rows: readonly string[] = EMBERFALL_REGION_ROWS
): RegionConnectivityReport {
  const w = EMBERFALL_REGION_WIDTH;
  const h = EMBERFALL_REGION_HEIGHT;
  const dirs = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ] as const;

  const runBfs = (blockNorthGate: boolean): Uint8Array => {
    const seen = new Uint8Array(w * h);
    const qx: number[] = [TOWN_PORTAL_REGION_POS.x];
    const qy: number[] = [TOWN_PORTAL_REGION_POS.y];
    seen[TOWN_PORTAL_REGION_POS.y * w + TOWN_PORTAL_REGION_POS.x] = 1;
    let head = 0;
    while (head < qx.length) {
      const cx = qx[head]!;
      const cy = qy[head]!;
      head++;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const idx = ny * w + nx;
        if (seen[idx]) continue;
        if (
          blockNorthGate &&
          nx >= 99 &&
          nx <= 100 &&
          ny >= WALL_Y_MIN &&
          ny <= TOWN_ORIGIN_Y
        ) {
          continue;
        }
        if (!isWalkable(rows[ny]![nx]!)) continue;
        seen[idx] = 1;
        qx.push(nx);
        qy.push(ny);
      }
    }
    return seen;
  };

  // 1) All entrances reachable from Town Portal Pad
  const openReach = runBfs(false);
  const unreachableEntrances: string[] = [];
  for (const ent of REGION_ENTRANCES) {
    if (!openReach[ent.ry * w + ent.rx]) {
      unreachableEntrances.push(`${ent.id}@(${ent.rx},${ent.ry})`);
    }
  }
  const allEntrancesReachable = unreachableEntrances.length === 0;

  // 2) Town is sealed except for the North Gate
  const sealedReach = runBfs(true);
  let escapedOutsideTiles = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (sealedReach[y * w + x] && !isInsideTownWalls(x, y)) {
        escapedOutsideTiles++;
      }
    }
  }
  const townSealedExceptNorthGate = escapedOutsideTiles === 0;

  if (!allEntrancesReachable || !townSealedExceptNorthGate) {
    throw new Error(
      `EMBERFALL_REGION connectivity check failed: unreachable=[${unreachableEntrances.join(', ')}], escapedOutside=${escapedOutsideTiles}`
    );
  }

  return {
    allEntrancesReachable,
    townSealedExceptNorthGate,
    unreachableEntrances,
    escapedOutsideTiles,
  };
}

// Load-time flood-fill verification
export const EMBERFALL_REGION_VALIDATION: RegionConnectivityReport =
  validateEmberfallRegionConnectivity(EMBERFALL_REGION_ROWS);

export function getRegionTileAt(rx: number, ry: number): string {
  if (ry < 0 || ry >= EMBERFALL_REGION_HEIGHT || rx < 0 || rx >= EMBERFALL_REGION_WIDTH) {
    return '#';
  }
  return EMBERFALL_REGION_ROWS[ry]![rx]!;
}

export function getTownOrRegionTileAt(tx: number, ty: number): string {
  const { x, y } = townToRegionCoords(tx, ty);
  return getRegionTileAt(x, y);
}

export function canSpawnAtRegionPos(rx: number, ry: number): boolean {
  if (ry < 0 || ry >= EMBERFALL_REGION_HEIGHT || rx < 0 || rx >= EMBERFALL_REGION_WIDTH) {
    return false;
  }
  if (isInsideTownWalls(rx, ry)) {
    return false;
  }
  return isWalkable(getRegionTileAt(rx, ry));
}

export type OverworldZoneId =
  | 'plains'
  | 'forest'
  | 'riverside'
  | 'graveyard'
  | 'foothills'
  | 'tower_grounds';

export const OVERWORLD_ZONE_ROSTERS: Readonly<Record<OverworldZoneId, readonly string[]>> = {
  plains: ['rat', 'green_slime', 'crow', 'wild_dog'],
  forest: ['wolf', 'boar', 'forest_spider', 'goblin_scout'],
  riverside: ['giant_frog', 'river_crab'],
  graveyard: ['skeleton', 'zombie', 'ghoul'],
  foothills: ['rock_lizard', 'mountain_goblin', 'cave_bat'],
  tower_grounds: ['shade_wisp', 'scarecrow', 'dark_acolyte'],
};

export interface OverworldMonsterInstance {
  uid: string;
  templateId: string;
  def: MonsterDef;
  zone: OverworldZoneId;
  homeX: number;
  homeY: number;
  rx: number;
  ry: number;
  hp: number;
  maxHp: number;
  awake: boolean;
  turnCounter: number;
  dead: boolean;
  deadAt: number;
}

export function isOnBridgeOrApproach(rx: number, ry: number): boolean {
  const tile = getRegionTileAt(rx, ry);
  if (tile === '=') return true;
  if (rx >= BRIDGE_RAIL_LEFT_X && rx <= BRIDGE_RAIL_RIGHT_X) {
    if (ry >= BRIDGE_Y_MIN - 1 && ry <= BRIDGE_Y_MAX + 1) return true;
    if (ry >= MOAT_BRIDGE_Y_MIN - 1 && ry <= MOAT_BRIDGE_Y_MAX + 1) return true;
  }
  return false;
}

export function isNearTownGate(
  rx: number,
  ry: number,
  radius = OVERWORLD_MONSTER_CONFIG.gateNoSpawnRadius
): boolean {
  const gateMinX = 99;
  const gateMaxX = 100;
  const gateMinY = WALL_Y_MIN; // 66
  const gateMaxY = TOWN_ORIGIN_Y; // 68
  return (
    rx >= gateMinX - radius &&
    rx <= gateMaxX + radius &&
    ry >= gateMinY - radius &&
    ry <= gateMaxY + radius
  );
}

export function isBlockedOverworldFeature(tile: string): boolean {
  return (
    tile === '^' ||
    tile === 't' ||
    tile === 'c' ||
    tile === 'w' ||
    tile === 'B' ||
    tile === 'A' ||
    tile === 'G' ||
    tile === 'I' ||
    tile === 'P'
  );
}

export function canOverworldMonsterStepTo(rx: number, ry: number): boolean {
  if (!canSpawnAtRegionPos(rx, ry)) return false;
  const tile = getRegionTileAt(rx, ry);
  if (isBlockedOverworldFeature(tile)) return false;
  if (tile === '=') return false;
  return true;
}

export function isNearEmberfallCity(
  rx: number,
  ry: number,
  buffer = OVERWORLD_MONSTER_CONFIG.cityNoSpawnBuffer
): boolean {
  return (
    rx >= MOAT_OUTER_X_MIN - buffer &&
    rx <= MOAT_OUTER_X_MAX + buffer &&
    ry >= MOAT_OUTER_Y_MIN - buffer &&
    ry <= MOAT_OUTER_Y_MAX + buffer
  );
}

export function canSpawnOverworldMonsterAt(rx: number, ry: number): boolean {
  if (!canOverworldMonsterStepTo(rx, ry)) return false;
  if (isOnBridgeOrApproach(rx, ry)) return false;
  if (isNearTownGate(rx, ry)) return false;
  if (isNearEmberfallCity(rx, ry)) return false;
  return true;
}

export function getOverworldZoneAt(rx: number, ry: number): OverworldZoneId {
  if (rx >= 86 && rx <= 112 && ry >= 3 && ry <= 14) {
    return 'graveyard';
  }
  if (rx >= 152 && ry <= 42) {
    return 'foothills';
  }
  if (rx >= 76 && rx <= 122 && ry >= 100 && ry <= 134) {
    return 'tower_grounds';
  }
  const rb = getRiverBounds(rx);
  if (ry >= rb.topY - 4 && ry <= rb.botY + 4) {
    return 'riverside';
  }
  const wDx = (rx - 52) / 21;
  const wDy = (ry - 68) / 16;
  const sDx = (rx - 138) / 20;
  const sDy = (ry - 23) / 12;
  if (wDx * wDx + wDy * wDy <= 1.05 || sDx * sDx + sDy * sDy <= 1.05) {
    return 'forest';
  }
  return 'plains';
}

export function isForestSlowAt(rx: number, ry: number): boolean {
  const tile = getRegionTileAt(rx, ry);
  if (tile === '&' || tile === '%') {
    return true;
  }
  return getOverworldZoneAt(rx, ry) === 'forest' && tile !== ':' && tile !== '-' && tile !== '=';
}

export interface QuestHabitatInfo {
  label: string;
  shortLabel: string;
  primaryHotspot: { rx: number; ry: number; count: number } | null;
  hotspots: ReadonlyArray<{ rx: number; ry: number; count: number }>;
  entrance?: RegionEntrance;
}

function zoneSubBucket(m: OverworldMonsterInstance): {
  key: string;
  short: string;
  full: string;
} {
  if (m.zone === 'forest') {
    return m.rx < 100
      ? { key: 'whisper_woods', short: 'WHISPER WOODS (W)', full: 'Whispering Woods (W)' }
      : { key: 'sunlit_grove', short: 'SUNLIT GROVE (NE)', full: 'Sunlit Grove (NE)' };
  }
  switch (m.zone) {
    case 'plains':
      return { key: 'plains', short: 'EMBERFALL PLAINS', full: 'Emberfall Plains' };
    case 'riverside':
      return { key: 'riverside', short: 'RIVERBANKS', full: 'Emberfall Riverbanks' };
    case 'graveyard':
      return { key: 'graveyard', short: 'N. GRAVEYARD (N)', full: 'North Graveyard (N)' };
    case 'foothills':
      return { key: 'foothills', short: 'NE FOOTHILLS', full: 'NE Mountain Foothills' };
    case 'tower_grounds':
      return { key: 'tower_grounds', short: 'S. TOWER YARD (S)', full: 'South Tower Yard (S)' };
  }
}

export function getQuestHabitatInfo(
  monsters: readonly OverworldMonsterInstance[],
  quest: QuestDef
): QuestHabitatInfo {
  if (quest.mapId !== 'emberfall_region') {
    const mapCfg = MAPS_CONFIG.find((m) => m.id === quest.mapId);
    const mapName = mapCfg?.name ?? quest.mapId.toUpperCase();
    const ent = REGION_ENTRANCES.find((e) => e.mapId === quest.mapId);
    const entShort = ent ? ent.title.split(' ')[0]!.toUpperCase() : '[M] GATE';
    const hotspots = ent ? [{ rx: ent.rx, ry: ent.ry, count: 1 }] : [];
    if (quest.kind === 'boss') {
      return {
        label: ent
          ? `LOCATED: ${mapName} FL.3 (enter ${ent.title})`
          : `LOCATED: ${mapName} FL.3 ([M] Gate)`,
        shortLabel: `${mapName} FL.3 (${entShort})`,
        primaryHotspot: hotspots[0] ?? null,
        hotspots,
        entrance: ent,
      };
    }
    return {
      label: ent
        ? `MOST FOUND: ${mapName} FL.1-3 (enter ${ent.title})`
        : `MOST FOUND: ${mapName} FL.1-3 ([M] Gate)`,
      shortLabel: `${mapName} FL.1-3 (${entShort})`,
      primaryHotspot: hotspots[0] ?? null,
      hotspots,
      entrance: ent,
    };
  }

  if (quest.kind === 'explore') {
    const spots = REGION_ENTRANCES.map((e) => ({ rx: e.rx, ry: e.ry, count: 1 }));
    return {
      label: 'LOCATED: Tomb (N), Cave (NE), Tower (S)',
      shortLabel: 'TOMB(N) CAVE(NE) TWR(S)',
      primaryHotspot: spots[0] ?? null,
      hotspots: spots,
    };
  }

  if (quest.kind === 'collect' && quest.targetId.includes('herb')) {
    const spots = [
      { rx: 105, ry: 34, count: 3 },
      { rx: 64, ry: 24, count: 3 },
    ];
    return {
      label: 'MOST FOUND: Wildflowers (*) across Emberfall Plains',
      shortLabel: 'PLAINS FLOWERS (*)',
      primaryHotspot: spots[0]!,
      hotspots: spots,
    };
  }

  const targetTemplate = quest.targetId.includes('pelt') ? 'wolf' : quest.targetId;
  const aliveMatches = monsters.filter(
    (m) => m.templateId === targetTemplate && !m.dead && m.hp > 0
  );
  const pool =
    aliveMatches.length > 0
      ? aliveMatches
      : monsters.filter((m) => m.templateId === targetTemplate);

  if (pool.length > 0) {
    const buckets = new Map<
      string,
      { short: string; full: string; items: OverworldMonsterInstance[] }
    >();
    for (const m of pool) {
      const b = zoneSubBucket(m);
      const existing = buckets.get(b.key);
      if (existing) {
        existing.items.push(m);
      } else {
        buckets.set(b.key, { short: b.short, full: b.full, items: [m] });
      }
    }

    const sortedBuckets = Array.from(buckets.values()).sort(
      (a, b) => b.items.length - a.items.length
    );

    // Within each bucket, pick the densest pack home coordinate as its hotspot
    const hotspots = sortedBuckets.map((b) => {
      const homeCounts = new Map<string, { rx: number; ry: number; count: number }>();
      for (const m of b.items) {
        const key = `${m.homeX},${m.homeY}`;
        const cur = homeCounts.get(key);
        if (cur) {
          cur.count++;
        } else {
          homeCounts.set(key, { rx: m.rx, ry: m.ry, count: 1 });
        }
      }
      const bestHome = Array.from(homeCounts.values()).sort((a, c) => c.count - a.count)[0]!;
      return { rx: bestHome.rx, ry: bestHome.ry, count: b.items.length };
    });

    const top = sortedBuckets[0]!;
    const second = sortedBuckets[1];
    const shortLabel = second && second.items.length >= Math.max(2, top.items.length - 1)
      ? `${top.short} / ${second.short}`
      : top.short;

    return {
      label: `MOST FOUND: ${top.full}`,
      shortLabel,
      primaryHotspot: hotspots[0] ?? null,
      hotspots,
    };
  }

  // Fallback to zone rosters if no spawned instance exists
  for (const [zone, roster] of Object.entries(OVERWORLD_ZONE_ROSTERS) as Array<
    [OverworldZoneId, readonly string[]]
  >) {
    if (roster.includes(targetTemplate)) {
      const fallbackPos: Record<OverworldZoneId, { rx: number; ry: number; short: string; full: string }> = {
        plains: { rx: 105, ry: 34, short: 'EMBERFALL PLAINS', full: 'Emberfall Plains' },
        forest: { rx: 52, ry: 60, short: 'WHISPER WOODS (W)', full: 'Whispering Woods (W)' },
        riverside: { rx: 82, ry: 40, short: 'RIVERBANKS', full: 'Emberfall Riverbanks' },
        graveyard: { rx: 99, ry: 10, short: 'N. GRAVEYARD (N)', full: 'North Graveyard (N)' },
        foothills: { rx: 168, ry: 30, short: 'NE FOOTHILLS', full: 'NE Mountain Foothills' },
        tower_grounds: { rx: 99, ry: 118, short: 'S. TOWER YARD (S)', full: 'South Tower Yard (S)' },
      };
      const fb = fallbackPos[zone];
      return {
        label: `MOST FOUND: ${fb.full}`,
        shortLabel: fb.short,
        primaryHotspot: { rx: fb.rx, ry: fb.ry, count: 1 },
        hotspots: [{ rx: fb.rx, ry: fb.ry, count: 1 }],
      };
    }
  }

  return {
    label: 'MOST FOUND: Emberfall Region',
    shortLabel: 'EMBERFALL REGION',
    primaryHotspot: null,
    hotspots: [],
  };
}

export function buildOverworldMonsterFromTemplate(
  uid: string,
  templateId: string,
  zone: OverworldZoneId,
  homeX: number,
  homeY: number,
  rx: number,
  ry: number
): OverworldMonsterInstance {
  const def = MONSTER_TEMPLATES[templateId] ?? MONSTER_TEMPLATES.rat!;
  return {
    uid,
    templateId: def.id,
    def,
    zone,
    homeX,
    homeY,
    rx,
    ry,
    hp: def.hp,
    maxHp: def.hp,
    awake: false,
    turnCounter: 0,
    dead: false,
    deadAt: 0,
  };
}

export function getOverworldZoneTier(zone: OverworldZoneId): number {
  switch (zone) {
    case 'plains':
      return 1.0;
    case 'riverside':
      return 1.15;
    case 'forest':
      return 1.3;
    case 'graveyard':
      return 1.45;
    case 'foothills':
      return 1.6;
    case 'tower_grounds':
      return 1.8;
  }
}

export function generateInitialOverworldMonsterPacks(): OverworldMonsterInstance[] {
  const rng = createSeededRng((EMBERFALL_REGION_CONFIG.seed ^ 0x9e3779b9) >>> 0);
  const monsters: OverworldMonsterInstance[] = [];
  const occupied = new Set<string>();
  const packHomes: Array<{ x: number; y: number }> = [];
  let uidCounter = 1;

  const trySpawnPackAt = (
    anchorX: number,
    anchorY: number,
    expectedZone?: OverworldZoneId,
    forcedCount?: number,
    minSpacing = 8,
    leadTemplateId?: string
  ): void => {
    if (
      packHomes.some(
        (h) => Math.hypot(h.x - anchorX, h.y - anchorY) < minSpacing
      )
    ) {
      return;
    }

    // Find valid home tile near anchor
    let homeX = -1;
    let homeY = -1;
    for (let rad = 0; rad <= 5 && homeX < 0; rad++) {
      for (let dy = -rad; dy <= rad && homeX < 0; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const cx = anchorX + dx;
          const cy = anchorY + dy;
          if (!canSpawnOverworldMonsterAt(cx, cy)) continue;
          if (expectedZone && getOverworldZoneAt(cx, cy) !== expectedZone) continue;
          if (occupied.has(`${cx},${cy}`)) continue;
          homeX = cx;
          homeY = cy;
          break;
        }
      }
    }
    if (homeX < 0 || homeY < 0) return;

    packHomes.push({ x: homeX, y: homeY });
    const zone = expectedZone ?? getOverworldZoneAt(homeX, homeY);
    const roster = OVERWORLD_ZONE_ROSTERS[zone];
    const roll = rng();
    const packSize = forcedCount ?? (roll < 0.35 ? 2 : roll < 0.8 ? 3 : 4); // 2-4 monsters per pack

    let placed = 0;
    for (let rad = 0; rad <= 2 && placed < packSize; rad++) {
      for (let dy = -rad; dy <= rad && placed < packSize; dy++) {
        for (let dx = -rad; dx <= rad && placed < packSize; dx++) {
          const sx = homeX + dx;
          const sy = homeY + dy;
          const key = `${sx},${sy}`;
          if (occupied.has(key)) continue;
          if (!canSpawnOverworldMonsterAt(sx, sy)) continue;
          const tplId =
            placed === 0 && leadTemplateId && roster.includes(leadTemplateId)
              ? leadTemplateId
              : roster[Math.floor(rng() * roster.length)]!;
          const m = buildOverworldMonsterFromTemplate(
            `ow_${uidCounter++}`,
            tplId,
            zone,
            homeX,
            homeY,
            sx,
            sy
          );
          monsters.push(m);
          occupied.add(key);
          placed++;
        }
      }
    }
  };

  // Curated, well-spaced zone pack anchors everywhere EXCEPT around Emberfall City
  const zoneAnchors: ReadonlyArray<{
    x: number;
    y: number;
    zone: OverworldZoneId;
    lead?: string;
    spacing?: number;
  }> = [
    // Outer Plains (N, NW, NE, W, SW, E, SE — all well outside city perimeter)
    { x: 105, y: 34, zone: 'plains', lead: 'rat' },
    { x: 86, y: 30, zone: 'plains', lead: 'rat' },
    { x: 118, y: 30, zone: 'plains', lead: 'wild_dog' },
    { x: 64, y: 24, zone: 'plains', lead: 'rat' },
    { x: 42, y: 22, zone: 'plains', lead: 'green_slime' },
    { x: 24, y: 30, zone: 'plains', lead: 'crow' },
    { x: 20, y: 68, zone: 'plains', lead: 'rat' },
    { x: 24, y: 102, zone: 'plains', lead: 'wild_dog' },
    { x: 52, y: 114, zone: 'plains', lead: 'rat' },
    { x: 72, y: 134, zone: 'plains', lead: 'green_slime' },
    { x: 128, y: 132, zone: 'plains', lead: 'wild_dog' },
    { x: 144, y: 70, zone: 'plains', lead: 'rat' },
    { x: 166, y: 74, zone: 'plains', lead: 'crow' },
    { x: 168, y: 112, zone: 'plains', lead: 'green_slime' },
    { x: 148, y: 102, zone: 'plains', lead: 'rat' },
    // Riverside (north bank & outer west/east banks away from city & bridges)
    { x: 26, y: 42, zone: 'riverside', lead: 'giant_frog' },
    { x: 46, y: 42, zone: 'riverside', lead: 'river_crab' },
    { x: 62, y: 41, zone: 'riverside', lead: 'giant_frog' },
    { x: 82, y: 40, zone: 'riverside', lead: 'river_crab' },
    { x: 118, y: 40, zone: 'riverside', lead: 'giant_frog' },
    { x: 140, y: 48, zone: 'riverside', lead: 'river_crab' },
    { x: 160, y: 49, zone: 'riverside', lead: 'giant_frog' },
    { x: 178, y: 48, zone: 'riverside', lead: 'river_crab' },
    // Forest — Whispering Woods (W, staying outside city buffer)
    { x: 40, y: 62, zone: 'forest', lead: 'wolf' },
    { x: 52, y: 60, zone: 'forest', lead: 'wolf' },
    { x: 62, y: 63, zone: 'forest', lead: 'boar' },
    { x: 38, y: 72, zone: 'forest', lead: 'forest_spider' },
    { x: 48, y: 76, zone: 'forest', lead: 'wolf' },
    { x: 60, y: 74, zone: 'forest', lead: 'goblin_scout' },
    // Forest — Sunlit Grove (NE)
    { x: 126, y: 20, zone: 'forest', lead: 'wolf' },
    { x: 136, y: 17, zone: 'forest', lead: 'boar' },
    { x: 148, y: 21, zone: 'forest', lead: 'wolf' },
    { x: 130, y: 29, zone: 'forest', lead: 'goblin_scout' },
    { x: 144, y: 29, zone: 'forest', lead: 'forest_spider' },
    // North Graveyard (compact grounds outside Tomb)
    { x: 89, y: 12, zone: 'graveyard', lead: 'skeleton', spacing: 5 },
    { x: 92, y: 6, zone: 'graveyard', lead: 'skeleton', spacing: 5 },
    { x: 100, y: 12, zone: 'graveyard', lead: 'zombie', spacing: 5 },
    { x: 108, y: 6, zone: 'graveyard', lead: 'skeleton', spacing: 5 },
    { x: 109, y: 12, zone: 'graveyard', lead: 'ghoul', spacing: 5 },
    // NE Foothills (mountain trail & cave approach)
    { x: 156, y: 36, zone: 'foothills', lead: 'rock_lizard', spacing: 7 },
    { x: 162, y: 24, zone: 'foothills', lead: 'mountain_goblin', spacing: 7 },
    { x: 174, y: 34, zone: 'foothills', lead: 'cave_bat', spacing: 7 },
    { x: 184, y: 26, zone: 'foothills', lead: 'rock_lizard', spacing: 7 },
    { x: 170, y: 16, zone: 'foothills', lead: 'mountain_goblin', spacing: 7 },
    // South Tower Grounds
    { x: 84, y: 106, zone: 'tower_grounds', lead: 'shade_wisp', spacing: 7 },
    { x: 114, y: 106, zone: 'tower_grounds', lead: 'scarecrow', spacing: 7 },
    { x: 88, y: 120, zone: 'tower_grounds', lead: 'dark_acolyte', spacing: 7 },
    { x: 110, y: 122, zone: 'tower_grounds', lead: 'shade_wisp', spacing: 7 },
    { x: 98, y: 128, zone: 'tower_grounds', lead: 'scarecrow', spacing: 7 },
  ];

  for (const a of zoneAnchors) {
    trySpawnPackAt(a.x, a.y, a.zone, undefined, a.spacing ?? 8, a.lead);
  }

  // Spawn the two unique overworld bosses: Graveyard Unique and Foothills Unique
  const spawnUniqueBoss = (
    templateId: string,
    zone: OverworldZoneId,
    targetX: number,
    targetY: number
  ): void => {
    for (let rad = 0; rad <= 4; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const bx = targetX + dx;
          const by = targetY + dy;
          if (occupied.has(`${bx},${by}`)) continue;
          if (!canSpawnOverworldMonsterAt(bx, by)) continue;
          const b = buildOverworldMonsterFromTemplate(
            `ow_${templateId}`,
            templateId,
            zone,
            bx,
            by,
            bx,
            by
          );
          monsters.push(b);
          occupied.add(`${bx},${by}`);
          return;
        }
      }
    }
  };

  spawnUniqueBoss('boss_grave_ghoul', 'graveyard', 104, 10);
  spawnUniqueBoss('boss_mtn_crag', 'foothills', 168, 30);

  return monsters;
}

