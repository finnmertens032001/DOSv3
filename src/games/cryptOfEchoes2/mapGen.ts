import { DUNGEON_GEN_CONFIG, GAME2_CONFIG } from './config';
import {
  ROOM_FLAVORS,
  scaleMonsterForMap,
  type Facing,
  type MapConfig,
  type MonsterDef,
} from './data';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — STRUCTURED COARSE-GRID DUNGEON GENERATOR
 * 4x3 coarse grid of non-overlapping rooms inside 29x21 tiles, straight
 * 1-tile corridors (<= 2 turns), spanning tree + 1..2 loops, leaf Boss/Exit
 * Sanctum behind 1 locked door 'D' with pre-door Key 'K', room metadata for
 * whole-room automap reveal & flavor names, and flood-fill floor validation.
 * ============================================================================
 */

export const DUNGEON_WIDTH = DUNGEON_GEN_CONFIG.width;
export const DUNGEON_HEIGHT = DUNGEON_GEN_CONFIG.height;

export interface MonsterInstance {
  uid: string;
  templateId: string;
  def: MonsterDef;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  awake: boolean;
  turnCounter: number;
  isBoss: boolean;
  dead: boolean;
  deadAt?: number;
  poisonTurns?: number;
  burnTurns?: number;
  slowTurns?: number;
}

export interface MonsterSpawnSpec {
  templateId: string;
  x: number;
  y: number;
  isBoss: boolean;
}

export interface RoomMeta {
  id: number;
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  name: string;
  flavorId: string;
  role: 'entry' | 'hub' | 'sanctum' | 'normal';
  bfsDist: number;
}

export interface FloorState {
  floor: number; // 1..3
  areaName: string;
  width: number;
  height: number;
  tiles: string[][];
  visited: boolean[][];
  roomIdGrid: number[][]; // -1 for walls/corridors, 0..N-1 for room interior
  rooms: RoomMeta[];
  propSeed: number;
  spawnUp: { x: number; y: number; facing: Facing };
  stairsDownPos: { x: number; y: number } | null;
  stairsUpPos: { x: number; y: number } | null;
  monsters: MonsterInstance[];
  monsterSpawns: MonsterSpawnSpec[];
  bossDefeated: boolean;
  hasKey: boolean;
}

interface CoarseNode {
  id: number;
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  neighbors: number[];
  bfsDist: number;
  role: 'entry' | 'hub' | 'sanctum' | 'normal';
}

function makeRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hashSeed(mapIndex: number, floor: number, visitSeed: number, attempt = 0): number {
  let h =
    ((mapIndex + 1) * 73856093) ^
    (floor * 19349663) ^
    (visitSeed * 83492791) ^
    (attempt * 2654435761);
  h = ((h >>> 16) ^ h) * 0x45d9f3b;
  h = ((h >>> 16) ^ h) * 0x45d9f3b;
  return (h >>> 16) ^ h;
}

function manhattan(x0: number, y0: number, x1: number, y1: number): number {
  return Math.abs(x0 - x1) + Math.abs(y0 - y1);
}

export function chooseFacingOpen(tiles: string[][], x: number, y: number): Facing {
  const dx = [0, 1, 0, -1];
  const dy = [-1, 0, 1, 0];
  let bestFacing: Facing = 0;
  let bestDist = -1;
  for (let f = 0 as Facing; f < 4; f = (f + 1) as Facing) {
    let dist = 0;
    for (let step = 1; step <= 6; step++) {
      const tx = x + dx[f]! * step;
      const ty = y + dy[f]! * step;
      if (ty < 0 || ty >= tiles.length || tx < 0 || tx >= tiles[0]!.length) break;
      const t = tiles[ty]![tx]!;
      if (t === '#' || t === 'D') break;
      dist++;
    }
    if (dist > bestDist) {
      bestDist = dist;
      bestFacing = f;
    }
  }
  return bestFacing;
}

export function spawnMonstersForFloor(
  mapCfg: MapConfig,
  specs: MonsterSpawnSpec[],
  targetLevel = mapCfg.reqLevel
): MonsterInstance[] {
  return specs.map((sp, idx) => {
    const def = scaleMonsterForMap(sp.templateId, mapCfg, targetLevel);
    return {
      uid: `m_${mapCfg.id}_${sp.x}_${sp.y}_${idx}`,
      templateId: sp.templateId,
      def,
      x: sp.x,
      y: sp.y,
      hp: def.hp,
      maxHp: def.hp,
      awake: false,
      turnCounter: 0,
      isBoss: sp.isBoss,
      dead: false,
    };
  });
}

function bfsTileDistances(
  tiles: string[][],
  startX: number,
  startY: number,
  passLockedDoor: boolean
): Map<string, number> {
  const h = tiles.length;
  const w = tiles[0]!.length;
  const dist = new Map<string, number>();
  const queue: Array<[number, number, number]> = [[startX, startY, 0]];
  dist.set(`${startX},${startY}`, 0);
  const dirs = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  let head = 0;
  while (head < queue.length) {
    const [cx, cy, d] = queue[head++]!;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx!;
      const ny = cy + dy!;
      if (nx <= 0 || nx >= w - 1 || ny <= 0 || ny >= h - 1) continue;
      const ch = tiles[ny]![nx]!;
      if (ch === '#') continue;
      if (ch === 'D' && !passLockedDoor) continue;
      const k = `${nx},${ny}`;
      if (dist.has(k)) continue;
      dist.set(k, d + 1);
      queue.push([nx, ny, d + 1]);
    }
  }
  return dist;
}

function isDoorwayCandidate(tiles: string[][], x: number, y: number): boolean {
  if (y <= 0 || y >= tiles.length - 1 || x <= 0 || x >= tiles[0]!.length - 1) return false;
  if (tiles[y]![x] !== '.') return false;
  const n = tiles[y - 1]![x] === '#';
  const s = tiles[y + 1]![x] === '#';
  const w = tiles[y]![x - 1] === '#';
  const e = tiles[y]![x + 1] === '#';
  return (n && s && !w && !e) || (w && e && !n && !s);
}

function validateGeneratedFloor(fl: FloorState): boolean {
  let keys = 0;
  let lockedDoors = 0;
  let stairsDown = 0;
  let stairsUp = 0;
  let keyPos: [number, number] | null = null;
  let doorPos: [number, number] | null = null;

  for (let y = 0; y < fl.height; y++) {
    for (let x = 0; x < fl.width; x++) {
      const ch = fl.tiles[y]![x]!;
      if (ch === 'K') {
        keys++;
        keyPos = [x, y];
      } else if (ch === 'D') {
        lockedDoors++;
        doorPos = [x, y];
      } else if (ch === '>') {
        stairsDown++;
      } else if (ch === '<') {
        stairsUp++;
      }
    }
  }

  if (keys !== 1 || lockedDoors !== 1 || !keyPos || !doorPos) return false;
  if (fl.floor < GAME2_CONFIG.floorsPerMap && (stairsDown !== 1 || !fl.stairsDownPos)) return false;
  if (fl.floor === GAME2_CONFIG.floorsPerMap && !fl.monsters.some((m) => m.isBoss)) return false;
  if (fl.floor > 1 && stairsUp !== 1) return false;

  const preDoor = bfsTileDistances(fl.tiles, fl.spawnUp.x, fl.spawnUp.y, false);
  const fullReach = bfsTileDistances(fl.tiles, fl.spawnUp.x, fl.spawnUp.y, true);

  // Key must be reachable BEFORE the locked door
  if (!preDoor.has(`${keyPos[0]},${keyPos[1]}`)) return false;

  // Every non-sanctum room center must be reachable before the locked door
  for (const r of fl.rooms) {
    if (r.role === 'sanctum') {
      // Sanctum must be sealed behind D and reachable once D opens
      if (preDoor.has(`${r.cx},${r.cy}`)) return false;
      if (!fullReach.has(`${r.cx},${r.cy}`)) return false;
    } else {
      if (!preDoor.has(`${r.cx},${r.cy}`)) return false;
    }
  }

  if (fl.stairsDownPos) {
    const sk = `${fl.stairsDownPos.x},${fl.stairsDownPos.y}`;
    if (preDoor.has(sk) || !fullReach.has(sk)) return false;
  }

  const boss = fl.monsters.find((m) => m.isBoss);
  if (boss) {
    const bk = `${boss.x},${boss.y}`;
    if (preDoor.has(bk) || !fullReach.has(bk)) return false;
  }

  return true;
}

function tryBuildFloor(
  mapCfg: MapConfig,
  floor: number,
  visitSeed: number,
  placeQuestItems: boolean,
  attempt: number,
  targetLevel = mapCfg.reqLevel
): FloorState {
  const width = DUNGEON_WIDTH;
  const height = DUNGEON_HEIGHT;
  const seed = hashSeed(mapCfg.index, floor, visitSeed, attempt);
  const rng = makeRng(seed);

  const tiles: string[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => '#')
  );
  const roomIdGrid: number[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => -1)
  );

  // 1. Choose 7..10 connected cells on the 4x3 coarse grid via randomized growth (spanning tree)
  const cols = DUNGEON_GEN_CONFIG.coarseCols;
  const rows = DUNGEON_GEN_CONFIG.coarseRows;
  const targetRooms =
    DUNGEON_GEN_CONFIG.minRooms +
    Math.floor(rng() * (DUNGEON_GEN_CONFIG.maxRooms - DUNGEON_GEN_CONFIG.minRooms + 1));

  const corners: Array<[number, number]> = [
    [0, 0],
    [cols - 1, 0],
    [0, rows - 1],
    [cols - 1, rows - 1],
  ];
  const [startC, startR] = corners[Math.floor(rng() * corners.length)]!;

  const gridNodes = new Map<string, CoarseNode>();
  const nodes: CoarseNode[] = [];
  const treeEdges: Array<[number, number]> = [];
  const allEdges: Array<[number, number]> = [];

  const createNode = (col: number, row: number): CoarseNode => {
    const id = nodes.length;
    const ox = DUNGEON_GEN_CONFIG.cellOriginsX[col]!;
    const oy = DUNGEON_GEN_CONFIG.cellOriginsY[row]!;
    const rw =
      DUNGEON_GEN_CONFIG.roomMinW +
      Math.floor(rng() * (DUNGEON_GEN_CONFIG.cellMaxW - DUNGEON_GEN_CONFIG.roomMinW + 1));
    const rh =
      DUNGEON_GEN_CONFIG.roomMinH +
      Math.floor(rng() * (DUNGEON_GEN_CONFIG.cellMaxH - DUNGEON_GEN_CONFIG.roomMinH + 1));
    const jx = Math.floor(rng() * Math.max(1, DUNGEON_GEN_CONFIG.cellMaxW - rw + 1));
    const jy = Math.floor(rng() * Math.max(1, DUNGEON_GEN_CONFIG.cellMaxH - rh + 1));
    const rx = ox + jx;
    const ry = oy + jy;
    const node: CoarseNode = {
      id,
      col,
      row,
      x: rx,
      y: ry,
      w: rw,
      h: rh,
      cx: rx + Math.floor(rw / 2),
      cy: ry + Math.floor(rh / 2),
      neighbors: [],
      bfsDist: 0,
      role: 'normal',
    };
    nodes.push(node);
    gridNodes.set(`${col},${row}`, node);
    return node;
  };

  const entryNode = createNode(startC, startR);
  entryNode.role = 'entry';

  const frontier: CoarseNode[] = [entryNode];
  const adjDirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (nodes.length < targetRooms && frontier.length > 0) {
    // Bias slightly toward DFS (recent node) for deeper winding branches, mixed with branching
    const pickIdx =
      rng() < 0.65 ? frontier.length - 1 : Math.floor(rng() * frontier.length);
    const cur = frontier[pickIdx]!;
    const candidates: Array<[number, number]> = [];
    for (const [dc, dr] of adjDirs) {
      const nc = cur.col + dc!;
      const nr = cur.row + dr!;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      if (!gridNodes.has(`${nc},${nr}`)) {
        candidates.push([nc, nr]);
      }
    }
    if (candidates.length === 0) {
      frontier.splice(pickIdx, 1);
      continue;
    }
    const [nc, nr] = candidates[Math.floor(rng() * candidates.length)]!;
    const next = createNode(nc, nr);
    cur.neighbors.push(next.id);
    next.neighbors.push(cur.id);
    treeEdges.push([cur.id, next.id]);
    allEdges.push([cur.id, next.id]);
    frontier.push(next);
  }

  // 2. Compute BFS distances over spanning tree from entryNode (id 0)
  const treeQ: number[] = [0];
  const seenTree = new Set<number>([0]);
  while (treeQ.length > 0) {
    const u = treeQ.shift()!;
    const uNode = nodes[u]!;
    for (const v of uNode.neighbors) {
      if (seenTree.has(v)) continue;
      seenTree.add(v);
      nodes[v]!.bfsDist = uNode.bfsDist + 1;
      treeQ.push(v);
    }
  }

  // Pick farthest leaf (degree === 1, != 0) as Sanctum / Exit room!
  const leaves = nodes
    .filter((n) => n.id !== 0 && n.neighbors.length === 1)
    .sort((a, b) => b.bfsDist - a.bfsDist);
  const sanctumNode = leaves[0] ?? nodes.slice().sort((a, b) => b.bfsDist - a.bfsDist)[0]!;
  sanctumNode.role = 'sanctum';

  // Ensure Floor 3 Boss chamber or Sanctum is full-sized & centered
  if (floor === GAME2_CONFIG.floorsPerMap) {
    sanctumNode.x = DUNGEON_GEN_CONFIG.cellOriginsX[sanctumNode.col]!;
    sanctumNode.y = DUNGEON_GEN_CONFIG.cellOriginsY[sanctumNode.row]!;
    sanctumNode.w = DUNGEON_GEN_CONFIG.cellMaxW;
    sanctumNode.h = DUNGEON_GEN_CONFIG.cellMaxH;
    sanctumNode.cx = sanctumNode.x + Math.floor(sanctumNode.w / 2);
    sanctumNode.cy = sanctumNode.y + Math.floor(sanctumNode.h / 2);
  }

  // Pick Hub room near the middle of the tree
  const midTarget = Math.max(1, Math.floor(sanctumNode.bfsDist / 2));
  const hubCandidates = nodes
    .filter((n) => n.id !== 0 && n.id !== sanctumNode.id)
    .sort(
      (a, b) =>
        Math.abs(a.bfsDist - midTarget) - Math.abs(b.bfsDist - midTarget) ||
        b.neighbors.length - a.neighbors.length
    );
  if (hubCandidates[0]) {
    hubCandidates[0].role = 'hub';
  }

  // 3. Add 1-2 extra loop corridors ONLY between non-Sanctum adjacent rooms
  const hasEdge = (a: number, b: number): boolean =>
    allEdges.some(([u, v]) => (u === a && v === b) || (u === b && v === a));

  const loopCandidates: Array<[number, number]> = [];
  for (const a of nodes) {
    if (a.id === sanctumNode.id) continue;
    for (const [dc, dr] of adjDirs) {
      const b = gridNodes.get(`${a.col + dc!},${a.row + dr!}`);
      if (!b || b.id <= a.id || b.id === sanctumNode.id) continue;
      if (!hasEdge(a.id, b.id)) {
        loopCandidates.push([a.id, b.id]);
      }
    }
  }
  const wantLoops =
    DUNGEON_GEN_CONFIG.extraLoopsMin +
    Math.floor(rng() * (DUNGEON_GEN_CONFIG.extraLoopsMax - DUNGEON_GEN_CONFIG.extraLoopsMin + 1));
  for (let l = 0; l < wantLoops && loopCandidates.length > 0; l++) {
    const idx = Math.floor(rng() * loopCandidates.length);
    const [u, v] = loopCandidates.splice(idx, 1)[0]!;
    allEdges.push([u, v]);
    nodes[u]!.neighbors.push(v);
    nodes[v]!.neighbors.push(u);
  }

  // 4. Carve rectangular rooms (+ optional corner variation on later maps)
  for (const r of nodes) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        tiles[y]![x] = '.';
        roomIdGrid[y]![x] = r.id;
      }
    }
    // Later maps can sculpt occasional L-shaped/pillared 5x5 rooms while keeping center & entrances open
    if (
      r.role === 'normal' &&
      mapCfg.index >= 2 &&
      r.w === 5 &&
      r.h === 5 &&
      rng() < 0.35
    ) {
      const cornerIdx = Math.floor(rng() * 4);
      const nx = cornerIdx % 2 === 0 ? r.x : r.x + r.w - 1;
      const ny = cornerIdx < 2 ? r.y : r.y + r.h - 1;
      tiles[ny]![nx] = '#';
      roomIdGrid[ny]![nx] = -1;
    }
  }

  // 5. Carve straight 1-tile-wide corridors (<= 2 turns) along edges & record room boundary doors
  const corridorTiles: Array<[number, number]> = [];
  const normalDoorSpots: Array<[number, number]> = [];
  let sanctumDoorPos: [number, number] | null = null;

  const carveSegment = (x0: number, y0: number, x1: number, y1: number): Array<[number, number]> => {
    const path: Array<[number, number]> = [];
    let cx = x0;
    let cy = y0;
    while (cx !== x1 || cy !== y1) {
      if (tiles[cy]![cx] === '#') {
        tiles[cy]![cx] = '.';
        corridorTiles.push([cx, cy]);
      }
      path.push([cx, cy]);
      if (cx !== x1) cx += cx < x1 ? 1 : -1;
      else if (cy !== y1) cy += cy < y1 ? 1 : -1;
    }
    if (tiles[y1]![x1] === '#') {
      tiles[y1]![x1] = '.';
      corridorTiles.push([x1, y1]);
    }
    path.push([x1, y1]);
    return path;
  };

  for (const [uId, vId] of allEdges) {
    const a = nodes[uId]!;
    const b = nodes[vId]!;
    const isSanctumEdge = a.id === sanctumNode.id || b.id === sanctumNode.id;

    let path: Array<[number, number]> = [];
    if (a.row === b.row) {
      const left = a.col < b.col ? a : b;
      const right = a.col < b.col ? b : a;
      // Avoid outer wall cols if L-notched by clamping to row interior
      const yA = left.y + 1 + Math.floor(rng() * Math.max(1, left.h - 2));
      const yB = right.y + 1 + Math.floor(rng() * Math.max(1, right.h - 2));
      const baseGapX = DUNGEON_GEN_CONFIG.cellOriginsX[left.col]! + DUNGEON_GEN_CONFIG.cellMaxW;
      const gapOffset =
        left.id === sanctumNode.id ? 1 : right.id === sanctumNode.id ? 0 : rng() < 0.5 ? 0 : 1;
      const gapX = baseGapX + gapOffset;
      const startX = left.x + left.w;
      const endX = right.x - 1;
      path = [
        ...carveSegment(startX, yA, gapX, yA),
        ...carveSegment(gapX, yA, gapX, yB),
        ...carveSegment(gapX, yB, endX, yB),
      ];
      // Clear corner notch if it ever blocked startX/endX
      tiles[yA]![startX - 1] = '.';
      tiles[yB]![endX + 1] = '.';
    } else {
      const top = a.row < b.row ? a : b;
      const bot = a.row < b.row ? b : a;
      const xA = top.x + 1 + Math.floor(rng() * Math.max(1, top.w - 2));
      const xB = bot.x + 1 + Math.floor(rng() * Math.max(1, bot.w - 2));
      const baseGapY = DUNGEON_GEN_CONFIG.cellOriginsY[top.row]! + DUNGEON_GEN_CONFIG.cellMaxH;
      const gapOffset =
        top.id === sanctumNode.id ? 1 : bot.id === sanctumNode.id ? 0 : rng() < 0.5 ? 0 : 1;
      const gapY = baseGapY + gapOffset;
      const startY = top.y + top.h;
      const endY = bot.y - 1;
      path = [
        ...carveSegment(xA, startY, xA, gapY),
        ...carveSegment(xA, gapY, xB, gapY),
        ...carveSegment(xB, gapY, xB, endY),
      ];
      tiles[startY - 1]![xA] = '.';
      tiles[endY + 1]![xB] = '.';
    }

    if (isSanctumEdge && path.length > 0) {
      // Choose the corridor cell immediately touching the Sanctum room wall
      const sanctumEntry = path.find(([px, py]) => {
        const touchesSanctum =
          roomIdGrid[py - 1]?.[px] === sanctumNode.id ||
          roomIdGrid[py + 1]?.[px] === sanctumNode.id ||
          roomIdGrid[py]?.[px - 1] === sanctumNode.id ||
          roomIdGrid[py]?.[px + 1] === sanctumNode.id;
        return touchesSanctum && isDoorwayCandidate(tiles, px, py);
      });
      sanctumDoorPos = sanctumEntry ?? path[Math.floor(path.length / 2)]!;
    } else {
      // Collect valid doorway spots at room boundaries
      const first = path[0];
      const last = path[path.length - 1];
      if (first && isDoorwayCandidate(tiles, first[0], first[1])) {
        normalDoorSpots.push(first);
      }
      if (last && (last[0] !== first?.[0] || last[1] !== first?.[1]) && isDoorwayCandidate(tiles, last[0], last[1])) {
        normalDoorSpots.push(last);
      }
    }
  }

  // Place unlocked '+' doors cleanly on room entrances
  for (const [dx, dy] of normalDoorSpots) {
    if (isDoorwayCandidate(tiles, dx, dy) && rng() < 0.72) {
      tiles[dy]![dx] = '+';
    }
  }

  // Place locked door 'D' sealing the Sanctum
  if (sanctumDoorPos) {
    tiles[sanctumDoorPos[1]]![sanctumDoorPos[0]] = 'D';
  }

  // 6. Entry spawn & stairs
  const spawnX = entryNode.cx;
  const spawnY = entryNode.cy;
  const spawnFacing = chooseFacingOpen(tiles, spawnX, spawnY);

  let stairsUpPos: { x: number; y: number } | null = null;
  let stairsDownPos: { x: number; y: number } | null = null;
  tiles[spawnY]![spawnX] = '<';
  stairsUpPos = { x: spawnX, y: spawnY };

  // 7. Assign Room Flavors cleanly
  const usedFlavors = new Set<string>();
  const rooms: RoomMeta[] = nodes.map((n) => {
    let name = 'Stone Chamber';
    let flavorId = 'normal';
    if (n.role === 'entry') {
      name = floor === 1 ? 'Entrance Hall' : 'Upper Stairwell';
      flavorId = 'entry';
    } else if (n.role === 'sanctum') {
      name = floor === GAME2_CONFIG.floorsPerMap ? 'Boss Sanctum' : 'Deep Stair Vault';
      flavorId = 'sanctum';
    } else if (n.role === 'hub') {
      name = 'Central Crossroads';
      flavorId = 'hub';
    } else {
      const pool = ROOM_FLAVORS.filter((f) => !usedFlavors.has(f.id));
      const pickList = pool.length > 0 ? pool : ROOM_FLAVORS;
      const chosen = pickList[Math.floor(rng() * pickList.length)]!;
      usedFlavors.add(chosen.id);
      name = chosen.name;
      flavorId = chosen.id;
    }

    return {
      id: n.id,
      col: n.col,
      row: n.row,
      x: n.x,
      y: n.y,
      w: n.w,
      h: n.h,
      cx: n.cx,
      cy: n.cy,
      name,
      flavorId,
      role: n.role,
      bfsDist: n.bfsDist,
    };
  });

  // 8. BFS pre-door distances for Key 'K', Chests 'C', Quest '?'
  const preDoorDist = bfsTileDistances(tiles, spawnX, spawnY, false);

  // Pick farthest reachable non-entry room for Floor Key 'K'
  const keyRooms = rooms
    .filter((r) => r.role !== 'entry' && r.role !== 'sanctum')
    .sort((a, b) => {
      const da = preDoorDist.get(`${a.cx},${a.cy}`) ?? 0;
      const db = preDoorDist.get(`${b.cx},${b.cy}`) ?? 0;
      return db - da;
    });

  let keyPlaced = false;
  for (const kr of keyRooms) {
    if (tiles[kr.cy]![kr.cx] === '.' && preDoorDist.has(`${kr.cx},${kr.cy}`)) {
      tiles[kr.cy]![kr.cx] = 'K';
      keyPlaced = true;
      break;
    }
  }
  if (!keyPlaced) {
    // Fallback to farthest pre-door tile
    let best: [number, number] | null = null;
    let bestD = -1;
    for (const [k, d] of preDoorDist.entries()) {
      const [tx, ty] = k.split(',').map(Number) as [number, number];
      if (tiles[ty]![tx] === '.' && (tx !== spawnX || ty !== spawnY) && d > bestD) {
        bestD = d;
        best = [tx, ty];
      }
    }
    if (best) tiles[best[1]]![best[0]] = 'K';
  }

  // Place 1-2 treasure chests 'C' in pre-door rooms (favoring armory/reliquary/leaf rooms)
  const chestRoomCandidates = rooms
    .filter((r) => r.role !== 'entry' && r.role !== 'sanctum')
    .sort((a, b) => {
      const fa = ROOM_FLAVORS.find((f) => f.id === a.flavorId)?.chestBias ?? 0.3;
      const fb = ROOM_FLAVORS.find((f) => f.id === b.flavorId)?.chestBias ?? 0.3;
      return fb - fa;
    });

  let chestsPlaced = 0;
  const targetChests = rng() < 0.55 ? 2 : 1;
  for (const cr of chestRoomCandidates) {
    if (chestsPlaced >= targetChests) break;
    const spots: Array<[number, number]> = [];
    for (let y = cr.y; y < cr.y + cr.h; y++) {
      for (let x = cr.x; x < cr.x + cr.w; x++) {
        if (tiles[y]![x] === '.' && preDoorDist.has(`${x},${y}`)) {
          spots.push([x, y]);
        }
      }
    }
    if (spots.length > 0) {
      const [cx, cy] = spots[Math.floor(rng() * spots.length)]!;
      tiles[cy]![cx] = 'C';
      chestsPlaced++;
    }
  }

  // Place quest items '?' in pre-door rooms
  if (placeQuestItems) {
    const qSpots: Array<[number, number]> = [];
    for (const r of rooms) {
      if (r.role === 'entry' || r.role === 'sanctum') continue;
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          if (tiles[y]![x] === '.' && preDoorDist.has(`${x},${y}`)) {
            qSpots.push([x, y]);
          }
        }
      }
    }
    for (let q = 0; q < 2 && qSpots.length > 0; q++) {
      const [qx, qy] = qSpots.splice(Math.floor(rng() * qSpots.length), 1)[0]!;
      tiles[qy]![qx] = '?';
    }
  }

  // Place 1-2 floor trinket loot glyphs 'o' in pre-door rooms
  {
    const oSpots: Array<[number, number]> = [];
    for (const r of rooms) {
      if (r.role === 'entry' || r.role === 'sanctum') continue;
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          if (tiles[y]![x] === '.' && preDoorDist.has(`${x},${y}`)) {
            oSpots.push([x, y]);
          }
        }
      }
    }
    const targetTrinkets = rng() < 0.7 ? 2 : 1;
    for (let t = 0; t < targetTrinkets && oSpots.length > 0; t++) {
      const [ox, oy] = oSpots.splice(Math.floor(rng() * oSpots.length), 1)[0]!;
      tiles[oy]![ox] = 'o';
    }
  }

  // 9. Sanctum Stairs Down (FL 1..2) or Boss + Boss Chest (FL 3)
  const monsterSpawns: MonsterSpawnSpec[] = [];
  if (floor < GAME2_CONFIG.floorsPerMap) {
    tiles[sanctumNode.cy]![sanctumNode.cx] = '>';
    stairsDownPos = { x: sanctumNode.cx, y: sanctumNode.cy };

    // 1 Sanctum guardian next to stairs if space allows
    const guardCandidates: Array<[number, number]> = [];
    for (let y = sanctumNode.y; y < sanctumNode.y + sanctumNode.h; y++) {
      for (let x = sanctumNode.x; x < sanctumNode.x + sanctumNode.w; x++) {
        if (tiles[y]![x] === '.') guardCandidates.push([x, y]);
      }
    }
    if (guardCandidates.length > 0) {
      const [gx, gy] = guardCandidates[Math.floor(rng() * guardCandidates.length)]!;
      const pool = mapCfg.monsters;
      monsterSpawns.push({
        templateId: pool[Math.min(pool.length - 1, floor)] ?? pool[0]!,
        x: gx,
        y: gy,
        isBoss: false,
      });
    }
  } else {
    // Floor 3 Boss + Boss Chest
    monsterSpawns.push({
      templateId: mapCfg.bossId,
      x: sanctumNode.cx,
      y: sanctumNode.cy,
      isBoss: true,
    });
    // Boss treasure chest in sanctum corner away from entrance
    const cornerSpots: Array<[number, number]> = [];
    for (let y = sanctumNode.y; y < sanctumNode.y + sanctumNode.h; y++) {
      for (let x = sanctumNode.x; x < sanctumNode.x + sanctumNode.w; x++) {
        if ((x !== sanctumNode.cx || y !== sanctumNode.cy) && tiles[y]![x] === '.') {
          cornerSpots.push([x, y]);
        }
      }
    }
    if (cornerSpots.length > 0) {
      cornerSpots.sort(
        (a, b) =>
          manhattan(b[0], b[1], sanctumDoorPos?.[0] ?? 0, sanctumDoorPos?.[1] ?? 0) -
          manhattan(a[0], a[1], sanctumDoorPos?.[0] ?? 0, sanctumDoorPos?.[1] ?? 0)
      );
      const [bx, by] = cornerSpots[0]!;
      tiles[by]![bx] = 'C';
    }
  }

  // 10. Room-flavored monster packs (+ max 1 lone corridor monster)
  const usedMonsterTiles = new Set<string>(monsterSpawns.map((m) => `${m.x},${m.y}`));
  for (const r of rooms) {
    if (r.role === 'entry' || r.role === 'sanctum') continue;
    const flav = ROOM_FLAVORS.find((f) => f.id === r.flavorId);
    const minM = flav?.minMonsters ?? 1;
    const maxM = flav?.maxMonsters ?? 2;
    const count = minM + Math.floor(rng() * (maxM - minM + 1));

    const openInRoom: Array<[number, number]> = [];
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (
          tiles[y]![x] === '.' &&
          !usedMonsterTiles.has(`${x},${y}`) &&
          manhattan(x, y, spawnX, spawnY) >= 3
        ) {
          openInRoom.push([x, y]);
        }
      }
    }
    for (let m = 0; m < count && openInRoom.length > 0; m++) {
      const [mx, my] = openInRoom.splice(Math.floor(rng() * openInRoom.length), 1)[0]!;
      usedMonsterTiles.add(`${mx},${my}`);
      const pool = mapCfg.monsters;
      const minIdx = floor === 3 && pool.length >= 2 ? 1 : 0;
      const tplIdx = minIdx + Math.floor(rng() * (pool.length - minIdx));
      monsterSpawns.push({
        templateId: pool[tplIdx]!,
        x: mx,
        y: my,
        isBoss: false,
      });
    }
  }

  // Up to DUNGEON_GEN_CONFIG.corridorMaxMonsters wandering monsters in corridors
  if (DUNGEON_GEN_CONFIG.corridorMaxMonsters > 0 && rng() < 0.85) {
    const corrSpots = corridorTiles.filter(
      ([cx, cy]) =>
        tiles[cy]![cx] === '.' &&
        !usedMonsterTiles.has(`${cx},${cy}`) &&
        manhattan(cx, cy, spawnX, spawnY) >= 4 &&
        (!sanctumDoorPos || manhattan(cx, cy, sanctumDoorPos[0], sanctumDoorPos[1]) >= 2)
    );
    const desiredCorr = Math.min(
      DUNGEON_GEN_CONFIG.corridorMaxMonsters,
      corrSpots.length,
      1 + Math.floor(rng() * DUNGEON_GEN_CONFIG.corridorMaxMonsters)
    );
    for (let c = 0; c < desiredCorr && corrSpots.length > 0; c++) {
      const idx = Math.floor(rng() * corrSpots.length);
      const [cx, cy] = corrSpots.splice(idx, 1)[0]!;
      usedMonsterTiles.add(`${cx},${cy}`);
      const pool = mapCfg.monsters;
      const tplId = pool[Math.floor(rng() * pool.length)]!;
      monsterSpawns.push({
        templateId: tplId,
        x: cx,
        y: cy,
        isBoss: false,
      });
    }
  }

  const visited = Array.from({ length: height }, () => Array.from({ length: width }, () => false));
  const monsters = spawnMonstersForFloor(mapCfg, monsterSpawns, targetLevel);

  return {
    floor,
    areaName: mapCfg.areaNames[Math.min(2, Math.max(0, floor - 1))]!,
    width,
    height,
    tiles,
    visited,
    roomIdGrid,
    rooms,
    propSeed: seed,
    spawnUp: { x: spawnX, y: spawnY, facing: spawnFacing },
    stairsDownPos,
    stairsUpPos,
    monsters,
    monsterSpawns,
    bossDefeated: false,
    hasKey: false,
  };
}

export function generateFloorState(
  mapCfg: MapConfig,
  floor: number,
  visitSeed: number,
  placeQuestItems: boolean,
  targetLevel = mapCfg.reqLevel
): FloorState {
  for (let attempt = 0; attempt < DUNGEON_GEN_CONFIG.maxRegenAttempts; attempt++) {
    const candidate = tryBuildFloor(mapCfg, floor, visitSeed, placeQuestItems, attempt, targetLevel);
    if (validateGeneratedFloor(candidate)) {
      return candidate;
    }
  }
  // Fallback deterministic attempt if all tries somehow failed
  return tryBuildFloor(mapCfg, floor, visitSeed + 1009, placeQuestItems, 0, targetLevel);
}
