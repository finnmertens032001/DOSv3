/**
 * ============================================================================
 * CRYPT OF ECHOES III — STRUCTURED MULTI-FLOOR DUNGEONS & FLOOD-FILL VALIDATOR
 * Generates varied room shapes (round, cross, pillared hall, chapel, library,
 * treasury, burial vault, ritual circle, boss chamber), corridors, doors,
 * locked doors with pre-door keys, secret doors, traps, levers & gates,
 * bridges over chasms/lava, and themed bosses.
 * ============================================================================
 */

import { GLYPH_TABLES } from './config';
import { applyTallStoneAutotiling, generateCaveFloorLayout, getDungeonThemePalette } from './caves';
import { TILE_KIND_INDEX } from './chunkGen';
import { hash2D, mulberry32 } from './prng';
import type { DungeonEntranceInfo, DungeonFloorData, DungeonTheme, TileKind, WorldEntity } from './types';

interface RoomRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  shape: 'rect' | 'round' | 'cross' | 'pillared' | 'chapel' | 'library' | 'treasury' | 'vault' | 'ritual';
}

export function generateDungeonFloor(
  entrance: DungeonEntranceInfo,
  floorIndex: number
): DungeonFloorData {
  const w = 64;
  const h = 48;
  const N = w * h;
  const floorSeed = hash2D(entrance.seed, floorIndex + 1, 913);
  const hasStairsDown = floorIndex < entrance.floors - 1;
  const isFinalFloor = floorIndex === entrance.floors - 1;
  const isCave = entrance.theme === 'cave' || (entrance.theme === 'mine' && floorIndex % 2 === 1);

  if (isCave) {
    const cave = generateCaveFloorLayout(w, h, floorSeed, entrance.theme, hasStairsDown);
    const entities = populateDungeonEntities(
      entrance,
      floorIndex,
      floorSeed,
      w,
      h,
      cave.walkable,
      cave.stairsUpX,
      cave.stairsUpY,
      cave.stairsDownX,
      cave.stairsDownY,
      isFinalFloor
    );
    const boss = entities.find((e) => e.kind === 'boss');
    return {
      dungeonId: entrance.id,
      floorIndex,
      width: w,
      height: h,
      theme: entrance.theme,
      isCave: true,
      kind: cave.kind,
      glyph: cave.glyph,
      fg: cave.fg,
      bg: cave.bg,
      walkable: cave.walkable,
      blocksSight: cave.blocksSight,
      explored: new Uint8Array(N),
      stairsUpX: cave.stairsUpX,
      stairsUpY: cave.stairsUpY,
      stairsDownX: cave.stairsDownX,
      stairsDownY: cave.stairsDownY,
      entities,
      groundLoot: [],
      bossId: boss?.id,
    };
  }

  // Structured dungeon generation
  const rng = mulberry32(floorSeed);
  const pal = getDungeonThemePalette(entrance.theme);
  const isWall = new Uint8Array(N).fill(1);
  const kind = new Uint8Array(N);
  const glyph = new Array<string>(N).fill(' ');
  const fg = new Uint8Array(N);
  const bg = new Uint8Array(N);
  const walkable = new Uint8Array(N);
  const blocksSight = new Uint8Array(N);

  const rooms: RoomRect[] = [];
  const shapes: RoomRect['shape'][] = [
    'rect',
    'round',
    'cross',
    'pillared',
    'chapel',
    'library',
    'treasury',
    'vault',
    'ritual',
  ];

  for (let attempt = 0; attempt < 48 && rooms.length < 10; attempt++) {
    const rw = 7 + Math.floor(rng() * 7);
    const rh = 7 + Math.floor(rng() * 6);
    const rx = 3 + Math.floor(rng() * (w - rw - 6));
    const ry = 3 + Math.floor(rng() * (h - rh - 6));
    const overlaps = rooms.some(
      (r) =>
        rx < r.x + r.w + 2 &&
        rx + rw + 2 > r.x &&
        ry < r.y + r.h + 2 &&
        ry + rh + 2 > r.y
    );
    if (overlaps) continue;
    rooms.push({
      x: rx,
      y: ry,
      w: rw,
      h: rh,
      cx: Math.floor(rx + rw / 2),
      cy: Math.floor(ry + rh / 2),
      shape: shapes[Math.floor(rng() * shapes.length)]!,
    });
  }

  // Fallback guaranteed rooms if needed
  if (rooms.length < 2) {
    rooms.push({ x: 5, y: 16, w: 9, h: 9, cx: 9, cy: 20, shape: 'rect' });
    rooms.push({ x: 42, y: 16, w: 11, h: 11, cx: 47, cy: 21, shape: 'pillared' });
  }

  const setTile = (
    x: number,
    y: number,
    tKind: TileKind,
    ch: string,
    fgCol: number,
    bgCol: number,
    walk: boolean,
    block: boolean
  ) => {
    if (x <= 0 || x >= w - 1 || y <= 0 || y >= h - 1) return;
    const idx = y * w + x;
    isWall[idx] = 0;
    kind[idx] = TILE_KIND_INDEX[tKind];
    glyph[idx] = ch;
    fg[idx] = fgCol;
    bg[idx] = bgCol;
    walkable[idx] = walk ? 1 : 0;
    blocksSight[idx] = block ? 1 : 0;
  };

  // Carve rooms according to shape
  for (const r of rooms) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (r.shape === 'round') {
          const dx = (x - r.cx) / (r.w / 2);
          const dy = (y - r.cy) / (r.h / 2);
          if (dx * dx + dy * dy > 1.0) continue;
        } else if (r.shape === 'cross') {
          const inH = Math.abs(y - r.cy) <= 1;
          const inV = Math.abs(x - r.cx) <= 1;
          if (!inH && !inV) continue;
        }
        setTile(x, y, 'floor_stone', (x + y) % 5 === 0 ? ',' : '.', pal.floorFg, pal.floorBg, true, false);
      }
    }

    // Room features
    if (r.shape === 'pillared' && r.w >= 9 && r.h >= 9) {
      setTile(r.x + 2, r.y + 2, 'boulder', 'O', pal.rimFg, 0, false, true);
      setTile(r.x + r.w - 3, r.y + 2, 'boulder', 'O', pal.rimFg, 0, false, true);
      setTile(r.x + 2, r.y + r.h - 3, 'boulder', 'O', pal.rimFg, 0, false, true);
      setTile(r.x + r.w - 3, r.y + r.h - 3, 'boulder', 'O', pal.rimFg, 0, false, true);
    } else if (r.shape === 'chapel' || r.shape === 'ritual') {
      setTile(r.cx, r.cy, 'altar', GLYPH_TABLES.furniture.altar, 13, 0, false, false);
    } else if (r.shape === 'library') {
      setTile(r.x + 1, r.y + 1, 'shelf', GLYPH_TABLES.furniture.shelf, 6, 0, false, false);
      setTile(r.x + r.w - 2, r.y + 1, 'shelf', GLYPH_TABLES.furniture.shelf, 6, 0, false, false);
    } else if (r.shape === 'treasury' || r.shape === 'vault') {
      setTile(r.cx, r.cy, 'chest_closed', GLYPH_TABLES.chestClosed, 14, 0, false, false);
    }
  }

  // Connect rooms sequentially with corridors + occasional doors/secret doors/traps
  for (let i = 1; i < rooms.length; i++) {
    const a = rooms[i - 1]!;
    const b = rooms[i]!;
    let cx = a.cx;
    let cy = a.cy;
    while (cx !== b.cx) {
      setTile(cx, cy, 'floor_stone', '.', pal.floorFg, pal.floorBg, true, false);
      cx += cx < b.cx ? 1 : -1;
    }
    while (cy !== b.cy) {
      setTile(cx, cy, 'floor_stone', '.', pal.floorFg, pal.floorBg, true, false);
      cy += cy < b.cy ? 1 : -1;
    }
  }

  // One-way shortcut / loop corridor + secret door
  if (rooms.length >= 4) {
    const first = rooms[0]!;
    const mid = rooms[Math.floor(rooms.length / 2)]!;
    let cx = first.cx;
    const cy = first.cy;
    while (cx !== mid.cx) {
      if (isWall[cy * w + cx]) {
        setTile(cx, cy, 'floor_stone', '.', pal.floorFg, pal.floorBg, true, false);
      }
      cx += cx < mid.cx ? 1 : -1;
    }
  }

  // Place doors on corridor entrances, plus bridge, lever/gate, locked_door, and pre-door key chest
  let hasLockedDoor = false;
  let keyChestPos: { x: number; y: number } | null = null;
  for (let i = 1; i < rooms.length; i++) {
    const r = rooms[i]!;
    const isLastRoom = i === rooms.length - 1;
    // Find a walkable tile right on room perimeter
    for (let x = r.x; x < r.x + r.w; x++) {
      if (!isWall[(r.y - 1) * w + x] && isWall[(r.y - 1) * w + x - 1] && isWall[(r.y - 1) * w + x + 1]) {
        const isSecret = i === 2 && !isLastRoom && rng() < 0.45;
        const isLocked = isLastRoom && rooms.length >= 3;
        if (isLocked) hasLockedDoor = true;
        setTile(
          x,
          r.y - 1,
          isLocked ? 'locked_door' : isSecret ? 'secret_door' : 'door_closed',
          isLocked
            ? GLYPH_TABLES.doorClosed
            : isSecret
              ? pal.waterCh === '≈'
                ? '▒'
                : '▓'
              : GLYPH_TABLES.doorClosed,
          isLocked ? 12 : isSecret ? pal.rockFg : 14,
          isSecret ? pal.rockBg : 0,
          false,
          true
        );
        break;
      }
    }
  }

  // Add a chasm/lava hazard + wooden/stone bridge across a middle room when >= 3 rooms
  if (rooms.length >= 3) {
    const midRoom = rooms[Math.floor(rooms.length / 2)]!;
    const bridgeY = midRoom.cy;
    for (let bx = midRoom.x + 1; bx < midRoom.x + midRoom.w - 1; bx++) {
      if (bx === midRoom.cx) {
        setTile(bx, bridgeY, 'bridge', GLYPH_TABLES.bridgeH, 6, 0, true, false);
      } else if (!isWall[bridgeY * w + bx] && kind[bridgeY * w + bx] === TILE_KIND_INDEX['floor_stone']) {
        const isLava = entrance.theme === 'volcanic_forge';
        setTile(bx, bridgeY, isLava ? 'lava' : 'chasm', isLava ? '≈' : '░', isLava ? 12 : 8, isLava ? 4 : 0, !isLava, false);
      }
    }
  }

  // Place a lever + gate pair and a guaranteed pre-door key chest when rooms >= 2
  const startRoom = rooms[0]!;
  const keyRoom = rooms.length >= 3 ? rooms[1]! : startRoom;
  const endRoom = rooms[rooms.length - 1]!;

  // Key chest in keyRoom (always before the final locked door)
  {
    const kx = Math.max(2, Math.min(w - 3, keyRoom.x + 1));
    const ky = Math.max(2, Math.min(h - 3, keyRoom.y + 1));
    setTile(kx, ky, 'chest_closed', GLYPH_TABLES.chestClosed, 14, 0, false, false);
    keyChestPos = { x: kx, y: ky };
  }

  // Lever in room 0/1 and gate on a side wall of endRoom (or room 1)
  if (rooms.length >= 3) {
    const lx = Math.max(2, Math.min(w - 3, startRoom.x + startRoom.w - 2));
    const ly = Math.max(2, Math.min(h - 3, startRoom.y + 1));
    if (!isWall[ly * w + lx]) {
      setTile(lx, ly, 'lever_off', '/', 14, 0, true, false);
    }
    const gx = endRoom.cx;
    const gy = endRoom.y - 1;
    if (!hasLockedDoor && isWall[gy * w + gx]) {
      setTile(gx, gy, 'gate_closed', '╫', 8, 0, false, false);
    }
  }

  // Add hidden traps along corridors / rooms
  for (let t = 0; t < 4; t++) {
    const r = rooms[Math.floor(rng() * rooms.length)]!;
    const tx = Math.max(2, Math.min(w - 3, r.cx + Math.floor((rng() - 0.5) * 4)));
    const ty = Math.max(2, Math.min(h - 3, r.cy + Math.floor((rng() - 0.5) * 4)));
    if (!isWall[ty * w + tx] && kind[ty * w + tx] === TILE_KIND_INDEX['floor_stone']) {
      setTile(tx, ty, 'trap_hidden', '.', pal.floorFg, pal.floorBg, true, false);
    }
  }

  // Stairs up in room 0, stairs down or boss chest in last room
  setTile(startRoom.cx, startRoom.cy, 'stairs_up', GLYPH_TABLES.stairsUp, 15, 0, true, false);
  if (hasStairsDown) {
    setTile(endRoom.cx, endRoom.cy, 'stairs_down', GLYPH_TABLES.stairsDown, 14, 0, true, false);
  } else {
    setTile(endRoom.cx + 1, endRoom.cy, 'chest_closed', GLYPH_TABLES.chestClosed, 14, 0, false, false);
  }

  // Flood-fill pass 1: verify pre-door key chest is reachable WITHOUT passing through locked_door or gate_closed
  if (keyChestPos) {
    const reachPre = new Uint8Array(N);
    const qPre = [startRoom.cy * w + startRoom.cx];
    reachPre[qPre[0]!] = 1;
    while (qPre.length > 0) {
      const curr = qPre.pop()!;
      const cx = curr % w;
      const cy = Math.floor(curr / w);
      for (const n of [curr - 1, curr + 1, curr - w, curr + w]) {
        const nx = n % w;
        const ny = Math.floor(n / w);
        if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
        const k = kind[n]!;
        if (
          !reachPre[n] &&
          !isWall[n] &&
          k !== TILE_KIND_INDEX['locked_door'] &&
          k !== TILE_KIND_INDEX['gate_closed'] &&
          k !== TILE_KIND_INDEX['lava']
        ) {
          reachPre[n] = 1;
          qPre.push(n);
        }
      }
    }
    const keyAdjOpen = [
      (keyChestPos.y - 1) * w + keyChestPos.x,
      (keyChestPos.y + 1) * w + keyChestPos.x,
      keyChestPos.y * w + (keyChestPos.x - 1),
      keyChestPos.y * w + (keyChestPos.x + 1),
    ].some((idx) => reachPre[idx] === 1);
    if (!keyAdjOpen) {
      // Relocate key chest directly beside startRoom stairs so player can never be softlocked
      setTile(startRoom.cx - 1, startRoom.cy, 'chest_closed', GLYPH_TABLES.chestClosed, 14, 0, false, false);
    }
  }

  // Flood-fill pass 2: verify endRoom stairs/boss are reachable (once doors/secrets are opened)
  const reach = new Uint8Array(N);
  const queue = [startRoom.cy * w + startRoom.cx];
  reach[queue[0]!] = 1;
  while (queue.length > 0) {
    const curr = queue.pop()!;
    const cx = curr % w;
    const cy = Math.floor(curr / w);
    for (const n of [curr - 1, curr + 1, curr - w, curr + w]) {
      const nx = n % w;
      const ny = Math.floor(n / w);
      if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
      const k = kind[n]!;
      if (
        !reach[n] &&
        k !== TILE_KIND_INDEX['lava'] &&
        (!isWall[n] || k === TILE_KIND_INDEX['secret_door'] || k === TILE_KIND_INDEX['door_closed'] || k === TILE_KIND_INDEX['locked_door'])
      ) {
        reach[n] = 1;
        queue.push(n);
      }
    }
  }
  if (!reach[endRoom.cy * w + endRoom.cx]) {
    // Carve direct fallback tunnel if flood-fill detected unreachable end room
    let cx = startRoom.cx;
    let cy = startRoom.cy;
    while (cx !== endRoom.cx) {
      setTile(cx, cy, 'floor_stone', '.', pal.floorFg, pal.floorBg, true, false);
      cx += cx < endRoom.cx ? 1 : -1;
    }
    while (cy !== endRoom.cy) {
      setTile(cx, cy, 'floor_stone', '.', pal.floorFg, pal.floorBg, true, false);
      cy += cy < endRoom.cy ? 1 : -1;
    }
  }

  applyTallStoneAutotiling(w, h, floorSeed, isWall, kind, glyph, fg, bg, walkable, blocksSight, entrance.theme);

  const entities = populateDungeonEntities(
    entrance,
    floorIndex,
    floorSeed,
    w,
    h,
    walkable,
    startRoom.cx,
    startRoom.cy,
    endRoom.cx,
    endRoom.cy,
    isFinalFloor
  );
  const boss = entities.find((e) => e.kind === 'boss');

  return {
    dungeonId: entrance.id,
    floorIndex,
    width: w,
    height: h,
    theme: entrance.theme,
    isCave: false,
    kind,
    glyph,
    fg,
    bg,
    walkable,
    blocksSight,
    explored: new Uint8Array(N),
    stairsUpX: startRoom.cx,
    stairsUpY: startRoom.cy,
    stairsDownX: endRoom.cx,
    stairsDownY: endRoom.cy,
    entities,
    groundLoot: [],
    bossId: boss?.id,
  };
}

function populateDungeonEntities(
  entrance: DungeonEntranceInfo,
  floorIndex: number,
  seed: number,
  w: number,
  h: number,
  walkable: Uint8Array,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  isFinalFloor: boolean
): WorldEntity[] {
  const rng = mulberry32(seed ^ 0xbeef1234);
  const tier = Math.max(1, entrance.danger + floorIndex);
  const entities: WorldEntity[] = [];

  const rosterByTheme: Record<
    DungeonTheme,
    readonly { name: string; glyph: string; fg: number; ranged?: boolean; status?: 'poison' | 'freeze' | 'burn' | 'bleed' }[]
  > = {
    cave: [
      { name: 'CAVE BAT', glyph: 'b', fg: 8 },
      { name: 'GIANT SPIDER', glyph: 's', fg: 13, status: 'poison' },
      { name: 'STONE TROLL', glyph: 'T', fg: 7 },
    ],
    mine: [
      { name: 'KOBOLD SAPPER', glyph: 'k', fg: 6, ranged: true },
      { name: 'RUST GOLEM', glyph: 'G', fg: 6 },
      { name: 'TUNNEL RAT', glyph: 'r', fg: 7 },
    ],
    frozen_crypt: [
      { name: 'FROST SKELETON', glyph: 's', fg: 11, status: 'freeze' },
      { name: 'ICE WRAITH', glyph: 'W', fg: 15, ranged: true, status: 'freeze' },
      { name: 'RIME GHOUL', glyph: 'g', fg: 3 },
    ],
    desert_tomb: [
      { name: 'TOMB SCARAB', glyph: 'c', fg: 14, status: 'poison' },
      { name: 'WRAPPED MUMMY', glyph: 'M', fg: 14 },
      { name: 'SAND ARCHER', glyph: 'a', fg: 6, ranged: true },
    ],
    swamp_barrow: [
      { name: 'DROWNED DEAD', glyph: 'z', fg: 2, status: 'poison' },
      { name: 'BOG LEECH', glyph: 'l', fg: 10, status: 'bleed' },
      { name: 'MIRE HAG', glyph: 'H', fg: 13, ranged: true },
    ],
    volcanic_forge: [
      { name: 'FIRE IMP', glyph: 'i', fg: 12, ranged: true, status: 'burn' },
      { name: 'OBSIDIAN GOLEM', glyph: 'G', fg: 4 },
      { name: 'EMBER HOUND', glyph: 'h', fg: 14, status: 'burn' },
    ],
    sunken_ruin: [
      { name: 'GIANT CRAB', glyph: 'C', fg: 12 },
      { name: 'ABYSSAL EEL', glyph: 'e', fg: 11, status: 'poison' },
      { name: 'DROWNED SENTRY', glyph: 's', fg: 3 },
    ],
    fey_grove: [
      { name: 'THORN SPRITE', glyph: 'f', fg: 13, ranged: true },
      { name: 'MOSS BEAST', glyph: 'B', fg: 10 },
      { name: 'WILD STAG', glyph: 'd', fg: 14 },
    ],
    castle_dungeon: [
      { name: 'DUNGEON GUARD', glyph: 'g', fg: 7 },
      { name: 'CHAINED WRAITH', glyph: 'W', fg: 13 },
      { name: 'EXECUTIONER', glyph: 'E', fg: 12, status: 'bleed' },
    ],
    ancient_ruin: [
      { name: 'CRYPT SKELETON', glyph: 's', fg: 15 },
      { name: 'CULT ACOLYTE', glyph: 'c', fg: 12, ranged: true },
      { name: 'BONE KNIGHT', glyph: 'K', fg: 7, status: 'bleed' },
    ],
  };

  const pool = rosterByTheme[entrance.theme];
  const openSpots: Array<{ x: number; y: number }> = [];
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (!walkable[y * w + x]) continue;
      if (Math.hypot(x - startX, y - startY) < 6) continue;
      openSpots.push({ x, y });
    }
  }

  const mobCount = Math.min(openSpots.length, 10 + floorIndex * 3);
  for (let i = 0; i < mobCount; i++) {
    const sp = openSpots[Math.floor(rng() * openSpots.length)]!;
    const tmpl = pool[Math.floor(rng() * pool.length)]!;
    const hp = 14 + tier * 7 + Math.floor(rng() * 6);
    entities.push({
      id: `${entrance.id}_f${floorIndex}_m${i}`,
      name: tmpl.name,
      kind: 'monster',
      glyph: tmpl.glyph,
      fg: tmpl.fg,
      x: sp.x,
      y: sp.y,
      homeX: sp.x,
      homeY: sp.y,
      hp,
      maxHp: hp,
      atk: 4 + tier * 2,
      def: 1 + Math.floor(tier * 0.7),
      speed: tmpl.ranged ? 2.6 : 3.1,
      aggroRadius: 9,
      leashRadius: 16,
      hostile: true,
      fleeLowHp: false,
      packFlanker: false,
      ranged: !!tmpl.ranged,
      appliesStatus: tmpl.status,
      dangerTier: tier,
      expReward: 15 + tier * 8,
      goldDrop: 3 + tier * 3,
      attackCooldown: 0,
      telegraphTimer: 0,
      hitFlashTimer: 0,
      moveAccum: 0,
      aiTimer: rng(),
      status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
      alive: true,
    });
  }

  if (isFinalFloor) {
    const bossHp = 55 + tier * 16;
    const bossNames: Record<DungeonTheme, string> = {
      cave: 'BROODMOTHER ARACH',
      mine: 'FORGEWARDEN KARG',
      frozen_crypt: 'LICH LORD VEYL',
      desert_tomb: 'PHARAOH KHEM-RA',
      swamp_barrow: 'MIRE KING MORGUL',
      volcanic_forge: 'CINDER TITAN',
      sunken_ruin: 'ABYSSAL LEVIATHAN',
      fey_grove: 'ELDER HEARTWOOD',
      castle_dungeon: 'WARDEN MALAKOR',
      ancient_ruin: 'ECHO SOVEREIGN',
    };
    const bName = bossNames[entrance.theme];
    entities.push({
      id: `${entrance.id}_boss`,
      name: bName,
      kind: 'boss',
      glyph: 'Ω',
      fg: 12,
      x: endX,
      y: endY,
      homeX: endX,
      homeY: endY,
      hp: bossHp,
      maxHp: bossHp,
      atk: 8 + tier * 3,
      def: 3 + tier,
      speed: 2.8,
      aggroRadius: 11,
      leashRadius: 18,
      hostile: true,
      fleeLowHp: false,
      packFlanker: false,
      ranged: true,
      appliesStatus: entrance.theme === 'frozen_crypt' ? 'freeze' : entrance.theme === 'volcanic_forge' ? 'burn' : 'bleed',
      dangerTier: tier + 2,
      expReward: 90 + tier * 30,
      goldDrop: 45 + tier * 15,
      attackCooldown: 0,
      telegraphTimer: 0,
      hitFlashTimer: 0,
      moveAccum: 0,
      aiTimer: 0,
      bossPhase: 1,
      uniqueDropId: `boss_relic_${entrance.id}`,
      status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
      alive: true,
    });
  }

  return entities;
}
