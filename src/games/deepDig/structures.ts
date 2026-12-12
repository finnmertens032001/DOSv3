import { BlockId } from './constants';
import { BLOCKS, ITEMS } from './data';
import {
  LOOT_TABLES,
  STRUCTURE_TEMPLATES,
  type LootTableId,
  type StructureKind,
} from './tables';
import type { WorldGrid } from './worldGen';

/**
 * ============================================================================
 * DEEP DIG — DATA-DRIVEN WORLD STRUCTURES, LOOT ROLLS & ROOM HOUSING VALIDATOR
 * ============================================================================
 */

export interface ChestItemSpec {
  itemId: string;
  count: number;
  durability?: number;
}

export interface PlacedStructure {
  kind: StructureKind;
  name: string;
  tx: number;
  ty: number;
  w: number;
  h: number;
}

export function rollLootTable(
  tableId: LootTableId,
  rand: () => number,
  rolls = 5
): Array<ChestItemSpec | null> {
  const slots: Array<ChestItemSpec | null> = Array.from({ length: 16 }, () => null);
  const table = LOOT_TABLES[tableId];
  if (!table || table.length === 0) return slots;

  // Boss tables guarantee all listed drops
  if (tableId === 'boss_colossus' || tableId === 'boss_wyrm') {
    let slotIdx = 0;
    for (const entry of table) {
      if (slotIdx >= slots.length) break;
      const count = entry.min + Math.floor(rand() * (entry.max - entry.min + 1));
      if (count > 0) {
        const def = ITEMS[entry.itemId];
        slots[slotIdx++] = {
          itemId: entry.itemId,
          count,
          durability: def?.maxDurability,
        };
      }
    }
    return slots;
  }

  let totalWeight = 0;
  for (const e of table) totalWeight += e.weight;
  if (totalWeight <= 0) return slots;

  let slotCursor = 0;
  for (let r = 0; r < rolls && slotCursor < slots.length; r++) {
    let pick = rand() * totalWeight;
    let chosen = table[0]!;
    for (const entry of table) {
      pick -= entry.weight;
      if (pick <= 0) {
        chosen = entry;
        break;
      }
    }
    const count = chosen.min + Math.floor(rand() * (chosen.max - chosen.min + 1));
    if (count <= 0) continue;
    const def = ITEMS[chosen.itemId];
    slots[slotCursor++] = {
      itemId: chosen.itemId,
      count,
      durability: def?.maxDurability,
    };
  }
  return slots;
}

export function placeStructureTemplate(
  world: WorldGrid,
  chestsMap: Map<number, Array<ChestItemSpec | null>>,
  kind: StructureKind,
  centerX: number,
  bottomY: number,
  rand: () => number
): PlacedStructure | null {
  const tpl = STRUCTURE_TEMPLATES[kind];
  if (!tpl) return null;

  const h = tpl.rows.length;
  const w = tpl.rows[0]?.length ?? 0;
  if (w === 0 || h === 0) return null;

  const x0 = Math.round(centerX - Math.floor(w / 2));
  const y0 = Math.round(bottomY - h + 1);

  if (x0 < 3 || x0 + w >= world.width - 3 || y0 < 4 || y0 + h >= world.height - 4) {
    return null;
  }

  for (let ry = 0; ry < h; ry++) {
    const row = tpl.rows[ry]!;
    for (let rx = 0; rx < w; rx++) {
      const ch = row[rx] ?? '.';
      if (ch === '.') continue;
      const gx = x0 + rx;
      const gy = y0 + ry;
      const idx = gy * world.width + gx;
      if (world.blocks[idx] === BlockId.BEDROCK) continue;

      world.walls[idx] = tpl.wallFill;
      world.meta[idx] = 0;

      let block: BlockId = BlockId.AIR;
      switch (ch) {
        case ' ':
          block = BlockId.AIR;
          break;
        case 'B':
          block = BlockId.STONE_BRICKS;
          break;
        case 'K':
          block = BlockId.CRACKED_BRICKS;
          break;
        case 'P':
          block = BlockId.PLANKS;
          break;
        case 'F':
          block = BlockId.FENCE;
          break;
        case 'W':
          block = BlockId.WOOD_LOG;
          break;
        case 'T':
          block = BlockId.TORCH;
          break;
        case 'C':
          block = BlockId.CHEST;
          if (tpl.lootTable) {
            chestsMap.set(idx, rollLootTable(tpl.lootTable, rand, 4 + Math.floor(rand() * 3)));
          }
          break;
        case 'D':
          block = BlockId.DOOR_CLOSED;
          break;
        case 'A':
          block = BlockId.ALTAR;
          break;
        case 'R':
          block = BlockId.RAIL;
          break;
        case 'S':
          block = BlockId.BOOKSHELF;
          break;
        case 't':
          block = BlockId.TABLE;
          break;
        case 'h':
          block = BlockId.CHAIR;
          break;
        case 'L':
          block = BlockId.LAMP_ON;
          break;
        default:
          block = BlockId.AIR;
      }
      world.blocks[idx] = block;
    }
  }

  // Stabilize foundation under structure bottom edge so nothing floats over caves
  const baseRow = y0 + h;
  const foundationBlock =
    kind === 'surface_ruin' || kind === 'mineshaft' ? BlockId.COBBLESTONE : BlockId.STONE_BRICKS;
  for (let rx = 0; rx < w; rx++) {
    const gx = x0 + rx;
    for (let d = 0; d < 3; d++) {
      const gy = baseRow + d;
      if (gy >= world.height - 2) break;
      const idx = gy * world.width + gx;
      const cur = world.blocks[idx] as BlockId;
      if (cur === BlockId.AIR || BLOCKS[cur].liquid) {
        world.blocks[idx] = foundationBlock;
        world.walls[idx] = tpl.wallFill;
      } else {
        break;
      }
    }
  }

  // Ensure a 2-tile tall doorway clearance outside the door if buried
  for (let ry = 0; ry < h; ry++) {
    const row = tpl.rows[ry]!;
    for (let rx = 0; rx < w; rx++) {
      if (row[rx] !== 'D') continue;
      const doorX = x0 + rx;
      const doorY = y0 + ry;
      const dir = rx === 0 ? -1 : 1;
      const outX = doorX + dir;
      if (outX > 2 && outX < world.width - 2) {
        for (let oy = -1; oy <= 0; oy++) {
          const gy = doorY + oy;
          if (gy > 2 && gy < world.height - 3) {
            const oIdx = gy * world.width + outX;
            if (BLOCKS[world.blocks[oIdx] as BlockId].solid) {
              world.blocks[oIdx] = BlockId.AIR;
            }
          }
        }
      }
    }
  }

  return {
    kind,
    name: tpl.name,
    tx: x0,
    ty: y0,
    w,
    h,
  };
}

export function placeWorldStructures(
  world: WorldGrid,
  chestsMap: Map<number, Array<ChestItemSpec | null>>,
  rand: () => number
): void {
  const { width, height, surfaceY } = world;
  const placed: PlacedStructure[] = [];
  const spawnCenter = Math.floor(width * 0.5);

  const overlapsExisting = (cx: number, cy: number, padX = 18, padY = 10): boolean => {
    for (const s of placed) {
      const scx = s.tx + s.w * 0.5;
      const scy = s.ty + s.h * 0.5;
      if (Math.abs(cx - scx) < padX && Math.abs(cy - scy) < padY) return true;
    }
    return false;
  };

  // 1. Surface Ruins (1..4 depending on world width)
  const ruinCount = Math.max(1, Math.min(5, Math.floor(width / 220)));
  for (let i = 0; i < ruinCount; i++) {
    for (let attempt = 0; attempt < 16; attempt++) {
      const cx = 18 + Math.floor(rand() * (width - 36));
      if (Math.abs(cx - spawnCenter) < 26) continue;
      const sy = surfaceY[cx]!;
      const topBlock = world.blocks[sy * width + cx] as BlockId;
      if (BLOCKS[topBlock].liquid) continue;
      if (overlapsExisting(cx, sy, 20, 10)) continue;
      const p = placeStructureTemplate(world, chestsMap, 'surface_ruin', cx, sy, rand);
      if (p) {
        placed.push(p);
        break;
      }
    }
  }

  // 2. Abandoned Mineshafts
  const mineCount = Math.max(1, Math.min(6, Math.floor(width / 200)));
  for (let i = 0; i < mineCount; i++) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const cx = 20 + Math.floor(rand() * (width - 40));
      const sy = surfaceY[cx]!;
      const yMin = sy + 16;
      const yMax = Math.floor(height * 0.56);
      if (yMax <= yMin) continue;
      const cy = yMin + Math.floor(rand() * (yMax - yMin));
      if (overlapsExisting(cx, cy, 20, 10)) continue;
      const p = placeStructureTemplate(world, chestsMap, 'mineshaft', cx, cy, rand);
      if (p) {
        placed.push(p);
        break;
      }
    }
  }

  // 3. Underground Ruins
  const ugRuinCount = Math.max(1, Math.min(5, Math.floor(width / 240)));
  for (let i = 0; i < ugRuinCount; i++) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const cx = 20 + Math.floor(rand() * (width - 40));
      const yMin = Math.max(surfaceY[cx]! + 24, Math.floor(height * 0.36));
      const yMax = Math.floor(height * 0.68);
      if (yMax <= yMin) continue;
      const cy = yMin + Math.floor(rand() * (yMax - yMin));
      if (overlapsExisting(cx, cy, 20, 10)) continue;
      const p = placeStructureTemplate(world, chestsMap, 'underground_ruin', cx, cy, rand);
      if (p) {
        placed.push(p);
        break;
      }
    }
  }

  // 4. Shadow Crypts
  const cryptCount = Math.max(1, Math.min(4, Math.floor(width / 300)));
  for (let i = 0; i < cryptCount; i++) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const cx = 20 + Math.floor(rand() * (width - 40));
      const yMin = Math.max(surfaceY[cx]! + 28, Math.floor(height * 0.52));
      const yMax = height - 12;
      if (yMax <= yMin) continue;
      const cy = yMin + Math.floor(rand() * (yMax - yMin));
      if (overlapsExisting(cx, cy, 22, 12)) continue;
      const p = placeStructureTemplate(world, chestsMap, 'crypt', cx, cy, rand);
      if (p) {
        placed.push(p);
        break;
      }
    }
  }

  // 5. Guaranteed Deep Boss Altar Shrine
  for (let attempt = 0; attempt < 24; attempt++) {
    const cx =
      attempt < 8
        ? Math.floor(spawnCenter + (rand() - 0.5) * Math.min(120, width * 0.4))
        : 22 + Math.floor(rand() * (width - 44));
    const safeCx = Math.max(16, Math.min(width - 16, cx));
    const yMin = Math.max(surfaceY[safeCx]! + 24, Math.floor(height * 0.55));
    const yMax = height - 10;
    if (yMax <= yMin) continue;
    const cy = yMin + Math.floor(rand() * (yMax - yMin));
    if (overlapsExisting(safeCx, cy, 18, 9) && attempt < 20) continue;
    const p = placeStructureTemplate(world, chestsMap, 'altar', safeCx, cy, rand);
    if (p) {
      placed.push(p);
      break;
    }
  }

  world.structuresPlaced = placed;
}

export interface RoomCheckResult {
  validShelter: boolean;
  validNpcHouse: boolean;
  interiorCount: number;
  hasDoor: boolean;
  hasLight: boolean;
  hasTable: boolean;
  hasChair: boolean;
  centerX: number;
  centerY: number;
}

export function checkValidRoomHousing(
  world: WorldGrid,
  startX: number,
  startY: number
): RoomCheckResult {
  const empty: RoomCheckResult = {
    validShelter: false,
    validNpcHouse: false,
    interiorCount: 0,
    hasDoor: false,
    hasLight: false,
    hasTable: false,
    hasChair: false,
    centerX: startX,
    centerY: startY,
  };
  if (startX < 1 || startX >= world.width - 1 || startY < 1 || startY >= world.height - 1) {
    return empty;
  }
  const startBlock = world.blocks[startY * world.width + startX] as BlockId;
  if (BLOCKS[startBlock].solid) return empty;

  const MAX_FLOOD = 150;
  const visited = new Set<number>();
  const queue: number[] = [];
  const startIdx = startY * world.width + startX;
  visited.add(startIdx);
  queue.push(startIdx);

  let leaked = false;
  let allWalled = true;
  let hasDoor = false;
  let hasLight = false;
  let hasTable = false;
  let hasChair = false;
  let sumX = 0;
  let sumY = 0;

  while (queue.length > 0) {
    const idx = queue.pop()!;
    const x = idx % world.width;
    const y = Math.floor(idx / world.width);
    sumX += x;
    sumY += y;

    if (world.walls[idx] === BlockId.AIR) {
      allWalled = false;
    }
    const b = world.blocks[idx] as BlockId;
    if (b === BlockId.DOOR_OPEN || b === BlockId.TRAPDOOR_OPEN || b === BlockId.TRAPDOOR_CLOSED) {
      hasDoor = true;
    }
    if (
      b === BlockId.TORCH ||
      b === BlockId.LAMP_ON ||
      b === BlockId.CHANDELIER ||
      b === BlockId.FURNACE_LIT
    ) {
      hasLight = true;
    }
    if (b === BlockId.TABLE || b === BlockId.WORKBENCH) {
      hasTable = true;
    }
    if (b === BlockId.CHAIR || b === BlockId.BED) {
      hasChair = true;
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dy] of dirs) {
      const nx = x + dx!;
      const ny = y + dy!;
      if (nx <= 0 || nx >= world.width - 1 || ny <= 0 || ny >= world.height - 1) {
        leaked = true;
        continue;
      }
      const nIdx = ny * world.width + nx;
      const nb = world.blocks[nIdx] as BlockId;
      if (nb === BlockId.DOOR_CLOSED || nb === BlockId.TRAPDOOR_CLOSED) {
        hasDoor = true;
        continue;
      }
      if (BLOCKS[nb].solid) continue;
      if (!visited.has(nIdx)) {
        visited.add(nIdx);
        if (visited.size > MAX_FLOOD) {
          leaked = true;
          break;
        }
        queue.push(nIdx);
      }
    }
    if (leaked) break;
  }

  if (leaked || !allWalled || visited.size < 6) {
    return empty;
  }

  const validShelter = hasDoor && hasLight;
  const validNpcHouse = validShelter && hasTable && hasChair;
  return {
    validShelter,
    validNpcHouse,
    interiorCount: visited.size,
    hasDoor,
    hasLight,
    hasTable,
    hasChair,
    centerX: Math.round(sumX / visited.size),
    centerY: Math.round(sumY / visited.size),
  };
}
