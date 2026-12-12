import {
  ArmorSlotKind,
  BiomeId,
  BlockId,
  Col,
  DAY_LENGTH,
  LOGIC_DT,
  MAX_REACH_TILES,
  TILE_SIZE,
  ToolKind,
  ToolTier,
  VIEW_TILES_X,
  VIEW_TILES_Y,
  type DifficultyLevel,
  type GameMode,
  type WeatherKind,
} from './constants';
import {
  BLOCKS,
  FUELS,
  ITEMS,
  RECIPES,
  SMELTING_RECIPES,
  type CraftRecipe,
} from './data';
import {
  addFloatingText,
  performPlayerAttack,
  spawnMob,
  spawnProjectile,
  stepMobsAndCombat,
  tryInteractMobAtAim,
  trySummonBoss,
  type FloatingText,
  type MobEntity,
  type ProjectileEntity,
} from './combat';
import { getDayNightState, IncrementalLightingEngine } from './lighting';
import type { SavedBlueprint } from './saveDb';
import { ACHIEVEMENTS, MOB_DEFS, type MobKind } from './tables';
import { markExplored, updateColumnSkyClear, type WorldGrid } from './worldGen';

/**
 * ============================================================================
 * DEEP DIG — FIXED 30 FPS SIMULATION (PHYSICS, COMBAT, MOBS, CREATIVE, DYES,
 * WIRING, WEATHER, ACHIEVEMENTS, FARMING, FURNACES, CHESTS & DEBUG CONSOLE)
 * Pure decoupled simulation module shared by runtime and Node unit tests.
 * ============================================================================
 */

export interface ItemStack {
  itemId: string;
  count: number;
  durability?: number;
}

export interface FurnaceEntity {
  input: ItemStack | null;
  fuel: ItemStack | null;
  output: ItemStack | null;
  burnLeft: number;
  burnMax: number;
  cookProgress: number;
  cookMax: number;
}

export interface DroppedItem {
  id: number;
  itemId: string;
  count: number;
  durability?: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  ageTicks: number;
}

export interface PlayerState {
  px: number; // hitbox top-left x in pixels (width = 6)
  py: number; // hitbox top-left y in pixels (height = 14)
  vx: number;
  vy: number;
  facing: -1 | 1;
  grounded: boolean;
  inWater: boolean;
  inLava: boolean;
  onLadder: boolean;
  dropThroughTicks: number;
  fallPeakY: number;
  hp: number;
  maxHp: number;
  hunger: number;
  maxHunger: number;
  air: number;
  maxAir: number;
  hungerTickAccum: number;
  regenTickAccum: number;
  hurtCooldown: number;
  attackCooldown: number;
  walkDistPx: number;
  swingTicks: number;
  eatTicks: number;
  eatingItemId: string | null;
  dead: boolean;
  flying: boolean;
  jumpTapTicks: number;
  ridingCart: boolean;
  respawnX: number;
  respawnY: number;
  selectedHotbar: number;
  slots: Array<ItemStack | null>;
  armor: [ItemStack | null, ItemStack | null, ItemStack | null, ItemStack | null];
}

export interface GameOptions {
  hungerEnabled: boolean;
  keepInventoryOnDeath: boolean;
  mode: GameMode;
  difficulty: DifficultyLevel;
}

export interface MiningProgress {
  tx: number;
  ty: number;
  elapsed: number;
  total: number;
}

export interface SimSoundEvent {
  type:
    | 'mine_tick'
    | 'break'
    | 'place'
    | 'pickup'
    | 'craft'
    | 'door'
    | 'hurt'
    | 'tool_break'
    | 'crackle'
    | 'sizzle'
    | 'eat'
    | 'day_chime'
    | 'death'
    | 'achievement';
  pitch?: number;
}

export interface SelectionBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface DeepDigSim {
  world: WorldGrid;
  lighting: IncrementalLightingEngine;
  player: PlayerState;
  options: GameOptions;
  worldTimeSec: number;
  playTimeSec: number;
  tickCount: number;
  wallMode: boolean;
  aimTx: number;
  aimTy: number;
  aimInReach: boolean;
  mining: MiningProgress | null;
  blockedMineFeet: boolean;
  drops: DroppedItem[];
  nextDropId: number;
  chests: Map<number, Array<ItemStack | null>>;
  furnaces: Map<number, FurnaceEntity>;
  autoOpenedDoors: Set<number>;
  activeLiquidSet: Set<number>;
  lastDayPeriod: string;
  soundQueue: SimSoundEvent[];
  // Part C & D Extensions
  mobs: MobEntity[];
  nextMobId: number;
  projectiles: ProjectileEntity[];
  nextProjId: number;
  floatingTexts: FloatingText[];
  pendingPlayerDamage: number;
  pendingMobDrops: Array<{ itemId: string; count: number; tx: number; ty: number; durability?: number }>;
  pendingStats: string[];
  activeNpcId: number | null;
  weather: WeatherKind;
  weatherTimer: number;
  lightningFlash: number;
  achievementsUnlocked: Set<string>;
  achievementStats: Record<string, number>;
  collectedItems: Set<string>;
  creativeUsed: boolean;
  visitedStructures: Set<string>;
  unlockedQueue: Array<{ id: string; name: string; desc: string }>;
  blueprints: SavedBlueprint[];
  selection: SelectionBox | null;
  clipboard: SavedBlueprint | null;
  hardcoreDeletePending: boolean;
}

export const PLAYER_W = 6;
export const PLAYER_H = 14;
const FURNACE_COOK_TICKS = 150; // 5s @ 30 FPS
const MAX_WORLD_DROPS = 300;

export function createInitialPlayer(world: WorldGrid): PlayerState {
  const slots: Array<ItemStack | null> = new Array(36).fill(null);
  const starterKit = world.creationOptions?.starterKit ?? true;
  const mode = world.creationOptions?.mode ?? 'survival';

  if (mode === 'creative') {
    slots[0] = { itemId: 'diamond_pickaxe', count: 1, durability: ITEMS.diamond_pickaxe!.maxDurability };
    slots[1] = { itemId: 'diamond_sword', count: 1, durability: ITEMS.diamond_sword!.maxDurability };
    slots[2] = { itemId: 'stone_bricks', count: 64 };
    slots[3] = { itemId: 'planks', count: 64 };
    slots[4] = { itemId: 'torch', count: 64 };
    slots[5] = { itemId: 'colored_glass', count: 64 };
    slots[6] = { itemId: 'dye_cyan', count: 64 };
    slots[7] = { itemId: 'wire_tool', count: 1 };
    slots[8] = { itemId: 'rail', count: 64 };
  } else if (starterKit) {
    slots[0] = {
      itemId: 'wood_pickaxe',
      count: 1,
      durability: ITEMS.wood_pickaxe!.maxDurability,
    };
    slots[1] = { itemId: 'torch', count: 8 };
    slots[2] = { itemId: 'apple', count: 4 };
  }

  const px = world.spawnX * TILE_SIZE + 1;
  const py = world.spawnY * TILE_SIZE - PLAYER_H;

  return {
    px,
    py,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: false,
    inWater: false,
    inLava: false,
    onLadder: false,
    dropThroughTicks: 0,
    fallPeakY: py,
    hp: 20,
    maxHp: 20,
    hunger: 20,
    maxHunger: 20,
    air: 20,
    maxAir: 20,
    hungerTickAccum: 0,
    regenTickAccum: 0,
    hurtCooldown: 0,
    attackCooldown: 0,
    walkDistPx: 0,
    swingTicks: 0,
    eatTicks: 0,
    eatingItemId: null,
    dead: false,
    flying: false,
    jumpTapTicks: 0,
    ridingCart: false,
    respawnX: world.spawnX,
    respawnY: world.spawnY,
    selectedHotbar: 0,
    slots,
    armor: [null, null, null, null],
  };
}

export function createSimulation(
  world: WorldGrid,
  options?: Partial<GameOptions>
): DeepDigSim {
  const lighting = new IncrementalLightingEngine();
  const worldTimeSec = DAY_LENGTH * 0.22; // Mid-morning start
  const dn = getDayNightState(worldTimeSec);
  const resolvedOpts: GameOptions = {
    hungerEnabled: world.creationOptions?.hungerEnabled ?? true,
    keepInventoryOnDeath: world.creationOptions?.keepInventoryOnDeath ?? false,
    mode: world.creationOptions?.mode ?? 'survival',
    difficulty: world.creationOptions?.difficulty ?? 'normal',
    ...options,
  };
  const player = createInitialPlayer(world);

  // Copy structure loot chests generated with the world into runtime chest map
  const chests = new Map<number, Array<ItemStack | null>>();
  if (world.chestsFromGen) {
    for (const [idx, genSlots] of world.chestsFromGen.entries()) {
      const padded: Array<ItemStack | null> = new Array(27).fill(null);
      for (let i = 0; i < Math.min(27, genSlots.length); i++) {
        const g = genSlots[i];
        if (g) padded[i] = { ...g };
      }
      chests.set(idx, padded);
    }
  }

  const sim: DeepDigSim = {
    world,
    lighting,
    player,
    options: resolvedOpts,
    worldTimeSec,
    playTimeSec: 0,
    tickCount: 0,
    wallMode: false,
    aimTx: world.spawnX + 1,
    aimTy: world.spawnY,
    aimInReach: true,
    mining: null,
    blockedMineFeet: false,
    drops: [],
    nextDropId: 1,
    chests,
    furnaces: new Map(),
    autoOpenedDoors: new Set(),
    activeLiquidSet: new Set(),
    lastDayPeriod: dn.periodLabel,
    soundQueue: [],
    mobs: [],
    nextMobId: 1,
    projectiles: [],
    nextProjId: 1,
    floatingTexts: [],
    pendingPlayerDamage: 0,
    pendingMobDrops: [],
    pendingStats: [],
    activeNpcId: null,
    weather: 'clear',
    weatherTimer: 160,
    lightningFlash: 0,
    achievementsUnlocked: new Set(),
    achievementStats: {},
    collectedItems: new Set(),
    creativeUsed: resolvedOpts.mode === 'creative',
    visitedStructures: new Set(),
    unlockedQueue: [],
    blueprints: [],
    selection: null,
    clipboard: null,
    hardcoreDeletePending: false,
  };

  for (const s of player.slots) {
    if (s) sim.collectedItems.add(s.itemId);
  }
  sim.achievementStats.unique_items_count = sim.collectedItems.size;

  lighting.recomputeFullWorld(world, dn.sunLight);
  return sim;
}

// ----------------------------------------------------------------------------
// ACHIEVEMENTS & STATS HELPERS
// ----------------------------------------------------------------------------

export function incAchievementStat(sim: DeepDigSim, statKey: string, delta = 1): void {
  if (sim.creativeUsed || sim.options.mode === 'creative') return;
  const cur = (sim.achievementStats[statKey] ?? 0) + delta;
  sim.achievementStats[statKey] = cur;
  evaluateAchievements(sim);
}

export function setAchievementStatMax(sim: DeepDigSim, statKey: string, val: number): void {
  if (sim.creativeUsed || sim.options.mode === 'creative') return;
  const cur = sim.achievementStats[statKey] ?? 0;
  if (val > cur) {
    sim.achievementStats[statKey] = val;
    evaluateAchievements(sim);
  }
}

export function recordCollectedItem(sim: DeepDigSim, itemId: string): void {
  if (!itemId || !ITEMS[itemId]) return;
  if (!sim.collectedItems.has(itemId)) {
    sim.collectedItems.add(itemId);
    setAchievementStatMax(sim, 'unique_items_count', sim.collectedItems.size);
  }
}

export function evaluateAchievements(sim: DeepDigSim): void {
  if (sim.creativeUsed || sim.options.mode === 'creative') return;
  for (const ach of ACHIEVEMENTS) {
    if (sim.achievementsUnlocked.has(ach.id)) continue;
    const val = sim.achievementStats[ach.statKey] ?? 0;
    if (val >= ach.target) {
      sim.achievementsUnlocked.add(ach.id);
      sim.unlockedQueue.push({ id: ach.id, name: ach.name, desc: ach.desc });
      sim.soundQueue.push({ type: 'achievement' });
    }
  }
}

export function setGameMode(sim: DeepDigSim, mode: GameMode): void {
  sim.options.mode = mode;
  if (mode === 'creative') {
    sim.creativeUsed = true;
    sim.player.dead = false;
    sim.player.hp = sim.player.maxHp;
    sim.player.hunger = sim.player.maxHunger;
    sim.player.air = sim.player.maxAir;
  } else {
    sim.player.flying = false;
  }
}

// ----------------------------------------------------------------------------
// INVENTORY & STACK HELPERS
// ----------------------------------------------------------------------------

export function countItemInSlots(slots: ReadonlyArray<ItemStack | null>, itemId: string): number {
  let total = 0;
  for (const s of slots) {
    if (s && s.itemId === itemId) total += s.count;
  }
  return total;
}

export function addItemToSlots(
  slots: Array<ItemStack | null>,
  itemId: string,
  count: number,
  durability?: number
): number {
  const def = ITEMS[itemId];
  if (!def || count <= 0) return count;
  let remaining = count;

  if (def.maxStack > 1) {
    for (let i = 0; i < slots.length && remaining > 0; i++) {
      const s = slots[i];
      if (s && s.itemId === itemId && s.count < def.maxStack) {
        const take = Math.min(remaining, def.maxStack - s.count);
        s.count += take;
        remaining -= take;
      }
    }
  }

  for (let i = 0; i < slots.length && remaining > 0; i++) {
    if (!slots[i]) {
      const take = Math.min(remaining, def.maxStack);
      slots[i] = {
        itemId,
        count: take,
        durability:
          durability !== undefined
            ? durability
            : def.maxDurability !== undefined
              ? def.maxDurability
              : undefined,
      };
      remaining -= take;
    }
  }

  return remaining;
}

export function consumeItemFromSlots(
  slots: Array<ItemStack | null>,
  itemId: string,
  count: number
): boolean {
  if (countItemInSlots(slots, itemId) < count) return false;
  let left = count;
  for (let i = 0; i < slots.length && left > 0; i++) {
    const s = slots[i];
    if (!s || s.itemId !== itemId) continue;
    if (s.count <= left) {
      left -= s.count;
      slots[i] = null;
    } else {
      s.count -= left;
      left = 0;
    }
  }
  return true;
}

export function getPlayerDefense(player: PlayerState): number {
  let def = 0;
  for (const a of player.armor) {
    if (a) def += ITEMS[a.itemId]?.armorDefense ?? 0;
  }
  return def;
}

export function createEmptyChest(): Array<ItemStack | null> {
  return new Array(27).fill(null);
}

export function createEmptyFurnace(): FurnaceEntity {
  return {
    input: null,
    fuel: null,
    output: null,
    burnLeft: 0,
    burnMax: 0,
    cookProgress: 0,
    cookMax: FURNACE_COOK_TICKS,
  };
}

// ----------------------------------------------------------------------------
// CRAFTING
// ----------------------------------------------------------------------------

export function isStationNearPlayer(
  world: WorldGrid,
  player: PlayerState,
  targetBlock: BlockId,
  radius = 4
): boolean {
  const cx = Math.floor((player.px + PLAYER_W * 0.5) / TILE_SIZE);
  const cy = Math.floor((player.py + PLAYER_H * 0.5) / TILE_SIZE);
  for (let dy = -radius; dy <= radius; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= world.height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= world.width) continue;
      if (world.blocks[y * world.width + x] === targetBlock) {
        return true;
      }
    }
  }
  return false;
}

export function getVisibleRecipes(sim: DeepDigSim): CraftRecipe[] {
  const hasBench = isStationNearPlayer(sim.world, sim.player, BlockId.WORKBENCH, 4);
  return RECIPES.filter((r) => r.station === 'hand' || (r.station === 'workbench' && hasBench));
}

export function canCraftRecipe(slots: ReadonlyArray<ItemStack | null>, recipe: CraftRecipe): boolean {
  for (const ing of recipe.ingredients) {
    if (countItemInSlots(slots, ing.itemId) < ing.count) return false;
  }
  const copy = slots.map((s) => (s ? { ...s } : null));
  for (const ing of recipe.ingredients) {
    consumeItemFromSlots(copy, ing.itemId, ing.count);
  }
  return addItemToSlots(copy, recipe.outItem, recipe.outCount) === 0;
}

export function craftRecipe(sim: DeepDigSim, recipe: CraftRecipe): boolean {
  if (sim.options.mode !== 'creative' && !canCraftRecipe(sim.player.slots, recipe)) return false;
  if (sim.options.mode !== 'creative') {
    for (const ing of recipe.ingredients) {
      consumeItemFromSlots(sim.player.slots, ing.itemId, ing.count);
    }
  }
  addItemToSlots(sim.player.slots, recipe.outItem, recipe.outCount);
  recordCollectedItem(sim, recipe.outItem);
  if (recipe.outItem === 'workbench') incAchievementStat(sim, 'workbenches_crafted');
  if (recipe.outItem === 'furnace') incAchievementStat(sim, 'furnaces_crafted');
  if (ITEMS[recipe.outItem]?.toolKind === ToolKind.PICKAXE) {
    incAchievementStat(sim, 'pickaxes_crafted');
  }
  sim.soundQueue.push({ type: 'craft' });
  return true;
}

// ----------------------------------------------------------------------------
// FURNACE TICKING
// ----------------------------------------------------------------------------

function stepFurnaces(sim: DeepDigSim, sunLight: 0 | 1 | 2 | 3): void {
  const { world } = sim;
  for (const [idx, furn] of sim.furnaces.entries()) {
    const tx = idx % world.width;
    const ty = (idx - tx) / world.width;
    const prevLit = furn.burnLeft > 0;

    if (furn.burnLeft > 0) {
      furn.burnLeft--;
    }

    const smOutputId = furn.input ? SMELTING_RECIPES[furn.input.itemId] : undefined;
    const canOutput =
      smOutputId !== undefined &&
      (!furn.output ||
        (furn.output.itemId === smOutputId && furn.output.count < (ITEMS[smOutputId]?.maxStack ?? 64)));

    if (canOutput && furn.input) {
      if (furn.burnLeft <= 0 && furn.fuel) {
        const smelts = FUELS[furn.fuel.itemId] ?? 0;
        if (smelts > 0) {
          const burnTicks = Math.round(smelts * FURNACE_COOK_TICKS);
          furn.burnLeft = burnTicks;
          furn.burnMax = burnTicks;
          furn.fuel.count--;
          if (furn.fuel.count <= 0) furn.fuel = null;
        }
      }

      if (furn.burnLeft > 0) {
        furn.cookProgress++;
        if (sim.tickCount % 24 === 0) {
          const dist = Math.abs(tx * 8 - sim.player.px) + Math.abs(ty * 8 - sim.player.py);
          if (dist < 160) sim.soundQueue.push({ type: 'crackle' });
        }
        if (furn.cookProgress >= furn.cookMax) {
          furn.cookProgress = 0;
          furn.input.count--;
          if (furn.input.count <= 0) furn.input = null;
          if (!furn.output) {
            furn.output = { itemId: smOutputId, count: 1 };
          } else {
            furn.output.count++;
          }
          if (smOutputId === 'iron_ingot') incAchievementStat(sim, 'iron_smelted');
          if (smOutputId === 'cooked_meat' || smOutputId === 'cooked_fish') {
            incAchievementStat(sim, 'food_cooked');
          }
        }
      } else {
        furn.cookProgress = Math.max(0, furn.cookProgress - 2);
      }
    } else {
      furn.cookProgress = 0;
    }

    const nowLit = furn.burnLeft > 0;
    if (nowLit !== prevLit) {
      const curBlock = world.blocks[idx] as BlockId;
      if (curBlock === BlockId.FURNACE || curBlock === BlockId.FURNACE_LIT) {
        world.blocks[idx] = nowLit ? BlockId.FURNACE_LIT : BlockId.FURNACE;
        sim.lighting.updateAroundBlock(world, tx, ty, sunLight, 10);
      }
    }
  }
}

// ----------------------------------------------------------------------------
// DROPPED ITEMS
// ----------------------------------------------------------------------------

function isDropTileSolid(world: WorldGrid, px: number, py: number): boolean {
  const tx = Math.floor(px / TILE_SIZE);
  const ty = Math.floor(py / TILE_SIZE);
  if (tx < 0 || tx >= world.width || ty >= world.height) return true;
  if (ty < 0) return false;
  const b = world.blocks[ty * world.width + tx] as BlockId;
  return BLOCKS[b].collisionClass === 'SOLID';
}

export function spawnDrop(
  sim: DeepDigSim,
  itemId: string,
  count: number,
  tx: number,
  ty: number,
  durability?: number
): void {
  const def = ITEMS[itemId];
  if (!def || count <= 0) return;

  let px = tx * TILE_SIZE + 4;
  let py = ty * TILE_SIZE + 6;
  let guard = 0;
  while (guard < 6 && isDropTileSolid(sim.world, px, py - 2)) {
    py -= TILE_SIZE;
    guard++;
  }

  let remaining = count;
  if (def.maxStack > 1 && durability === undefined) {
    for (const existing of sim.drops) {
      if (
        existing.itemId === itemId &&
        existing.count < def.maxStack &&
        Math.abs(existing.px - px) < 12 &&
        Math.abs(existing.py - py) < 12
      ) {
        const take = Math.min(remaining, def.maxStack - existing.count);
        existing.count += take;
        remaining -= take;
        if (remaining <= 0) return;
      }
    }
  }

  while (remaining > 0) {
    const stackCnt = Math.min(remaining, def.maxStack);
    remaining -= stackCnt;
    sim.drops.push({
      id: sim.nextDropId++,
      itemId,
      count: stackCnt,
      durability,
      px,
      py,
      vx: (((tx * 31 + sim.nextDropId * 17) % 9) - 4) * 0.22,
      vy: -1.6,
      ageTicks: 0,
    });
  }

  if (sim.drops.length > MAX_WORLD_DROPS) {
    sim.drops.splice(0, sim.drops.length - MAX_WORLD_DROPS);
  }
}

function stepDrops(sim: DeepDigSim): void {
  const { world, player } = sim;
  const pCx = player.px + PLAYER_W * 0.5;
  const pCy = player.py + PLAYER_H * 0.5;

  if (sim.tickCount % 15 === 0 && sim.drops.length > 1) {
    for (let i = 0; i < sim.drops.length; i++) {
      const a = sim.drops[i]!;
      const def = ITEMS[a.itemId];
      if (!def || def.maxStack <= 1 || a.count >= def.maxStack || a.durability !== undefined) continue;
      for (let j = sim.drops.length - 1; j > i; j--) {
        const b = sim.drops[j]!;
        if (
          b.itemId === a.itemId &&
          b.durability === undefined &&
          b.count + a.count <= def.maxStack &&
          Math.abs(a.px - b.px) < 10 &&
          Math.abs(a.py - b.py) < 10
        ) {
          a.count += b.count;
          sim.drops.splice(j, 1);
        }
      }
    }
  }

  for (let i = sim.drops.length - 1; i >= 0; i--) {
    const d = sim.drops[i]!;
    d.ageTicks++;

    let pushTries = 0;
    while (pushTries < 4 && isDropTileSolid(world, d.px, d.py - 1)) {
      d.py -= TILE_SIZE;
      d.vy = 0;
      pushTries++;
    }

    const dx = pCx - d.px;
    const dy = pCy - d.py;
    const dist = Math.hypot(dx, dy);
    if (!player.dead && d.ageTicks > 6 && dist < 24) {
      if (dist < 8) {
        const pickedId = d.itemId;
        const rem = addItemToSlots(player.slots, d.itemId, d.count, d.durability);
        if (rem < d.count) recordCollectedItem(sim, pickedId);
        if (rem === 0) {
          sim.drops.splice(i, 1);
          sim.soundQueue.push({ type: 'pickup' });
          continue;
        }
        d.count = rem;
      } else {
        d.vx = (dx / dist) * 2.1;
        d.vy = (dy / dist) * 2.1;
      }
    } else {
      d.vy = Math.min(3.5, d.vy + 0.22);
      d.vx *= 0.86;
    }

    const nextX = Math.max(2, Math.min(world.width * TILE_SIZE - 2, d.px + d.vx));
    if (!isDropTileSolid(world, nextX, d.py - 1)) {
      d.px = nextX;
    } else {
      d.vx = 0;
    }

    const nextY = Math.max(2, Math.min(world.height * TILE_SIZE - 2, d.py + d.vy));
    if (!isDropTileSolid(world, d.px, nextY)) {
      d.py = nextY;
    } else {
      if (d.vy > 0) {
        d.py = Math.floor(nextY / TILE_SIZE) * TILE_SIZE - 0.1;
      }
      d.vy = 0;
    }
  }
}

export function markActiveArea(sim: DeepDigSim, tx: number, ty: number, radius = 2): void {
  const { world } = sim;
  for (let dy = -radius; dy <= radius; dy++) {
    const y = ty + dy;
    if (y < 0 || y >= world.height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const x = tx + dx;
      if (x < 0 || x >= world.width) continue;
      sim.activeLiquidSet.add(y * world.width + x);
    }
  }
}

export function setWorldBlock(
  sim: DeepDigSim,
  tx: number,
  ty: number,
  blockId: BlockId,
  metaVal = 0
): void {
  const { world } = sim;
  if (tx < 0 || tx >= world.width || ty < 0 || ty >= world.height) return;
  const idx = ty * world.width + tx;
  world.blocks[idx] = blockId;
  world.meta[idx] = metaVal;
  if (blockId === BlockId.AIR) {
    world.paint[idx] = 0;
  }
  updateColumnSkyClear(world, tx);
  const dn = getDayNightState(sim.worldTimeSec);
  sim.lighting.updateAroundBlock(world, tx, ty, dn.sunLight, 10);
  markActiveArea(sim, tx, ty, 2);
}

export function getMiningDurationSec(blockId: BlockId, heldItem: ItemStack | null, creative = false): number {
  const def = BLOCKS[blockId];
  if (def.unbreakable || def.liquid) return creative && blockId !== BlockId.BEDROCK ? 0.01 : Infinity;
  if (creative) return 0.01;
  const itemDef = heldItem ? ITEMS[heldItem.itemId] : undefined;
  const heldTool = itemDef?.toolKind ?? ToolKind.NONE;
  const heldSpeed = itemDef?.toolSpeed ?? 1;
  const heldTier = itemDef?.toolTier ?? ToolTier.NONE;

  if (def.minPickTier && def.minPickTier > 0) {
    if (heldTool === ToolKind.PICKAXE && heldTier >= def.minPickTier) {
      return Math.max(0.12, def.hardness / heldSpeed);
    }
    return def.hardness * 3.5;
  }

  if (def.preferredTool !== ToolKind.NONE && heldTool === def.preferredTool) {
    return Math.max(0.08, def.hardness / heldSpeed);
  }
  return def.hardness;
}

export function canHarvestBlock(blockId: BlockId, heldItem: ItemStack | null): boolean {
  const def = BLOCKS[blockId];
  if (!def.minPickTier) return true;
  const itemDef = heldItem ? ITEMS[heldItem.itemId] : undefined;
  return itemDef?.toolKind === ToolKind.PICKAXE && (itemDef.toolTier ?? 0) >= def.minPickTier;
}

export function isStandingOnTile(player: PlayerState, tx: number, ty: number): boolean {
  if (!player.grounded) return false;
  const bx0 = tx * TILE_SIZE;
  const by0 = ty * TILE_SIZE;
  const horizOverlap = player.px < bx0 + TILE_SIZE && player.px + PLAYER_W > bx0;
  const feetY = player.py + PLAYER_H;
  return horizOverlap && Math.abs(feetY - by0) <= 1.2;
}

function popUnsupportedDecor(sim: DeepDigSim, tx: number, ty: number): void {
  const { world } = sim;
  if (tx < 0 || tx >= world.width || ty < 1 || ty >= world.height) return;
  const idx = ty * world.width + tx;
  const b = world.blocks[idx] as BlockId;

  const needsGround =
    b === BlockId.FLOWER ||
    b === BlockId.TALL_GRASS ||
    b === BlockId.SAPLING ||
    b === BlockId.MUSHROOM ||
    b === BlockId.WHEAT_0 ||
    b === BlockId.WHEAT_1 ||
    b === BlockId.WHEAT_2 ||
    b === BlockId.WHEAT_3 ||
    b === BlockId.DOOR_CLOSED ||
    b === BlockId.DOOR_OPEN ||
    b === BlockId.SIGN ||
    b === BlockId.PRESSURE_PLATE;

  if (needsGround && ty + 1 < world.height) {
    const below = world.blocks[(ty + 1) * world.width + tx] as BlockId;
    if (!BLOCKS[below].solid) {
      const def = BLOCKS[b];
      setWorldBlock(sim, tx, ty, BlockId.AIR);
      sim.autoOpenedDoors.delete(idx);
      world.signs.delete(idx);
      if (def.dropItem) spawnDrop(sim, def.dropItem, def.dropCount, tx, ty);
      return;
    }
  }

  if (b === BlockId.TORCH) {
    const hasWall = world.walls[idx] !== BlockId.AIR;
    let hasSolidNeighbor = false;
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (nx >= 0 && nx < world.width && ny >= 0 && ny < world.height) {
        if (BLOCKS[world.blocks[ny * world.width + nx] as BlockId].solid) {
          hasSolidNeighbor = true;
          break;
        }
      }
    }
    if (!hasWall && !hasSolidNeighbor) {
      setWorldBlock(sim, tx, ty, BlockId.AIR);
      spawnDrop(sim, 'torch', 1, tx, ty);
    }
  }
}

function isLogBlock(b: BlockId): boolean {
  return b === BlockId.WOOD_LOG || b === BlockId.PINE_LOG || b === BlockId.BIRCH_LOG;
}

function fellAttachedTreeAbove(sim: DeepDigSim, rootTx: number, rootTy: number, logBlock: BlockId): void {
  const { world } = sim;
  const trunkTiles: Array<[number, number]> = [];
  let cy = rootTy - 1;
  while (cy >= 0 && isLogBlock(world.blocks[cy * world.width + rootTx] as BlockId)) {
    const curLog = world.blocks[cy * world.width + rootTx] as BlockId;
    trunkTiles.push([rootTx, cy]);
    setWorldBlock(sim, rootTx, cy, BlockId.AIR);
    const dropId = BLOCKS[curLog].dropItem ?? 'wood_log';
    spawnDrop(sim, dropId, 1, rootTx, cy);
    cy--;
  }
  void logBlock;

  if (trunkTiles.length === 0) return;

  const leafQueue: Array<[number, number]> = [];
  const seen = new Set<number>();
  const seedSources: Array<[number, number]> = [[rootTx, rootTy], ...trunkTiles];

  for (const [sx, sy] of seedSources) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = sx + dx;
        const ny = sy + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;
        const nIdx = ny * world.width + nx;
        if (!seen.has(nIdx) && world.blocks[nIdx] === BlockId.LEAVES) {
          seen.add(nIdx);
          leafQueue.push([nx, ny]);
        }
      }
    }
  }

  let head = 0;
  while (head < leafQueue.length && leafQueue.length < 64) {
    const [lx, ly] = leafQueue[head++]!;
    setWorldBlock(sim, lx, ly, BlockId.AIR);
    const r = (lx * 73 + ly * 139 + sim.tickCount) % 100;
    if (r < 12) spawnDrop(sim, 'sapling', 1, lx, ly);
    else if (r < 19) spawnDrop(sim, 'apple', 1, lx, ly);

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = lx + dx;
        const ny = ly + dy;
        if (
          nx < 0 ||
          nx >= world.width ||
          ny < 0 ||
          ny >= world.height ||
          Math.abs(nx - rootTx) > 4
        ) {
          continue;
        }
        const nIdx = ny * world.width + nx;
        if (!seen.has(nIdx) && world.blocks[nIdx] === BlockId.LEAVES) {
          seen.add(nIdx);
          leafQueue.push([nx, ny]);
        }
      }
    }
  }
}

export function breakBlockAt(sim: DeepDigSim, tx: number, ty: number): boolean {
  const { world, player } = sim;
  if (tx < 0 || tx >= world.width || ty < 0 || ty >= world.height) return false;
  const idx = ty * world.width + tx;
  const blockId = world.blocks[idx] as BlockId;

  if (sim.wallMode && blockId === BlockId.AIR) {
    const wallId = world.walls[idx] as BlockId;
    if (wallId === BlockId.AIR) return false;
    world.walls[idx] = BlockId.AIR;
    world.wallsPaint[idx] = 0;
    const dn = getDayNightState(sim.worldTimeSec);
    sim.lighting.updateAroundBlock(world, tx, ty, dn.sunLight, 10);
    if (sim.options.mode !== 'creative') {
      const dropItem = BLOCKS[wallId].dropItem;
      if (dropItem) spawnDrop(sim, dropItem, 1, tx, ty);
    }
    sim.soundQueue.push({ type: 'break', pitch: BLOCKS[wallId].soundPitch });
    return true;
  }

  const def = BLOCKS[blockId];
  const isCreative = sim.options.mode === 'creative';
  if (blockId === BlockId.AIR || (def.unbreakable && !isCreative) || blockId === BlockId.BEDROCK || def.liquid) {
    return false;
  }

  const held = player.slots[player.selectedHotbar] ?? null;
  const harvestable = isCreative || canHarvestBlock(blockId, held);

  if (blockId === BlockId.CHEST) {
    const chest = sim.chests.get(idx);
    if (chest && !isCreative) {
      for (const s of chest) {
        if (s) spawnDrop(sim, s.itemId, s.count, tx, ty, s.durability);
      }
    }
    sim.chests.delete(idx);
  } else if (blockId === BlockId.FURNACE || blockId === BlockId.FURNACE_LIT) {
    const furn = sim.furnaces.get(idx);
    if (furn && !isCreative) {
      for (const s of [furn.input, furn.fuel, furn.output]) {
        if (s) spawnDrop(sim, s.itemId, s.count, tx, ty, s.durability);
      }
    }
    sim.furnaces.delete(idx);
  } else if (blockId === BlockId.SIGN) {
    world.signs.delete(idx);
  }

  sim.autoOpenedDoors.delete(idx);
  setWorldBlock(sim, tx, ty, BlockId.AIR);
  sim.soundQueue.push({ type: 'break', pitch: def.soundPitch });

  if (!isCreative) {
    if (blockId === BlockId.LEAVES) {
      const r = (tx * 73 + ty * 139 + sim.tickCount) % 100;
      if (r < 12) spawnDrop(sim, 'sapling', 1, tx, ty);
      else if (r < 19) spawnDrop(sim, 'apple', 1, tx, ty);
    } else if (blockId === BlockId.TALL_GRASS) {
      if (((tx * 37 + ty * 59 + sim.tickCount) % 100) < 35) {
        spawnDrop(sim, 'wheat_seeds', 1, tx, ty);
      }
    } else if (blockId === BlockId.WHEAT_3) {
      spawnDrop(sim, 'wheat', 1, tx, ty);
      spawnDrop(sim, 'wheat_seeds', 1 + ((tx + sim.tickCount) % 2), tx, ty);
      incAchievementStat(sim, 'wheat_harvested');
    } else if (harvestable && def.dropItem) {
      spawnDrop(sim, def.dropItem, def.dropCount, tx, ty);
      if (blockId === BlockId.GOLD_ORE) incAchievementStat(sim, 'gold_mined');
      if (blockId === BlockId.DIAMOND_ORE) incAchievementStat(sim, 'diamonds_mined');
      if (blockId === BlockId.OBSIDIAN) incAchievementStat(sim, 'obsidian_mined');
    }
  }

  if (isLogBlock(blockId)) {
    incAchievementStat(sim, 'logs_chopped');
    fellAttachedTreeAbove(sim, tx, ty, blockId);
  }

  if (!isCreative && held && ITEMS[held.itemId]?.maxDurability && held.durability !== undefined) {
    held.durability--;
    if (held.durability <= 0) {
      player.slots[player.selectedHotbar] = null;
      sim.soundQueue.push({ type: 'tool_break' });
    }
  }

  popUnsupportedDecor(sim, tx, ty - 1);
  popUnsupportedDecor(sim, tx - 1, ty);
  popUnsupportedDecor(sim, tx + 1, ty);
  return true;
}

function playerOverlapsTile(player: PlayerState, tx: number, ty: number): boolean {
  const bx0 = tx * TILE_SIZE;
  const by0 = ty * TILE_SIZE;
  return (
    player.px < bx0 + TILE_SIZE &&
    player.px + PLAYER_W > bx0 &&
    player.py < by0 + TILE_SIZE &&
    player.py + PLAYER_H > by0
  );
}

// ----------------------------------------------------------------------------
// WIRING NETWORK SIGNAL PROPAGATION (D4)
// ----------------------------------------------------------------------------

export function triggerWirePulse(sim: DeepDigSim, originTx: number, originTy: number): number {
  const { world } = sim;
  const visited = new Set<number>();
  const queue: Array<[number, number]> = [[originTx, originTy]];
  let toggledCount = 0;

  while (queue.length > 0 && visited.size < 160) {
    const [cx, cy] = queue.shift()!;
    const idx = cy * world.width + cx;
    if (visited.has(idx)) continue;
    visited.add(idx);

    const b = world.blocks[idx] as BlockId;
    if (idx !== originTy * world.width + originTx) {
      if (b === BlockId.DOOR_CLOSED) {
        setWorldBlock(sim, cx, cy, BlockId.DOOR_OPEN);
        toggledCount++;
      } else if (b === BlockId.DOOR_OPEN) {
        setWorldBlock(sim, cx, cy, BlockId.DOOR_CLOSED);
        toggledCount++;
      } else if (b === BlockId.TRAPDOOR_CLOSED) {
        setWorldBlock(sim, cx, cy, BlockId.TRAPDOOR_OPEN);
        toggledCount++;
      } else if (b === BlockId.TRAPDOOR_OPEN) {
        setWorldBlock(sim, cx, cy, BlockId.TRAPDOOR_CLOSED);
        toggledCount++;
      } else if (b === BlockId.LAMP_OFF) {
        setWorldBlock(sim, cx, cy, BlockId.LAMP_ON);
        toggledCount++;
      } else if (b === BlockId.LAMP_ON) {
        setWorldBlock(sim, cx, cy, BlockId.LAMP_OFF);
        toggledCount++;
      } else if (b === BlockId.DART_TRAP) {
        const dir = sim.player.px >= cx * TILE_SIZE ? 1 : -1;
        spawnProjectile(sim, 'dart', false, cx * TILE_SIZE + 4 + dir * 6, cy * TILE_SIZE + 4, dir * 3.8, 0, 4);
        toggledCount++;
      }
    }

    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;
      const nIdx = ny * world.width + nx;
      if (visited.has(nIdx)) continue;
      const nb = world.blocks[nIdx] as BlockId;
      const isWireDevice =
        world.wire[nIdx] !== 0 ||
        nb === BlockId.DOOR_CLOSED ||
        nb === BlockId.DOOR_OPEN ||
        nb === BlockId.TRAPDOOR_CLOSED ||
        nb === BlockId.TRAPDOOR_OPEN ||
        nb === BlockId.LAMP_OFF ||
        nb === BlockId.LAMP_ON ||
        nb === BlockId.DART_TRAP;
      if (isWireDevice) {
        queue.push([nx, ny]);
      }
    }
  }

  if (toggledCount > 0) {
    incAchievementStat(sim, 'wires_triggered');
    sim.soundQueue.push({ type: 'door', pitch: 580 });
  }
  return toggledCount;
}

export function setSignText(sim: DeepDigSim, idx: number, text: string): void {
  const clean = text.trim().toUpperCase().slice(0, 48);
  if (clean) {
    sim.world.signs.set(idx, clean);
    incAchievementStat(sim, 'signs_written');
  }
}

// ----------------------------------------------------------------------------
// CREATIVE SELECTION & BLUEPRINT COPY/PASTE (D2)
// ----------------------------------------------------------------------------

export function copySelectionToClipboard(sim: DeepDigSim): boolean {
  if (!sim.selection) return false;
  const { world } = sim;
  const x0 = Math.max(0, Math.min(sim.selection.x1, sim.selection.x2));
  const x1 = Math.min(world.width - 1, Math.max(sim.selection.x1, sim.selection.x2));
  const y0 = Math.max(0, Math.min(sim.selection.y1, sim.selection.y2));
  const y1 = Math.min(world.height - 1, Math.max(sim.selection.y1, sim.selection.y2));
  const w = Math.min(24, x1 - x0 + 1);
  const h = Math.min(24, y1 - y0 + 1);
  if (w <= 0 || h <= 0) return false;

  const blocks: number[] = [];
  const walls: number[] = [];
  const paint: number[] = [];
  const wallsPaint: number[] = [];
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const idx = y * world.width + x;
      blocks.push(world.blocks[idx]!);
      walls.push(world.walls[idx]!);
      paint.push(world.paint[idx]!);
      wallsPaint.push(world.wallsPaint[idx]!);
    }
  }
  sim.clipboard = { name: `CLIP ${w}x${h}`, w, h, blocks, walls, paint, wallsPaint };
  return true;
}

export function pasteBlueprintAt(sim: DeepDigSim, bp: SavedBlueprint, tx: number, ty: number): boolean {
  const { world } = sim;
  const dn = getDayNightState(sim.worldTimeSec);
  for (let y = 0; y < bp.h; y++) {
    const gy = ty + y;
    if (gy < 1 || gy >= world.height - 2) continue;
    for (let x = 0; x < bp.w; x++) {
      const gx = tx + x;
      if (gx < 1 || gx >= world.width - 1) continue;
      const src = y * bp.w + x;
      const dst = gy * world.width + gx;
      if (world.blocks[dst] === BlockId.BEDROCK) continue;
      world.blocks[dst] = bp.blocks[src] ?? 0;
      world.walls[dst] = bp.walls[src] ?? 0;
      world.paint[dst] = bp.paint[src] ?? 0;
      world.wallsPaint[dst] = bp.wallsPaint[src] ?? 0;
      updateColumnSkyClear(world, gx);
      sim.lighting.updateAroundBlock(world, gx, gy, dn.sunLight, 8);
    }
  }
  sim.soundQueue.push({ type: 'place', pitch: 340 });
  return true;
}

export type UseResult =
  | { action: 'none' }
  | { action: 'open_workbench' }
  | { action: 'open_chest'; idx: number }
  | { action: 'open_furnace'; idx: number }
  | { action: 'open_npc'; npcId: number }
  | { action: 'edit_sign'; idx: number; message: string }
  | { action: 'placed' }
  | { action: 'toggled_door' }
  | { action: 'read_sign'; message: string }
  | { action: 'slept' }
  | { action: 'summoned'; text: string }
  | { action: 'toast'; message: string }
  | { action: 'ate' };

export function useOrPlaceAtAim(sim: DeepDigSim, tx: number, ty: number, interactOnly = false): UseResult {
  const { world, player } = sim;
  if (tx < 0 || tx >= world.width || ty < 0 || ty >= world.height) return { action: 'none' };

  const idx = ty * world.width + tx;
  const target = world.blocks[idx] as BlockId;

  // Check NPC / tameable wolf interaction first on interact
  if (interactOnly && tryInteractMobAtAim(sim)) {
    if (sim.activeNpcId !== null) {
      const npcId = sim.activeNpcId;
      return { action: 'open_npc', npcId };
    }
    return { action: 'placed' };
  }

  if (target === BlockId.DOOR_CLOSED || target === BlockId.DOOR_OPEN) {
    sim.autoOpenedDoors.delete(idx);
    if (target === BlockId.DOOR_CLOSED) {
      setWorldBlock(sim, tx, ty, BlockId.DOOR_OPEN);
    } else if (!playerOverlapsTile(player, tx, ty)) {
      setWorldBlock(sim, tx, ty, BlockId.DOOR_CLOSED);
    }
    sim.soundQueue.push({ type: 'door' });
    return { action: 'toggled_door' };
  }
  if (target === BlockId.TRAPDOOR_CLOSED || target === BlockId.TRAPDOOR_OPEN) {
    setWorldBlock(sim, tx, ty, target === BlockId.TRAPDOOR_CLOSED ? BlockId.TRAPDOOR_OPEN : BlockId.TRAPDOOR_CLOSED);
    sim.soundQueue.push({ type: 'door' });
    return { action: 'toggled_door' };
  }
  if (target === BlockId.LEVER) {
    triggerWirePulse(sim, tx, ty);
    return { action: 'toggled_door' };
  }
  if (target === BlockId.LAMP_OFF || target === BlockId.LAMP_ON) {
    setWorldBlock(sim, tx, ty, target === BlockId.LAMP_OFF ? BlockId.LAMP_ON : BlockId.LAMP_OFF);
    sim.soundQueue.push({ type: 'door' });
    return { action: 'toggled_door' };
  }
  if (target === BlockId.BED) {
    player.respawnX = tx;
    player.respawnY = ty;
    const dn = getDayNightState(sim.worldTimeSec);
    if (dn.isNight || dn.periodLabel === 'DUSK') {
      const danger = sim.mobs.some(
        (m) => MOB_DEFS[m.kind].hostile && Math.hypot(m.px - player.px, m.py - player.py) < 64
      );
      if (danger) {
        return { action: 'toast', message: 'MONSTERS NEARBY!' };
      }
      sim.worldTimeSec = DAY_LENGTH * 0.2;
      sim.lighting.recomputeFullWorld(world, 3);
      incAchievementStat(sim, 'beds_slept');
      sim.soundQueue.push({ type: 'day_chime' });
      return { action: 'slept' };
    }
    return { action: 'toast', message: 'SPAWN POINT SET!' };
  }
  if (target === BlockId.WORKBENCH) {
    sim.soundQueue.push({ type: 'door' });
    return { action: 'open_workbench' };
  }
  if (target === BlockId.CHEST) {
    if (!sim.chests.has(idx)) sim.chests.set(idx, createEmptyChest());
    sim.soundQueue.push({ type: 'door' });
    return { action: 'open_chest', idx };
  }
  if (target === BlockId.FURNACE || target === BlockId.FURNACE_LIT) {
    if (!sim.furnaces.has(idx)) sim.furnaces.set(idx, createEmptyFurnace());
    sim.soundQueue.push({ type: 'door' });
    return { action: 'open_furnace', idx };
  }
  if (target === BlockId.SIGN) {
    const custom = world.signs.get(idx);
    const depth = Math.max(0, ty - (world.surfaceY[tx] ?? ty));
    const message =
      custom ?? (depth > 4 ? `SIGN: DEPTH ${depth}M (X:${tx})` : `SIGN: CAMP MARKER X:${tx}`);
    sim.soundQueue.push({ type: 'door' });
    if (interactOnly) return { action: 'edit_sign', idx, message };
    return { action: 'read_sign', message };
  }

  if (interactOnly) return { action: 'none' };

  const held = player.slots[player.selectedHotbar];
  if (!held) return { action: 'none' };
  const itemDef = ITEMS[held.itemId];
  if (!itemDef) return { action: 'none' };
  const isCreative = sim.options.mode === 'creative';

  // Minecart placement onto rail
  if (held.itemId === 'minecart_item') {
    if (target === BlockId.RAIL) {
      player.px = tx * TILE_SIZE + 1;
      player.py = ty * TILE_SIZE + 8 - PLAYER_H;
      player.ridingCart = true;
      incAchievementStat(sim, 'minecart_ridden');
      sim.soundQueue.push({ type: 'place', pitch: 440 });
      return { action: 'placed' };
    }
    return { action: 'none' };
  }

  // Boss Summon items
  if (held.itemId === 'colossus_core' || held.itemId === 'wyrm_idol') {
    const res = trySummonBoss(sim, held.itemId);
    if (!res.ok) {
      return { action: 'toast', message: res.reason ?? 'CANNOT SUMMON HERE!' };
    }
    if (!isCreative) {
      held.count--;
      if (held.count <= 0) player.slots[player.selectedHotbar] = null;
    }
    return { action: 'summoned', text: held.itemId };
  }

  // Spawn Eggs
  if (itemDef.spawnsMob) {
    const mk = itemDef.spawnsMob as MobKind;
    spawnMob(sim, mk, tx * TILE_SIZE, (ty - 1) * TILE_SIZE);
    sim.soundQueue.push({ type: 'place', pitch: 520 });
    if (!isCreative) {
      held.count--;
      if (held.count <= 0) player.slots[player.selectedHotbar] = null;
    }
    return { action: 'placed' };
  }

  // Fishing Rod (catch fish in water)
  if (itemDef.toolKind === ToolKind.FISHING_ROD) {
    if (target === BlockId.WATER) {
      const catchGold = (sim.tickCount + tx) % 7 === 0;
      const reward = catchGold ? 'gold_coin' : 'raw_fish';
      addItemToSlots(player.slots, reward, catchGold ? 2 : 1);
      recordCollectedItem(sim, reward);
      incAchievementStat(sim, 'fish_caught');
      addFloatingText(sim, tx * TILE_SIZE + 4, ty * TILE_SIZE - 4, catchGold ? '+2 COIN!' : '+FISH!', Col.LIGHT_CYAN);
      sim.soundQueue.push({ type: 'pickup', pitch: 600 });
      return { action: 'placed' };
    }
    return { action: 'none' };
  }

  // Wire Wrench (toggle wire layer)
  if (itemDef.toolKind === ToolKind.WIRE_TOOL) {
    world.wire[idx] = world.wire[idx] === 0 ? 1 : 0;
    sim.soundQueue.push({ type: 'place', pitch: 510 });
    return { action: 'placed' };
  }

  // 16 EGA Paint Dyes
  if (itemDef.toolKind === ToolKind.DYE && itemDef.dyeColor !== undefined) {
    const paintVal = itemDef.dyeColor + 1;
    if (sim.wallMode || target === BlockId.AIR) {
      if (world.walls[idx] !== BlockId.AIR) {
        world.wallsPaint[idx] = paintVal;
        incAchievementStat(sim, 'blocks_painted');
        if (!isCreative) {
          held.count--;
          if (held.count <= 0) player.slots[player.selectedHotbar] = null;
        }
        sim.soundQueue.push({ type: 'place', pitch: 480 });
        return { action: 'placed' };
      }
      return { action: 'none' };
    }
    world.paint[idx] = paintVal;
    incAchievementStat(sim, 'blocks_painted');
    if (!isCreative) {
      held.count--;
      if (held.count <= 0) player.slots[player.selectedHotbar] = null;
    }
    sim.soundQueue.push({ type: 'place', pitch: 480 });
    return { action: 'placed' };
  }

  if (held.itemId === 'bucket') {
    if (target === BlockId.WATER || target === BlockId.LAVA) {
      held.itemId = target === BlockId.WATER ? 'bucket_water' : 'bucket_lava';
      setWorldBlock(sim, tx, ty, BlockId.AIR);
      sim.soundQueue.push({ type: 'place', pitch: 380 });
      return { action: 'placed' };
    }
    return { action: 'none' };
  }
  if (held.itemId === 'bucket_water' || held.itemId === 'bucket_lava') {
    if (target === BlockId.AIR) {
      const liq = held.itemId === 'bucket_water' ? BlockId.WATER : BlockId.LAVA;
      if (!isCreative) held.itemId = 'bucket';
      setWorldBlock(sim, tx, ty, liq, 8);
      sim.soundQueue.push({ type: 'place', pitch: 320 });
      return { action: 'placed' };
    }
    return { action: 'none' };
  }

  if (itemDef.toolKind === ToolKind.HOE) {
    if (
      (target === BlockId.GRASS || target === BlockId.DIRT) &&
      ty > 0 &&
      world.blocks[(ty - 1) * world.width + tx] === BlockId.AIR
    ) {
      setWorldBlock(sim, tx, ty, BlockId.FARMLAND);
      sim.soundQueue.push({ type: 'place', pitch: 200 });
      if (!isCreative && held.durability !== undefined) {
        held.durability--;
        if (held.durability <= 0) {
          player.slots[player.selectedHotbar] = null;
          sim.soundQueue.push({ type: 'tool_break' });
        }
      }
      return { action: 'placed' };
    }
    return { action: 'none' };
  }

  if (sim.wallMode && itemDef.wallBlock) {
    if (world.walls[idx] === BlockId.AIR) {
      world.walls[idx] = itemDef.wallBlock;
      world.wallsPaint[idx] = 0;
      const dn = getDayNightState(sim.worldTimeSec);
      sim.lighting.updateAroundBlock(world, tx, ty, dn.sunLight, 10);
      if (!isCreative) {
        held.count--;
        if (held.count <= 0) player.slots[player.selectedHotbar] = null;
      }
      sim.soundQueue.push({ type: 'place', pitch: 240 });
      return { action: 'placed' };
    }
    return { action: 'none' };
  }

  if (itemDef.placesBlock !== undefined) {
    const placeId = itemDef.placesBlock;
    const targetDef = BLOCKS[target];
    if (target !== BlockId.AIR && !targetDef.liquid) return { action: 'none' };
    if (BLOCKS[placeId].solid && playerOverlapsTile(player, tx, ty)) return { action: 'none' };

    if (placeId === BlockId.WHEAT_0) {
      if (ty + 1 >= world.height || world.blocks[(ty + 1) * world.width + tx] !== BlockId.FARMLAND) {
        return { action: 'none' };
      }
    } else if (placeId === BlockId.SAPLING || placeId === BlockId.FLOWER) {
      const below = ty + 1 < world.height ? (world.blocks[(ty + 1) * world.width + tx] as BlockId) : BlockId.AIR;
      if (below !== BlockId.GRASS && below !== BlockId.DIRT) return { action: 'none' };
    } else if (placeId === BlockId.TORCH) {
      const hasWall = world.walls[idx] !== BlockId.AIR;
      let hasSolidAdj = false;
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as const) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx >= 0 && nx < world.width && ny >= 0 && ny < world.height) {
          if (BLOCKS[world.blocks[ny * world.width + nx] as BlockId].solid) {
            hasSolidAdj = true;
            break;
          }
        }
      }
      if (!hasWall && !hasSolidAdj) return { action: 'none' };
    } else if (!isCreative) {
      let supported = world.walls[idx] !== BlockId.AIR;
      if (!supported) {
        for (const [dx, dy] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx >= 0 && nx < world.width && ny >= 0 && ny < world.height) {
            if (world.blocks[ny * world.width + nx] !== BlockId.AIR) {
              supported = true;
              break;
            }
          }
        }
      }
      if (!supported) return { action: 'none' };
    }

    setWorldBlock(sim, tx, ty, placeId);
    if (placeId === BlockId.CHEST) sim.chests.set(idx, createEmptyChest());
    if (placeId === BlockId.FURNACE) sim.furnaces.set(idx, createEmptyFurnace());
    if (placeId === BlockId.SAPLING) incAchievementStat(sim, 'saplings_planted');
    if (!isCreative) {
      held.count--;
      if (held.count <= 0) player.slots[player.selectedHotbar] = null;
    }
    sim.soundQueue.push({ type: 'place', pitch: BLOCKS[placeId].soundPitch });
    return { action: 'placed' };
  }

  return { action: 'none' };
}

// ----------------------------------------------------------------------------
// WEATHER & WORLD CELLS (LIQUIDS, FALLING SAND/GRAVEL & FARMING)
// ----------------------------------------------------------------------------

function stepWeather(sim: DeepDigSim): void {
  if (sim.lightningFlash > 0) sim.lightningFlash--;
  sim.weatherTimer -= LOGIC_DT;
  if (sim.weather === 'storm' && sim.tickCount % 180 === 90) {
    sim.lightningFlash = 6;
    sim.soundQueue.push({ type: 'sizzle', pitch: 85 });
  }
  if (sim.weatherTimer <= 0) {
    const r = (sim.tickCount * 17 + sim.world.seed) % 100;
    const ptx = Math.max(0, Math.min(sim.world.width - 1, Math.floor(sim.player.px / TILE_SIZE)));
    const biome = sim.world.biomes[ptx] as BiomeId;
    if (sim.weather === 'clear') {
      if (r < 50) {
        sim.weather = 'clear';
        sim.weatherTimer = 140;
      } else if (biome === BiomeId.SNOW) {
        sim.weather = 'snow';
        sim.weatherTimer = 90;
      } else if (r < 82) {
        sim.weather = 'rain';
        sim.weatherTimer = 95;
      } else {
        sim.weather = 'storm';
        sim.weatherTimer = 75;
      }
    } else {
      sim.weather = 'clear';
      sim.weatherTimer = 180;
    }
  }
}

function stepWorldCells(sim: DeepDigSim): void {
  const { world, player, tickCount } = sim;
  const { width, height, blocks, meta } = world;

  const ptx = Math.floor(player.px / TILE_SIZE);
  const pty = Math.floor(player.py / TILE_SIZE);
  const scanX0 = Math.max(1, ptx - 32);
  const scanX1 = Math.min(width - 2, ptx + 32);
  const scanY0 = Math.max(1, pty - 24);
  const scanY1 = Math.min(height - 2, pty + 24);

  const candidates = new Set<number>(sim.activeLiquidSet);
  sim.activeLiquidSet.clear();

  for (let y = scanY1; y >= scanY0; y--) {
    const row = y * width;
    for (let x = scanX0; x <= scanX1; x++) {
      const b = blocks[row + x] as BlockId;
      if (b === BlockId.SAND || b === BlockId.GRAVEL || b === BlockId.WATER || b === BlockId.LAVA) {
        candidates.add(row + x);
      }
    }
  }

  const sorted = Array.from(candidates).sort((a, b) => b - a);
  const dn = getDayNightState(sim.worldTimeSec);

  for (const idx of sorted) {
    const tx = idx % width;
    const ty = (idx - tx) / width;
    if (tx <= 0 || tx >= width - 1 || ty <= 0 || ty >= height - 1) continue;
    const b = blocks[idx] as BlockId;

    if (b === BlockId.SAND || b === BlockId.GRAVEL) {
      if (tickCount % 3 !== 0) {
        sim.activeLiquidSet.add(idx);
        continue;
      }
      const belowIdx = (ty + 1) * width + tx;
      const below = blocks[belowIdx] as BlockId;
      if (below === BlockId.AIR || below === BlockId.WATER || below === BlockId.LAVA) {
        const belowMeta = meta[belowIdx]!;
        blocks[belowIdx] = b;
        meta[belowIdx] = 0;
        blocks[idx] = below;
        meta[idx] = belowMeta;
        updateColumnSkyClear(world, tx);
        sim.lighting.updateAroundBlock(world, tx, ty + 1, dn.sunLight, 8);
        markActiveArea(sim, tx, ty + 1, 2);
        popUnsupportedDecor(sim, tx, ty - 1);
      }
      continue;
    }

    if (b === BlockId.WATER || b === BlockId.LAVA) {
      const flowPeriod = b === BlockId.WATER ? 3 : 9;
      if (tickCount % flowPeriod !== 0) {
        sim.activeLiquidSet.add(idx);
        continue;
      }
      const otherLiquid = b === BlockId.WATER ? BlockId.LAVA : BlockId.WATER;
      const lvl = Math.max(1, Math.min(8, meta[idx] || 8));

      const belowIdx = (ty + 1) * width + tx;
      const belowB = blocks[belowIdx] as BlockId;

      if (belowB === otherLiquid) {
        setWorldBlock(sim, tx, ty + 1, BlockId.OBSIDIAN, 0);
        sim.soundQueue.push({ type: 'sizzle' });
        continue;
      }

      if (belowB === BlockId.AIR) {
        blocks[belowIdx] = b;
        meta[belowIdx] = 8;
        if (lvl <= 1) {
          blocks[idx] = BlockId.AIR;
          meta[idx] = 0;
        } else {
          meta[idx] = lvl - 1;
        }
        sim.lighting.updateAroundBlock(world, tx, ty + 1, dn.sunLight, 8);
        markActiveArea(sim, tx, ty + 1, 2);
        continue;
      }

      if (belowB === b && (meta[belowIdx] || 8) < 8) {
        const space = 8 - (meta[belowIdx] || 8);
        const move = Math.min(space, lvl);
        meta[belowIdx] = (meta[belowIdx] || 8) + move;
        if (lvl - move <= 0) {
          blocks[idx] = BlockId.AIR;
          meta[idx] = 0;
        } else {
          meta[idx] = lvl - move;
        }
        markActiveArea(sim, tx, ty + 1, 2);
        continue;
      }

      if (lvl > 1) {
        const dirOrder = (tx + ty + tickCount) % 2 === 0 ? [-1, 1] : [1, -1];
        for (const dx of dirOrder) {
          const curLvl = meta[idx] || lvl;
          if (curLvl <= 1) break;
          const nIdx = ty * width + (tx + dx);
          const nb = blocks[nIdx] as BlockId;
          if (nb === otherLiquid) {
            setWorldBlock(sim, tx + dx, ty, BlockId.OBSIDIAN, 0);
            sim.soundQueue.push({ type: 'sizzle' });
          } else if (nb === BlockId.AIR) {
            const give = Math.floor(curLvl / 2);
            if (give >= 1) {
              blocks[nIdx] = b;
              meta[nIdx] = give;
              meta[idx] = curLvl - give;
              sim.lighting.updateAroundBlock(world, tx + dx, ty, dn.sunLight, 8);
              markActiveArea(sim, tx + dx, ty, 2);
            }
          } else if (nb === b) {
            const nLvl = meta[nIdx] || 8;
            if (curLvl - nLvl >= 2) {
              meta[nIdx] = nLvl + 1;
              meta[idx] = curLvl - 1;
              markActiveArea(sim, tx + dx, ty, 2);
            }
          }
        }
      }
    }
  }

  for (let k = 0; k < 6; k++) {
    const rx = scanX0 + ((sim.tickCount * 17 + k * 53) % Math.max(1, scanX1 - scanX0));
    const ry = scanY0 + ((sim.tickCount * 31 + k * 79) % Math.max(1, scanY1 - scanY0));
    const idx = ry * width + rx;
    const b = blocks[idx] as BlockId;
    if (b === BlockId.WHEAT_0 || b === BlockId.WHEAT_1 || b === BlockId.WHEAT_2) {
      if (world.light[idx]! >= 2) {
        const growBoost = sim.weather === 'rain' || sim.weather === 'storm' ? 2 : 1;
        meta[idx] = (meta[idx]! + growBoost) & 255;
        if (meta[idx]! >= 10) {
          meta[idx] = 0;
          blocks[idx] = (b + 1) as BlockId;
        }
      }
    } else if (b === BlockId.SAPLING) {
      if (world.light[idx]! >= 2) {
        meta[idx] = (meta[idx]! + 1) & 255;
        if (meta[idx]! >= 16) {
          growSaplingTree(sim, rx, ry);
        }
      }
    }
  }
}

export function growSaplingTree(sim: DeepDigSim, tx: number, ty: number): boolean {
  const { world } = sim;
  if (ty < 7 || tx < 3 || tx >= world.width - 3) return false;
  for (let h = 1; h <= 5; h++) {
    if (world.blocks[(ty - h) * world.width + tx] !== BlockId.AIR) return false;
  }
  const trunkH = 4 + (tx % 2);
  for (let h = 0; h < trunkH; h++) {
    setWorldBlock(sim, tx, ty - h, BlockId.WOOD_LOG);
  }
  const topY = ty - trunkH;
  for (let dy = -2; dy <= 0; dy++) {
    const span = dy === -2 ? 1 : 2;
    for (let dx = -span; dx <= span; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (world.blocks[(topY + dy) * world.width + (tx + dx)] === BlockId.AIR) {
        setWorldBlock(sim, tx + dx, topY + dy, BlockId.LEAVES);
      }
    }
  }
  return true;
}

// ----------------------------------------------------------------------------
// PLAYER PHYSICS (FLIGHT, MINECART, DROWNING, PRESSURE PLATES, FALL DAMAGE)
// ----------------------------------------------------------------------------

function isSolidBox(
  world: WorldGrid,
  x0: number,
  y0: number,
  w: number,
  h: number,
  includePlatforms: boolean
): boolean {
  const tx0 = Math.floor(x0 / TILE_SIZE);
  const tx1 = Math.floor((x0 + w - 0.001) / TILE_SIZE);
  const ty0 = Math.floor(y0 / TILE_SIZE);
  const ty1 = Math.floor((y0 + h - 0.001) / TILE_SIZE);

  for (let ty = ty0; ty <= ty1; ty++) {
    if (ty < 0) continue;
    if (ty >= world.height) return true;
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tx < 0 || tx >= world.width) return true;
      const b = world.blocks[ty * world.width + tx] as BlockId;
      const def = BLOCKS[b];
      if (def.collisionClass === 'SOLID') return true;
      if (includePlatforms && def.collisionClass === 'PLATFORM') {
        const platTop = ty * TILE_SIZE;
        if (y0 + h - 2 <= platTop + 2) return true;
      }
    }
  }
  return false;
}

function resolveAntiStuck(world: WorldGrid, player: PlayerState): void {
  if (!isSolidBox(world, player.px, player.py, PLAYER_W, PLAYER_H, false)) return;
  for (let dy = 1; dy <= TILE_SIZE * 4; dy++) {
    const tryY = Math.max(0, player.py - dy);
    if (!isSolidBox(world, player.px, tryY, PLAYER_W, PLAYER_H, false)) {
      player.py = tryY;
      player.vy = 0;
      return;
    }
  }
  for (const dx of [-TILE_SIZE, TILE_SIZE, -2, 2]) {
    const tryX = Math.max(0, Math.min(world.width * TILE_SIZE - PLAYER_W, player.px + dx));
    if (!isSolidBox(world, tryX, player.py, PLAYER_W, PLAYER_H, false)) {
      player.px = tryX;
      player.vx = 0;
      return;
    }
  }
}

function stepAutoDoors(sim: DeepDigSim, moveX: -1 | 0 | 1): void {
  const { world, player } = sim;
  const pCx = (player.px + PLAYER_W * 0.5) / TILE_SIZE;
  const pCy = (player.py + PLAYER_H * 0.5) / TILE_SIZE;
  const ty0 = Math.max(0, Math.floor(player.py / TILE_SIZE));
  const ty1 = Math.min(world.height - 1, Math.floor((player.py + PLAYER_H - 1) / TILE_SIZE));

  const lookAheadPx = player.px + (moveX > 0 ? PLAYER_W + 3 : moveX < 0 ? -3 : PLAYER_W * 0.5);
  const checkCols = new Set<number>([
    Math.floor(player.px / TILE_SIZE),
    Math.floor((player.px + PLAYER_W - 0.1) / TILE_SIZE),
    Math.floor(lookAheadPx / TILE_SIZE),
  ]);

  for (const tx of checkCols) {
    if (tx < 0 || tx >= world.width) continue;
    for (let ty = ty0; ty <= ty1; ty++) {
      const idx = ty * world.width + tx;
      if (world.blocks[idx] === BlockId.DOOR_CLOSED) {
        setWorldBlock(sim, tx, ty, BlockId.DOOR_OPEN);
        sim.autoOpenedDoors.add(idx);
        sim.soundQueue.push({ type: 'door' });
      }
    }
  }

  for (const idx of Array.from(sim.autoOpenedDoors)) {
    const tx = idx % world.width;
    const ty = (idx - tx) / world.width;
    if (world.blocks[idx] !== BlockId.DOOR_OPEN) {
      sim.autoOpenedDoors.delete(idx);
      continue;
    }
    if (
      !playerOverlapsTile(player, tx, ty) &&
      (Math.abs(tx + 0.5 - pCx) > 1.55 || Math.abs(ty + 0.5 - pCy) > 2.2)
    ) {
      setWorldBlock(sim, tx, ty, BlockId.DOOR_CLOSED);
      sim.autoOpenedDoors.delete(idx);
      sim.soundQueue.push({ type: 'door' });
    }
  }
}

export interface PlayerControlsInput {
  moveX: -1 | 0 | 1;
  jumpHeld: boolean;
  jumpPressed: boolean;
  downHeld: boolean;
  upHeld: boolean;
  mineHeld: boolean;
  attackPressed?: boolean;
  placePressed: boolean;
  placeHeld: boolean;
  interactPressed: boolean;
}

export function stepPlayerPhysics(sim: DeepDigSim, ctrl: PlayerControlsInput): void {
  const { world, player } = sim;
  if (player.dead) return;

  if (player.hurtCooldown > 0) player.hurtCooldown--;
  if (player.dropThroughTicks > 0) player.dropThroughTicks--;
  if (player.swingTicks > 0) player.swingTicks--;
  if (player.jumpTapTicks > 0) player.jumpTapTicks--;

  if (ctrl.downHeld) {
    player.dropThroughTicks = 6;
  }

  // Creative flight toggle on double-tap Space / W
  if (sim.options.mode === 'creative' && ctrl.jumpPressed) {
    if (player.jumpTapTicks > 0) {
      player.flying = !player.flying;
      player.jumpTapTicks = 0;
      player.vy = 0;
    } else {
      player.jumpTapTicks = 11;
    }
  }

  resolveAntiStuck(world, player);
  stepAutoDoors(sim, ctrl.moveX);

  const tx0 = Math.max(0, Math.floor(player.px / TILE_SIZE));
  const tx1 = Math.min(world.width - 1, Math.floor((player.px + PLAYER_W - 0.01) / TILE_SIZE));
  const ty0 = Math.max(0, Math.floor(player.py / TILE_SIZE));
  const ty1 = Math.min(world.height - 1, Math.floor((player.py + PLAYER_H - 0.01) / TILE_SIZE));

  let inWater = false;
  let inLava = false;
  let onLadder = false;
  let inCactus = false;
  let onRail = false;
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const b = world.blocks[ty * world.width + tx] as BlockId;
      if (b === BlockId.WATER) inWater = true;
      else if (b === BlockId.LAVA) inLava = true;
      else if (b === BlockId.LADDER) onLadder = true;
      else if (b === BlockId.CACTUS) inCactus = true;
      else if (b === BlockId.RAIL) onRail = true;
      else if (b === BlockId.PRESSURE_PLATE && sim.tickCount % 15 === 0) {
        triggerWirePulse(sim, tx, ty);
      }
    }
  }

  player.inWater = inWater;
  player.inLava = inLava;
  player.onLadder = onLadder;
  if (player.ridingCart && !onRail) {
    player.ridingCart = false;
  }

  if (sim.options.mode !== 'creative') {
    if (player.inLava && player.hurtCooldown === 0) {
      applyDamage(sim, 4);
      player.hurtCooldown = 20;
    } else if (inCactus && player.hurtCooldown === 0) {
      applyDamage(sim, 1);
      player.hurtCooldown = 24;
    }

    // Drowning check (head submerged in water)
    const headTx = Math.max(0, Math.min(world.width - 1, Math.floor((player.px + 3) / TILE_SIZE)));
    const headTy = Math.max(0, Math.min(world.height - 1, Math.floor((player.py + 2) / TILE_SIZE)));
    if (world.blocks[headTy * world.width + headTx] === BlockId.WATER) {
      if (sim.tickCount % 22 === 0) {
        if (player.air > 0) player.air--;
        else applyDamage(sim, 2);
      }
    } else if (player.air < player.maxAir && sim.tickCount % 4 === 0) {
      player.air++;
    }
  } else {
    player.air = player.maxAir;
    player.hp = player.maxHp;
    player.hunger = player.maxHunger;
  }

  if (ctrl.moveX !== 0) player.facing = ctrl.moveX;
  const maxMove = player.flying ? 3.2 : player.ridingCart ? 3.1 : player.inWater ? 1.25 : 1.95;
  player.vx = ctrl.moveX * maxMove;

  if (player.flying) {
    player.fallPeakY = player.py;
    player.vy = ctrl.jumpHeld || ctrl.upHeld ? -2.8 : ctrl.downHeld ? 2.8 : 0;
  } else if (player.ridingCart) {
    player.fallPeakY = player.py;
    if (ctrl.jumpPressed) {
      player.ridingCart = false;
      player.vy = -3.8;
    } else {
      player.vy = 0.25;
    }
  } else if (player.onLadder) {
    player.fallPeakY = player.py;
    player.vy = ctrl.upHeld || ctrl.jumpHeld ? -1.55 : ctrl.downHeld ? 1.55 : 0;
  } else if (player.inWater) {
    player.fallPeakY = player.py;
    const headTileY = Math.max(0, Math.floor((player.py - 2) / TILE_SIZE));
    const headCx = Math.max(0, Math.min(world.width - 1, Math.floor((player.px + PLAYER_W * 0.5) / TILE_SIZE)));
    const atWaterSurface = world.blocks[headTileY * world.width + headCx] !== BlockId.WATER;
    if (ctrl.jumpHeld || ctrl.upHeld) {
      player.vy = atWaterSurface ? -2.75 : -1.75;
    } else if (ctrl.downHeld) {
      player.vy = 1.45;
    } else {
      player.vy = Math.min(1.0, player.vy + 0.08);
    }
  } else {
    if ((ctrl.jumpPressed || ctrl.jumpHeld) && player.grounded) {
      player.vy = -4.15;
      player.grounded = false;
      player.fallPeakY = player.py;
    }
    player.vy = Math.min(5.2, player.vy + 0.28);
  }

  const oldPx = player.px;
  if (player.vx !== 0) {
    const nextX = Math.max(0, Math.min(world.width * TILE_SIZE - PLAYER_W, player.px + player.vx));
    if (!isSolidBox(world, nextX, player.py, PLAYER_W, PLAYER_H, false)) {
      player.px = nextX;
    } else if (
      (player.grounded || player.inWater || player.flying) &&
      !isSolidBox(world, nextX, player.py - TILE_SIZE, PLAYER_W, PLAYER_H, false)
    ) {
      player.px = nextX;
      player.py -= TILE_SIZE;
      if (player.inWater) player.vy = Math.min(player.vy, -1.2);
    } else {
      player.vx = 0;
    }
  }
  player.walkDistPx += Math.abs(player.px - oldPx);

  const prevVy = player.vy;
  const nextY = Math.max(0, Math.min(world.height * TILE_SIZE - PLAYER_H, player.py + player.vy));
  const checkPlatforms = prevVy >= 0 && player.dropThroughTicks === 0 && !player.onLadder && !player.flying;

  if (player.vy < 0) {
    player.fallPeakY = Math.min(player.fallPeakY, player.py);
    if (!isSolidBox(world, player.px, nextY, PLAYER_W, PLAYER_H, false)) {
      player.py = nextY;
      player.grounded = false;
    } else {
      player.py = Math.floor(player.py / TILE_SIZE) * TILE_SIZE;
      player.vy = 0;
    }
  } else {
    if (player.vy > 0 && !player.grounded) {
      player.fallPeakY = Math.min(player.fallPeakY, player.py);
    }
    if (!isSolidBox(world, player.px, nextY, PLAYER_W, PLAYER_H, checkPlatforms)) {
      player.py = nextY;
      player.grounded = false;
    } else {
      const landedTop = Math.floor((nextY + PLAYER_H) / TILE_SIZE) * TILE_SIZE - PLAYER_H;
      if (!isSolidBox(world, player.px, landedTop, PLAYER_W, PLAYER_H, false)) {
        player.py = landedTop;
      }
      if (!player.grounded && !player.inWater && !player.onLadder && !player.flying && prevVy > 3.2) {
        const fallenTiles = (player.py - player.fallPeakY) / TILE_SIZE;
        if (fallenTiles > 5.0 && sim.options.mode !== 'creative') {
          const dmg = Math.max(1, Math.floor(fallenTiles - 4.0));
          applyDamage(sim, dmg);
        }
      }
      player.grounded = true;
      player.vy = 0;
      player.fallPeakY = player.py;
    }
  }

  // Depth & structure achievements + armor equipped check
  const ptx = Math.max(0, Math.min(world.width - 1, Math.floor((player.px + 3) / TILE_SIZE)));
  const pty = Math.max(0, Math.min(world.height - 1, Math.floor((player.py + 7) / TILE_SIZE)));
  if (pty >= world.height - 8) incAchievementStat(sim, 'reached_bottom');
  if (pty <= 8) incAchievementStat(sim, 'reached_sky');
  if (player.armor.some((a) => a !== null)) incAchievementStat(sim, 'armor_equipped');

  if (world.structuresPlaced && world.structuresPlaced.length > 0 && sim.tickCount % 15 === 0) {
    for (const s of world.structuresPlaced) {
      if (ptx >= s.tx && ptx < s.tx + s.w && pty >= s.ty && pty < s.ty + s.h) {
        if (!sim.visitedStructures.has(s.kind)) {
          sim.visitedStructures.add(s.kind);
          incAchievementStat(sim, `visited_${s.kind}`);
          setAchievementStatMax(sim, 'structures_unique_count', sim.visitedStructures.size);
        }
      }
    }
  }

  // Hunger & passive regeneration
  if (sim.options.mode !== 'creative') {
    if (sim.options.hungerEnabled) {
      const activeCost = ctrl.moveX !== 0 || ctrl.mineHeld ? 2 : 1;
      player.hungerTickAccum += activeCost;
      if (player.hungerTickAccum >= 30 * 60) {
        player.hungerTickAccum = 0;
        if (player.hunger > 0) player.hunger--;
        else if (player.hp > 0) applyDamage(sim, 1);
      }
      if (player.hunger >= 14 && player.hp < player.maxHp) {
        player.regenTickAccum++;
        if (player.regenTickAccum >= 30 * 4) {
          player.regenTickAccum = 0;
          player.hp = Math.min(player.maxHp, player.hp + 1);
        }
      }
    } else if (player.hp < player.maxHp) {
      player.regenTickAccum++;
      if (player.regenTickAccum >= 30 * 4) {
        player.regenTickAccum = 0;
        player.hp = Math.min(player.maxHp, player.hp + 1);
      }
    }
  }
}

export function applyDamage(sim: DeepDigSim, amount: number): void {
  const { player } = sim;
  if (player.dead || amount <= 0 || sim.options.mode === 'creative') return;
  player.hp = Math.max(0, player.hp - amount);
  sim.soundQueue.push({ type: 'hurt' });
  if (player.hp === 0) {
    player.dead = true;
    sim.mining = null;
    sim.soundQueue.push({ type: 'death' });
    if (sim.options.mode === 'hardcore') {
      sim.hardcoreDeletePending = true;
    } else if (!sim.options.keepInventoryOnDeath) {
      const dropTx = Math.floor(player.px / TILE_SIZE);
      const dropTy = Math.floor(player.py / TILE_SIZE);
      for (let i = 0; i < player.slots.length; i++) {
        const s = player.slots[i];
        if (s) {
          spawnDrop(sim, s.itemId, s.count, dropTx, dropTy, s.durability);
          player.slots[i] = null;
        }
      }
    }
  }
}

export function respawnPlayer(sim: DeepDigSim): void {
  const { world, player } = sim;
  player.dead = false;
  player.hp = player.maxHp;
  player.hunger = player.maxHunger;
  player.air = player.maxAir;
  const rx = player.respawnX || world.spawnX;
  const ry = player.respawnY || world.spawnY;
  player.px = rx * TILE_SIZE + 1;
  player.py = ry * TILE_SIZE - PLAYER_H;
  player.vx = 0;
  player.vy = 0;
  player.fallPeakY = player.py;
  player.hurtCooldown = 30;
}

// ----------------------------------------------------------------------------
// DEBUG CONSOLE COMMAND EXECUTOR (TESTING & SANDBOX)
// ----------------------------------------------------------------------------

export function execDebugCommand(sim: DeepDigSim, rawCmd: string): string {
  const trimmed = rawCmd.trim().toLowerCase();
  if (!trimmed) return 'EMPTY CMD';
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0]!;

  if (cmd === 'help') {
    return 'SPAWN/GIVE/TIME/WEATHER/MODE/HEAL/TP/KILLALL';
  }
  if (cmd === 'heal') {
    sim.player.hp = sim.player.maxHp;
    sim.player.hunger = sim.player.maxHunger;
    sim.player.air = sim.player.maxAir;
    sim.player.dead = false;
    return 'HEALED TO FULL';
  }
  if (cmd === 'killall') {
    const before = sim.mobs.length;
    sim.mobs = sim.mobs.filter((m) => m.kind.startsWith('npc_') || m.tamed);
    return `REMOVED ${before - sim.mobs.length} MOBS`;
  }
  if (cmd === 'mode') {
    const m = parts[1] as GameMode;
    if (m === 'survival' || m === 'hardcore' || m === 'creative') {
      setGameMode(sim, m);
      return `MODE: ${m.toUpperCase()}`;
    }
    return 'USAGE: mode survival|hardcore|creative';
  }
  if (cmd === 'time') {
    const t = parts[1] ?? '';
    if (t === 'dawn') sim.worldTimeSec = DAY_LENGTH * 0.06;
    else if (t === 'day') sim.worldTimeSec = DAY_LENGTH * 0.25;
    else if (t === 'dusk') sim.worldTimeSec = DAY_LENGTH * 0.56;
    else if (t === 'night') sim.worldTimeSec = DAY_LENGTH * 0.78;
    else if (!Number.isNaN(Number(t))) sim.worldTimeSec = Number(t);
    else return 'USAGE: time dawn|day|dusk|night';
    const dn = getDayNightState(sim.worldTimeSec);
    sim.lighting.recomputeFullWorld(sim.world, dn.sunLight);
    return `TIME SET: ${dn.periodLabel}`;
  }
  if (cmd === 'weather') {
    const w = parts[1] as WeatherKind;
    if (w === 'clear' || w === 'rain' || w === 'snow' || w === 'storm') {
      sim.weather = w;
      sim.weatherTimer = 120;
      return `WEATHER: ${w.toUpperCase()}`;
    }
    return 'USAGE: weather clear|rain|snow|storm';
  }
  if (cmd === 'give') {
    const itemId = parts[1] ?? '';
    const cnt = Math.max(1, Math.min(64, Number(parts[2]) || 1));
    if (!ITEMS[itemId]) return `UNKNOWN ITEM: ${itemId.toUpperCase()}`;
    addItemToSlots(sim.player.slots, itemId, cnt);
    recordCollectedItem(sim, itemId);
    return `GAVE ${cnt}x ${itemId.toUpperCase()}`;
  }
  if (cmd === 'spawn') {
    const mk = parts[1] as MobKind;
    const cnt = Math.max(1, Math.min(10, Number(parts[2]) || 1));
    if (!MOB_DEFS[mk]) return `UNKNOWN MOB: ${String(mk).toUpperCase()}`;
    for (let i = 0; i < cnt; i++) {
      spawnMob(
        sim,
        mk,
        sim.player.px + sim.player.facing * (28 + i * 10),
        Math.max(16, sim.player.py - 16)
      );
    }
    return `SPAWNED ${cnt}x ${MOB_DEFS[mk].name}`;
  }
  if (cmd === 'tp') {
    if (parts[1] === 'surface') {
      sim.player.px = sim.world.spawnX * TILE_SIZE + 1;
      sim.player.py = sim.world.spawnY * TILE_SIZE - PLAYER_H;
      sim.player.vx = 0;
      sim.player.vy = 0;
      return 'TP TO SURFACE';
    }
    const tx = Number(parts[1]);
    const ty = Number(parts[2]);
    if (!Number.isNaN(tx) && !Number.isNaN(ty)) {
      sim.player.px = Math.max(8, Math.min(sim.world.width * TILE_SIZE - 16, tx * TILE_SIZE));
      sim.player.py = Math.max(8, Math.min(sim.world.height * TILE_SIZE - 24, ty * TILE_SIZE));
      return `TP ${tx},${ty}`;
    }
    return 'USAGE: tp surface | tp X Y';
  }
  return `UNKNOWN CMD: ${cmd.toUpperCase()}`;
}

// ----------------------------------------------------------------------------
// MASTER 30 FPS SIMULATION STEP
// ----------------------------------------------------------------------------

export function stepSimulationTick(sim: DeepDigSim, ctrl: PlayerControlsInput): UseResult {
  sim.tickCount++;
  sim.playTimeSec += LOGIC_DT;
  sim.worldTimeSec += LOGIC_DT;
  sim.blockedMineFeet = false;

  const dn = getDayNightState(sim.worldTimeSec);
  if (dn.periodLabel === 'DAWN' && sim.lastDayPeriod !== 'DAWN') {
    sim.soundQueue.push({ type: 'day_chime' });
  }
  sim.lastDayPeriod = dn.periodLabel;

  stepWeather(sim);
  stepPlayerPhysics(sim, ctrl);
  stepWorldCells(sim);
  stepFurnaces(sim, dn.sunLight);
  stepDrops(sim);

  const camTileX = Math.max(
    0,
    Math.min(sim.world.width - VIEW_TILES_X, Math.floor(sim.player.px / TILE_SIZE - VIEW_TILES_X * 0.5))
  );
  const camTileY = Math.max(
    0,
    Math.min(sim.world.height - VIEW_TILES_Y, Math.floor(sim.player.py / TILE_SIZE - VIEW_TILES_Y * 0.5))
  );

  // Mark explored fog-of-war tiles around camera / player every 4 ticks
  if (sim.tickCount % 4 === 0) {
    const ptx = Math.floor((sim.player.px + 3) / TILE_SIZE);
    const pty = Math.floor((sim.player.py + 7) / TILE_SIZE);
    const x0 = Math.max(0, ptx - 20);
    const x1 = Math.min(sim.world.width - 1, ptx + 20);
    const y0 = Math.max(0, pty - 12);
    const y1 = Math.min(sim.world.height - 1, pty + 12);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        markExplored(sim.world, x, y);
      }
    }
  }

  // Step mobs, combat, projectiles & flush queued damage/drops/stats
  stepMobsAndCombat(sim, camTileX * TILE_SIZE, camTileY * TILE_SIZE);
  if (sim.pendingPlayerDamage > 0) {
    const dmg = sim.pendingPlayerDamage;
    sim.pendingPlayerDamage = 0;
    applyDamage(sim, dmg);
  }
  if (sim.pendingMobDrops.length > 0) {
    for (const d of sim.pendingMobDrops) {
      spawnDrop(sim, d.itemId, d.count, d.tx, d.ty, d.durability);
    }
    sim.pendingMobDrops.length = 0;
  }
  if (sim.pendingStats.length > 0) {
    for (const sk of sim.pendingStats) {
      incAchievementStat(sim, sk);
    }
    sim.pendingStats.length = 0;
  }

  const pCx = (sim.player.px + PLAYER_W * 0.5) / TILE_SIZE;
  const pCy = (sim.player.py + PLAYER_H * 0.5) / TILE_SIZE;
  sim.aimInReach = Math.hypot(sim.aimTx + 0.5 - pCx, sim.aimTy + 0.5 - pCy) <= MAX_REACH_TILES + 0.6;

  // Bow or Sword combat swing if pressing attack / using bow / clicking near a mob
  let performedCombat = false;
  if (!sim.player.dead) {
    const held = sim.player.slots[sim.player.selectedHotbar] ?? null;
    const heldDef = held ? ITEMS[held.itemId] : undefined;
    if (ctrl.attackPressed) {
      performedCombat = performPlayerAttack(sim);
    } else if (ctrl.placePressed && heldDef?.toolKind === ToolKind.BOW) {
      performedCombat = performPlayerAttack(sim);
    } else if (ctrl.mineHeld && heldDef?.toolKind === ToolKind.SWORD && sim.player.attackCooldown === 0) {
      performedCombat = performPlayerAttack(sim);
    }
  }

  // Mining (held)
  const isCreative = sim.options.mode === 'creative';
  if (!sim.player.dead && !performedCombat && ctrl.mineHeld && (sim.aimInReach || isCreative)) {
    const idx = sim.aimTy * sim.world.width + sim.aimTx;
    const inBounds =
      sim.aimTx >= 0 &&
      sim.aimTx < sim.world.width &&
      sim.aimTy >= 0 &&
      sim.aimTy < sim.world.height;
    const b = inBounds ? (sim.world.blocks[idx] as BlockId) : BlockId.AIR;
    const w = inBounds ? (sim.world.walls[idx] as BlockId) : BlockId.AIR;

    if (b !== BlockId.AIR && !isCreative && isStandingOnTile(sim.player, sim.aimTx, sim.aimTy)) {
      sim.mining = null;
      sim.blockedMineFeet = true;
    } else {
      const targetBlock = b !== BlockId.AIR ? b : sim.wallMode ? w : BlockId.AIR;
      if (
        targetBlock !== BlockId.AIR &&
        targetBlock !== BlockId.BEDROCK &&
        (!BLOCKS[targetBlock].unbreakable || isCreative) &&
        !BLOCKS[targetBlock].liquid
      ) {
        const held = sim.player.slots[sim.player.selectedHotbar] ?? null;
        const total = getMiningDurationSec(targetBlock, held, isCreative);
        if (!sim.mining || sim.mining.tx !== sim.aimTx || sim.mining.ty !== sim.aimTy) {
          sim.mining = { tx: sim.aimTx, ty: sim.aimTy, elapsed: 0, total };
        }
        sim.mining.total = total;
        sim.mining.elapsed += LOGIC_DT;
        sim.player.swingTicks = 6;
        if (sim.tickCount % 6 === 0) {
          sim.soundQueue.push({ type: 'mine_tick', pitch: BLOCKS[targetBlock].soundPitch });
        }
        if (sim.mining.elapsed >= sim.mining.total) {
          breakBlockAt(sim, sim.aimTx, sim.aimTy);
          sim.mining = null;
        }
      } else {
        sim.mining = null;
      }
    }
  } else {
    sim.mining = null;
  }

  let useResult: UseResult = { action: 'none' };
  if (!sim.player.dead) {
    if (ctrl.interactPressed && (sim.aimInReach || isCreative)) {
      useResult = useOrPlaceAtAim(sim, sim.aimTx, sim.aimTy, true);
    } else if (ctrl.placePressed && !performedCombat) {
      if (sim.aimInReach || isCreative) {
        useResult = useOrPlaceAtAim(sim, sim.aimTx, sim.aimTy, false);
      }
    }

    const held = sim.player.slots[sim.player.selectedHotbar];
    const foodVal = held ? ITEMS[held.itemId]?.foodValue : undefined;
    const canEatNow = sim.options.hungerEnabled
      ? sim.player.hunger < sim.player.maxHunger
      : sim.player.hp < sim.player.maxHp;

    if (ctrl.placeHeld && useResult.action === 'none' && foodVal && canEatNow) {
      if (sim.player.eatingItemId !== held!.itemId) {
        sim.player.eatingItemId = held!.itemId;
        sim.player.eatTicks = 0;
      }
      sim.player.eatTicks++;
      if (sim.player.eatTicks % 8 === 0) sim.soundQueue.push({ type: 'mine_tick', pitch: 310 });
      if (sim.player.eatTicks >= 24) {
        sim.player.eatTicks = 0;
        sim.player.eatingItemId = null;
        if (sim.options.hungerEnabled) {
          sim.player.hunger = Math.min(sim.player.maxHunger, sim.player.hunger + foodVal);
        } else {
          sim.player.hp = Math.min(sim.player.maxHp, sim.player.hp + Math.ceil(foodVal * 0.5));
        }
        if (!isCreative) {
          held!.count--;
          if (held!.count <= 0) sim.player.slots[sim.player.selectedHotbar] = null;
        }
        sim.soundQueue.push({ type: 'eat' });
        useResult = { action: 'ate' };
      }
    } else {
      sim.player.eatTicks = 0;
      sim.player.eatingItemId = null;
    }
  }

  sim.lighting.syncViewportSun(sim.world, camTileX, camTileY, dn.sunLight);

  return useResult;
}
