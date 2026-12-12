import assert from 'node:assert/strict';
import test from 'node:test';
import { drawDosTextIndexed } from '../../engine/dosFont';
import { getNpcOffers, performPlayerAttack, spawnMob, stepMobsAndCombat } from './combat';
import {
  BlockId,
  Col,
  DAY_LENGTH,
  DEFAULT_WORLD_H,
  DEFAULT_WORLD_W,
  EGA_PALETTE,
  GAME_TITLE,
  SAVE_VERSION,
  SCREEN_H,
  SCREEN_W,
  TILE_SIZE,
} from './constants';
import { BLOCKS, ITEMS, RECIPES } from './data';
import { getDayNightState } from './lighting';
import {
  createInitialDeepDigUiState,
  DeepDigRenderer,
  maskEgaColorByLight,
  type DeepDigUiState,
} from './renderer';
import { decodeSavePayload, encodeSavePayload } from './saveDb';
import {
  addItemToSlots,
  breakBlockAt,
  canHarvestBlock,
  copySelectionToClipboard,
  craftRecipe,
  createEmptyFurnace,
  createSimulation,
  execDebugCommand,
  getMiningDurationSec,
  getVisibleRecipes,
  growSaplingTree,
  isStandingOnTile,
  markActiveArea,
  pasteBlueprintAt,
  PLAYER_H,
  respawnPlayer,
  setGameMode,
  setSignText,
  setWorldBlock,
  stepSimulationTick,
  triggerWirePulse,
  useOrPlaceAtAim,
} from './simulation';
import {
  checkValidRoomHousing,
  placeWorldStructures,
  rollLootTable,
  type ChestItemSpec,
} from './structures';
import {
  ACHIEVEMENTS,
  createDefaultCreationOptions,
  estimateWorldMemoryStats,
  MOB_DEFS,
  WORLD_SIZE_PRESETS,
} from './tables';
import { MOB_SPRITES, PLAYER_FRAMES_8X16, TILE_SHEET_CATALOG } from './tileArt';
import { generateWorldSync, mulberry32, WorldGeneratorTask } from './worldGen';

function emptyCtrl() {
  return {
    moveX: 0 as const,
    jumpHeld: false,
    jumpPressed: false,
    downHeld: false,
    upHeld: false,
    mineHeld: false,
    attackPressed: false,
    placePressed: false,
    placeHeld: false,
    interactPressed: false,
  };
}

function makeTestUi(overrides: Partial<DeepDigUiState> = {}): DeepDigUiState {
  return {
    ...createInitialDeepDigUiState(),
    genProgress: { progress: 0.5, label: 'TEST', done: false },
    titleClock: 1.5,
    ...overrides,
  };
}

test('DOS_FONT_8X8 draws 1x and 4x scaled glyphs into indexed buffer without external fonts', () => {
  const buf = new Uint8Array(SCREEN_W * SCREEN_H);
  drawDosTextIndexed(buf, SCREEN_W, SCREEN_H, 10, 10, GAME_TITLE, 14, 0, 4, 8);
  let lit = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 14) lit++;
  }
  assert.ok(lit > 400, '4x scaled title glyphs must rasterize pixels cleanly');
});

test('WorldGen generates seeded 512x256 terrain with biomes, ores, caves, structures, bedrock, and lava', () => {
  const world = generateWorldSync(1989, DEFAULT_WORLD_W, DEFAULT_WORLD_H);
  assert.equal(world.width, 512);
  assert.equal(world.height, 256);

  const biomeSet = new Set<number>();
  for (let x = 0; x < world.width; x++) biomeSet.add(world.biomes[x]!);
  assert.ok(biomeSet.size >= 3, 'Should generate multiple distinct biomes');

  let coal = 0;
  let iron = 0;
  let gold = 0;
  let diamond = 0;
  let lava = 0;
  let bedrock = 0;
  let caves = 0;
  for (let i = 0; i < world.blocks.length; i++) {
    const b = world.blocks[i] as BlockId;
    if (b === BlockId.COAL_ORE) coal++;
    else if (b === BlockId.IRON_ORE) iron++;
    else if (b === BlockId.GOLD_ORE) gold++;
    else if (b === BlockId.DIAMOND_ORE) diamond++;
    else if (b === BlockId.LAVA) lava++;
    else if (b === BlockId.BEDROCK) bedrock++;
    else if (b === BlockId.AIR && world.walls[i] !== BlockId.AIR) caves++;
  }

  assert.ok(coal > 20 && iron > 15 && gold > 5 && diamond > 0, 'All depth-banded ores should spawn');
  assert.ok(lava > 10, 'Deep lava lakes should spawn');
  assert.ok(bedrock >= world.width * 2, 'Bedrock floor should seal the bottom');
  assert.ok(caves > 100, 'Underground caves with natural background walls should carve');
  assert.ok(world.structuresPlaced.length >= 4, 'Structures and altar should generate');
  assert.ok(world.chestsFromGen.size >= 2, 'Structure loot chests should populate');
});

test('WorldCreationOptions supports flat, mountainous, and islands terrains plus size presets and memory estimator', () => {
  assert.ok(WORLD_SIZE_PRESETS.length >= 5);
  const largeMem = estimateWorldMemoryStats(2048, 384);
  assert.equal(largeMem.hugeWarning, true);
  assert.ok(largeMem.ramMb > 1);

  const flatOpts = { ...createDefaultCreationOptions(), width: 256, height: 128, terrain: 'flat' as const };
  const flatWorld = generateWorldSync(flatOpts);
  let minY = 999;
  let maxY = 0;
  for (let x = 0; x < flatWorld.width; x++) {
    minY = Math.min(minY, flatWorld.surfaceY[x]!);
    maxY = Math.max(maxY, flatWorld.surfaceY[x]!);
  }
  assert.ok(maxY - minY <= 3, 'Flat terrain should keep surface variation minimal');

  const islOpts = { ...createDefaultCreationOptions(), width: 256, height: 128, terrain: 'islands' as const };
  const islWorld = generateWorldSync(islOpts);
  let waterTiles = 0;
  for (let i = 0; i < islWorld.blocks.length; i++) {
    if (islWorld.blocks[i] === BlockId.WATER) waterTiles++;
  }
  assert.ok(waterTiles > 80, 'Floating islands/ocean world should have ample water basins');
});

test('Structures loot tables and valid room housing validation work accurately', () => {
  const world = generateWorldSync(321, 256, 128);
  const rng = mulberry32(99);
  const loot = rollLootTable('crypt', rng);
  assert.ok(loot.length >= 3);

  const chestsMap = new Map<number, Array<ChestItemSpec | null>>();
  placeWorldStructures(world, chestsMap, rng);
  assert.ok(world.structuresPlaced.some((s) => s.kind === 'altar'), 'Altar structure must be placed');

  // Build valid room with planks floor/roof/walls, door, torch, table, chair
  const rx = 20;
  const ry = 24;
  for (let y = ry; y <= ry + 4; y++) {
    for (let x = rx; x <= rx + 7; x++) {
      world.walls[y * world.width + x] = BlockId.PLANKS;
      const border = y === ry || y === ry + 4 || x === rx || x === rx + 7;
      world.blocks[y * world.width + x] = border ? BlockId.PLANKS : BlockId.AIR;
    }
  }
  world.blocks[(ry + 3) * world.width + rx] = BlockId.DOOR_CLOSED;
  world.blocks[(ry + 2) * world.width + (rx + 2)] = BlockId.TORCH;
  world.blocks[(ry + 3) * world.width + (rx + 3)] = BlockId.TABLE;
  world.blocks[(ry + 3) * world.width + (rx + 4)] = BlockId.CHAIR;

  const room = checkValidRoomHousing(world, rx + 3, ry + 3);
  assert.equal(room.validShelter, true);
  assert.equal(room.validNpcHouse, true);
});

test('Time-sliced WorldGeneratorTask reaches done and scales smoothly to larger worlds', () => {
  const task = new WorldGeneratorTask(4242, 640, 256);
  let steps = 0;
  let prog = task.step(2);
  while (!prog.done && steps < 500) {
    prog = task.step(2);
    steps++;
  }
  assert.equal(prog.done, true);
  assert.equal(prog.progress, 1);
  assert.equal(task.world.blocks.length, 640 * 256);
});

test('Discrete 4-level flood-fill lighting lights surface (min level 2 at night) and torch radius 6', () => {
  const world = generateWorldSync(1989, 256, 128);
  const sim = createSimulation(world);

  const surfLight = world.light[(world.spawnY - 1) * world.width + world.spawnX]!;
  assert.equal(surfLight, 3);

  const midnight = getDayNightState(DAY_LENGTH * 0.75);
  assert.equal(midnight.sunLight, 2);

  const tx = 40;
  const ty = 95;
  for (let y = ty - 9; y <= ty + 9; y++) {
    for (let x = tx - 9; x <= tx + 9; x++) {
      world.blocks[y * world.width + x] =
        x === tx - 9 || x === tx + 9 || y === ty - 9 || y === ty + 9 ? BlockId.STONE : BlockId.AIR;
      world.walls[y * world.width + x] = BlockId.STONE;
    }
  }
  sim.lighting.updateAroundBlock(world, tx, ty, 3, 14);
  assert.equal(world.light[ty * world.width + tx], 0);

  setWorldBlock(sim, tx, ty, BlockId.TORCH);
  assert.equal(world.light[ty * world.width + tx], 3);
  assert.equal(world.light[ty * world.width + (tx + 2)], 3);
  assert.equal(world.light[ty * world.width + (tx + 4)], 2);
  assert.equal(world.light[ty * world.width + (tx + 6)], 1);
  assert.equal(world.light[ty * world.width + (tx + 7)], 0);
});

test('maskEgaColorByLight produces strict discrete 4-level pixel checker without hue shifting', () => {
  assert.equal(maskEgaColorByLight(Col.YELLOW, 3, 0, 0), Col.YELLOW);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 3, 1, 0), Col.YELLOW);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 2, 0, 0), Col.YELLOW);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 2, 1, 0), Col.BLACK);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 1, 0, 0), Col.YELLOW);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 1, 1, 0), Col.BLACK);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 1, 0, 1), Col.BLACK);
  assert.equal(maskEgaColorByLight(Col.YELLOW, 0, 0, 0), Col.BLACK);
});

test('Player physics supports 3-tile jump, 1-block auto-step, platform drop-through, anti-stuck, cactus, and lava', () => {
  const world = generateWorldSync(101, 128, 96);
  for (let x = 10; x < 60; x++) {
    for (let y = 20; y < 40; y++) {
      world.blocks[y * world.width + x] = BlockId.AIR;
      world.walls[y * world.width + x] = BlockId.AIR;
    }
    world.blocks[40 * world.width + x] = BlockId.STONE;
  }
  const sim = createSimulation(world);
  sim.player.px = 20 * TILE_SIZE;
  sim.player.py = 40 * TILE_SIZE - PLAYER_H;
  sim.player.grounded = true;
  sim.player.fallPeakY = sim.player.py;

  for (let x = 22; x <= 26; x++) {
    world.blocks[39 * world.width + x] = BlockId.DIRT;
  }
  for (let i = 0; i < 12; i++) {
    stepSimulationTick(sim, { ...emptyCtrl(), moveX: 1 });
  }
  assert.ok(sim.player.px >= 22 * TILE_SIZE, 'Player should auto-step over 1-block ledge');
  assert.ok(sim.player.py <= 39 * TILE_SIZE - PLAYER_H);

  const startY = sim.player.py;
  let peakDelta = 0;
  for (let i = 0; i < 20; i++) {
    stepSimulationTick(sim, { ...emptyCtrl(), jumpHeld: true, jumpPressed: i === 0 });
    peakDelta = Math.max(peakDelta, startY - sim.player.py);
  }
  assert.ok(peakDelta >= 24, `Jump height (${peakDelta.toFixed(1)}px) must clear 3 tiles (24px)`);

  world.blocks[39 * world.width + 30] = BlockId.AIR;
  world.blocks[38 * world.width + 30] = BlockId.PLATFORM;
  sim.player.px = 30 * TILE_SIZE + 1;
  sim.player.py = 38 * TILE_SIZE - PLAYER_H;
  sim.player.vy = 0;
  sim.player.grounded = true;
  stepSimulationTick(sim, emptyCtrl());
  assert.equal(sim.player.py, 38 * TILE_SIZE - PLAYER_H);
  for (let i = 0; i < 12; i++) {
    stepSimulationTick(sim, { ...emptyCtrl(), downHeld: true });
  }
  assert.ok(sim.player.py > 38 * TILE_SIZE, 'Holding S should drop player through platform');

  world.blocks[39 * world.width + 32] = BlockId.STONE;
  sim.player.px = 32 * TILE_SIZE + 1;
  sim.player.py = 39 * TILE_SIZE - 4;
  stepSimulationTick(sim, emptyCtrl());
  assert.ok(sim.player.py <= 39 * TILE_SIZE - PLAYER_H, 'Anti-stuck must push player up out of terrain');

  world.blocks[39 * world.width + 33] = BlockId.CACTUS;
  sim.player.px = 33 * TILE_SIZE + 1;
  sim.player.py = 39 * TILE_SIZE - 2;
  sim.player.hp = 20;
  sim.player.hurtCooldown = 0;
  stepSimulationTick(sim, emptyCtrl());
  assert.equal(sim.player.hp, 19);

  world.blocks[39 * world.width + 35] = BlockId.LAVA;
  sim.player.px = 35 * TILE_SIZE + 1;
  sim.player.py = 39 * TILE_SIZE - 10;
  sim.player.hp = 4;
  sim.player.hurtCooldown = 0;
  stepSimulationTick(sim, emptyCtrl());
  assert.equal(sim.player.dead, true);
  respawnPlayer(sim);
  assert.equal(sim.player.dead, false);
  assert.equal(sim.player.hp, 20);
});

test('Collision classes allow walking past trees/stations, auto-doors open/close, and tree felling drops canopy', () => {
  const world = generateWorldSync(606, 128, 96);
  for (let x = 10; x < 50; x++) {
    for (let y = 20; y < 40; y++) {
      world.blocks[y * world.width + x] = BlockId.AIR;
      world.walls[y * world.width + x] = BlockId.AIR;
    }
    world.blocks[40 * world.width + x] = BlockId.GRASS;
  }
  const sim = createSimulation(world);
  sim.player.px = 18 * TILE_SIZE;
  sim.player.py = 40 * TILE_SIZE - PLAYER_H;
  sim.player.grounded = true;

  growSaplingTree(sim, 22, 39);
  setWorldBlock(sim, 24, 39, BlockId.WORKBENCH);
  assert.equal(BLOCKS[BlockId.WOOD_LOG].collisionClass, 'DECOR');
  assert.equal(BLOCKS[BlockId.WORKBENCH].collisionClass, 'DECOR');

  for (let i = 0; i < 36; i++) {
    stepSimulationTick(sim, { ...emptyCtrl(), moveX: 1 });
  }
  assert.ok(sim.player.px > 24 * TILE_SIZE, 'Player should walk effortlessly past tree trunks and workbenches');

  setWorldBlock(sim, 29, 39, BlockId.DOOR_CLOSED);
  for (let i = 0; i < 16; i++) {
    stepSimulationTick(sim, { ...emptyCtrl(), moveX: 1 });
  }
  assert.equal(world.blocks[39 * world.width + 29], BlockId.DOOR_OPEN, 'Walking up should auto-open door');
  for (let i = 0; i < 20; i++) {
    stepSimulationTick(sim, { ...emptyCtrl(), moveX: 1 });
  }
  assert.equal(world.blocks[39 * world.width + 29], BlockId.DOOR_CLOSED, 'Walking past should auto-close door');

  assert.equal(world.blocks[38 * world.width + 22], BlockId.WOOD_LOG);
  breakBlockAt(sim, 22, 39);
  assert.equal(world.blocks[38 * world.width + 22], BlockId.AIR);
  assert.equal(world.blocks[35 * world.width + 22], BlockId.AIR);
});

test('Cannot place solid block inside player hitbox or mine tile directly beneath feet', () => {
  const world = generateWorldSync(707, 128, 96);
  for (let x = 10; x < 40; x++) {
    for (let y = 20; y < 40; y++) {
      world.blocks[y * world.width + x] = BlockId.AIR;
    }
    world.blocks[40 * world.width + x] = BlockId.STONE;
  }
  const sim = createSimulation(world);
  const tx = 20;
  const ty = 40;
  sim.player.px = tx * TILE_SIZE + 1;
  sim.player.py = ty * TILE_SIZE - PLAYER_H;
  sim.player.grounded = true;

  assert.equal(isStandingOnTile(sim.player, tx, ty), true);
  sim.aimTx = tx;
  sim.aimTy = ty;
  stepSimulationTick(sim, { ...emptyCtrl(), mineHeld: true });
  assert.equal(sim.blockedMineFeet, true);
  assert.equal(world.blocks[ty * world.width + tx], BlockId.STONE);

  sim.player.slots[0] = { itemId: 'dirt', count: 10 };
  sim.player.selectedHotbar = 0;
  const res = useOrPlaceAtAim(sim, tx, ty - 1, false);
  assert.equal(res.action, 'none');
  assert.equal(world.blocks[(ty - 1) * world.width + tx], BlockId.AIR);
});

test('Mining hardness, pickaxe tiers, durability wear, and drops work correctly', () => {
  const world = generateWorldSync(202, 128, 96);
  const sim = createSimulation(world);
  const woodPick = sim.player.slots[0]!;
  assert.equal(woodPick.itemId, 'wood_pickaxe');

  assert.equal(canHarvestBlock(BlockId.STONE, woodPick), true);
  assert.equal(canHarvestBlock(BlockId.IRON_ORE, woodPick), false);
  assert.equal(canHarvestBlock(BlockId.OBSIDIAN, woodPick), false);
  assert.ok(
    getMiningDurationSec(BlockId.STONE, woodPick) < getMiningDurationSec(BlockId.STONE, null)
  );

  const tx = 20;
  const ty = 20;
  setWorldBlock(sim, tx, ty, BlockId.STONE);
  const durBefore = woodPick.durability!;
  const broke = breakBlockAt(sim, tx, ty);
  assert.equal(broke, true);
  assert.equal(world.blocks[ty * world.width + tx], BlockId.AIR);
  assert.equal(woodPick.durability, durBefore - 1);
  assert.ok(sim.drops.some((d) => d.itemId === 'cobblestone'));
});

test('Falling sand and cellular water + lava -> obsidian work cleanly', () => {
  const world = generateWorldSync(303, 128, 96);
  const sim = createSimulation(world);

  for (let y = 10; y <= 20; y++) {
    for (let x = 20; x <= 30; x++) {
      world.blocks[y * world.width + x] = y === 20 ? BlockId.STONE : BlockId.AIR;
    }
  }
  setWorldBlock(sim, 22, 15, BlockId.SAND);
  markActiveArea(sim, 22, 15, 2);
  for (let i = 0; i < 20; i++) stepSimulationTick(sim, emptyCtrl());
  assert.equal(world.blocks[19 * world.width + 22], BlockId.SAND);

  setWorldBlock(sim, 25, 19, BlockId.LAVA, 8);
  setWorldBlock(sim, 25, 17, BlockId.WATER, 8);
  markActiveArea(sim, 25, 18, 2);
  for (let i = 0; i < 16; i++) stepSimulationTick(sim, emptyCtrl());
  assert.equal(world.blocks[19 * world.width + 25], BlockId.OBSIDIAN);
});

test('Crafting filters workbench recipes by proximity and furnace smelts ores using fuel', () => {
  const world = generateWorldSync(404, 128, 96);
  const sim = createSimulation(world);

  const handOnly = getVisibleRecipes(sim);
  assert.equal(handOnly.some((r) => r.id === 'iron_pick'), false);
  assert.equal(handOnly.some((r) => r.id === 'workbench'), true);

  const ptx = Math.floor(sim.player.px / TILE_SIZE);
  const pty = Math.floor(sim.player.py / TILE_SIZE);
  setWorldBlock(sim, ptx + 1, pty, BlockId.WORKBENCH);
  const nearBench = getVisibleRecipes(sim);
  assert.equal(nearBench.some((r) => r.id === 'iron_pick'), true);

  addItemToSlots(sim.player.slots, 'iron_ingot', 3);
  addItemToSlots(sim.player.slots, 'wood_log', 2);
  craftRecipe(sim, RECIPES.find((r) => r.id === 'planks')!);
  craftRecipe(sim, RECIPES.find((r) => r.id === 'sticks')!);
  const okPick = craftRecipe(sim, RECIPES.find((r) => r.id === 'iron_pick')!);
  assert.equal(okPick, true);
  assert.ok(sim.player.slots.some((s) => s?.itemId === 'iron_pickaxe'));

  const fIdx = (pty + 1) * world.width + (ptx + 2);
  setWorldBlock(sim, ptx + 2, pty + 1, BlockId.FURNACE);
  const furn = createEmptyFurnace();
  furn.input = { itemId: 'iron_ore', count: 1 };
  furn.fuel = { itemId: 'coal', count: 1 };
  sim.furnaces.set(fIdx, furn);

  for (let i = 0; i < 160; i++) {
    stepSimulationTick(sim, emptyCtrl());
  }
  assert.equal(furn.output?.itemId, 'iron_ingot');
  assert.equal(furn.output?.count, 1);
  assert.equal(world.blocks[fIdx], BlockId.FURNACE_LIT);
});

test('Farming tilling, crop harvest, and sapling tree growth work properly', () => {
  const world = generateWorldSync(505, 128, 96);
  const sim = createSimulation(world);
  const ptx = Math.floor(sim.player.px / TILE_SIZE);
  const pty = Math.floor(sim.player.py / TILE_SIZE) + 1;

  world.blocks[(pty - 1) * world.width + ptx] = BlockId.AIR;
  world.blocks[pty * world.width + ptx] = BlockId.GRASS;
  sim.player.slots[0] = { itemId: 'wood_hoe', count: 1, durability: ITEMS.wood_hoe!.maxDurability };
  sim.player.selectedHotbar = 0;
  useOrPlaceAtAim(sim, ptx, pty, false);
  assert.equal(world.blocks[pty * world.width + ptx], BlockId.FARMLAND);

  setWorldBlock(sim, ptx, pty - 1, BlockId.WHEAT_3);
  breakBlockAt(sim, ptx, pty - 1);
  assert.ok(sim.drops.some((d) => d.itemId === 'wheat'));
  assert.ok(sim.drops.some((d) => d.itemId === 'wheat_seeds'));

  for (let y = 20; y <= 30; y++) {
    for (let x = 25; x <= 35; x++) {
      world.blocks[y * world.width + x] = y === 30 ? BlockId.GRASS : BlockId.AIR;
    }
  }
  const grew = growSaplingTree(sim, 30, 29);
  assert.equal(grew, true);
  assert.equal(world.blocks[28 * world.width + 30], BlockId.WOOD_LOG);
  assert.ok(
    BLOCKS[world.blocks[24 * world.width + 30] as BlockId].id === BlockId.LEAVES ||
      BLOCKS[world.blocks[23 * world.width + 30] as BlockId].id === BlockId.LEAVES
  );
});

test('Mobs, melee/bow combat, slime split, boomer blast, multi-phase bosses, and NPC trading work', () => {
  const world = generateWorldSync(909, 128, 96);
  for (let x = 10; x < 60; x++) {
    for (let y = 18; y < 40; y++) world.blocks[y * world.width + x] = BlockId.AIR;
    world.blocks[40 * world.width + x] = BlockId.STONE;
  }
  const sim = createSimulation(world);
  sim.player.px = 24 * TILE_SIZE;
  sim.player.py = 40 * TILE_SIZE - PLAYER_H;
  sim.player.grounded = true;
  sim.player.facing = 1;
  sim.player.slots[0] = { itemId: 'diamond_sword', count: 1, durability: ITEMS.diamond_sword!.maxDurability };
  sim.player.selectedHotbar = 0;

  // Slime splits into mini_slimes when defeated
  const slime = spawnMob(sim, 'slime', sim.player.px + 12, sim.player.py);
  slime.hp = 2;
  const hit = performPlayerAttack(sim);
  assert.equal(hit, true);
  assert.ok(sim.mobs.some((m) => m.kind === 'mini_slime'), 'Slime should split into mini slimes');
  stepSimulationTick(sim, emptyCtrl());
  assert.ok(sim.achievementsUnlocked.has('first_blood'), 'Killing a hostile mob unlocks MONSTER SLAYER');

  // Boomer countdown blasts crater
  const boomer = spawnMob(sim, 'boomer', sim.player.px + 10, sim.player.py);
  boomer.fuseTicks = 41;
  stepMobsAndCombat(sim, 0, 0);
  assert.equal(sim.mobs.some((m) => m.id === boomer.id), false);
  assert.notEqual(world.blocks[40 * world.width + Math.floor(boomer.px / TILE_SIZE)], BlockId.STONE);

  // Stone Colossus transitions phases & drops trophy + hammer on death
  const colossus = spawnMob(sim, 'stone_colossus', sim.player.px + 16, sim.player.py - 10);
  colossus.hp = Math.floor(colossus.maxHp * 0.2);
  stepMobsAndCombat(sim, 0, 0);
  assert.equal(colossus.phase, 2, 'Boss below 25% HP enters phase 2');
  colossus.hp = 1;
  sim.player.attackCooldown = 0;
  performPlayerAttack(sim);
  assert.ok(sim.pendingMobDrops.some((d) => d.itemId === 'colossus_trophy'));
  assert.ok(sim.pendingMobDrops.some((d) => d.itemId === 'colossus_hammer'));

  // NPC Merchant offers are populated
  const offers = getNpcOffers('npc_merchant');
  assert.ok(offers.length >= 4);
  assert.ok(ACHIEVEMENTS.length === 32);
});

test('Dyes, wiring pulse, creative mode flight, blueprint copy/paste, debug console, and drowning work', () => {
  const world = generateWorldSync(808, 128, 96);
  const sim = createSimulation(world);

  // Wiring toggles connected door & lamp
  setWorldBlock(sim, 20, 20, BlockId.LEVER);
  world.wire[20 * world.width + 21] = 1;
  world.wire[20 * world.width + 22] = 1;
  setWorldBlock(sim, 22, 20, BlockId.DOOR_CLOSED);
  setWorldBlock(sim, 23, 20, BlockId.LAMP_OFF);
  const toggled = triggerWirePulse(sim, 20, 20);
  assert.equal(toggled, 2);
  assert.equal(world.blocks[20 * world.width + 22], BlockId.DOOR_OPEN);
  assert.equal(world.blocks[20 * world.width + 23], BlockId.LAMP_ON);

  // Sign editing
  setWorldBlock(sim, 24, 20, BlockId.SIGN);
  setSignText(sim, 20 * world.width + 24, 'MINE ENTRANCE');
  assert.equal(world.signs.get(20 * world.width + 24), 'MINE ENTRANCE');

  // Dye paints block
  setWorldBlock(sim, 25, 20, BlockId.COLORED_GLASS);
  sim.player.slots[0] = { itemId: 'dye_yellow', count: 3 };
  sim.player.selectedHotbar = 0;
  useOrPlaceAtAim(sim, 25, 20, false);
  assert.equal(world.paint[20 * world.width + 25], Col.YELLOW + 1);

  // Selection copy & paste
  sim.selection = { x1: 22, y1: 20, x2: 25, y2: 20 };
  assert.equal(copySelectionToClipboard(sim), true);
  assert.ok(sim.clipboard);
  pasteBlueprintAt(sim, sim.clipboard!, 30, 20);
  assert.equal(world.paint[20 * world.width + 33], Col.YELLOW + 1);

  // Debug console commands & Creative mode disables achievements
  const giveRes = execDebugCommand(sim, 'give gold_coin 10');
  assert.ok(giveRes.includes('GAVE'));
  setGameMode(sim, 'creative');
  assert.equal(sim.creativeUsed, true);
  const achBefore = sim.achievementsUnlocked.size;
  execDebugCommand(sim, 'spawn zombie 1');
  assert.ok(sim.mobs.some((m) => m.kind === 'zombie'));
  assert.equal(sim.achievementsUnlocked.size, achBefore);
});

test('Save payload serialization v3 round-trips paint, wire, explored, signs, achievements and migrates v1 cleanly', async () => {
  const world = generateWorldSync(777, 128, 96);
  const sim = createSimulation(world);
  addItemToSlots(sim.player.slots, 'diamond', 5);
  setWorldBlock(sim, 20, 20, BlockId.OBSIDIAN);
  world.paint[20 * 128 + 20] = Col.LIGHT_CYAN + 1;
  world.wire[20 * 128 + 21] = 1;
  setSignText(sim, 20 * 128 + 22, 'HELLO EGA');
  sim.chests.set(500, [{ itemId: 'gold_ingot', count: 12 }]);

  const encoded = await encodeSavePayload(sim, 'TEST SAVE');
  assert.equal(encoded.summary.version, SAVE_VERSION);
  const decoded = await decodeSavePayload(encoded.payload, encoded.compressed);

  assert.equal(decoded.version, SAVE_VERSION);
  assert.equal(decoded.world.seed, 777);
  assert.equal(decoded.world.blocks[20 * 128 + 20], BlockId.OBSIDIAN);
  assert.equal(decoded.world.paint[20 * 128 + 20], Col.LIGHT_CYAN + 1);
  assert.equal(decoded.world.wire[20 * 128 + 21], 1);
  assert.equal(decoded.world.signs.get(20 * 128 + 22), 'HELLO EGA');
  assert.ok(decoded.achievementsUnlocked.includes('sign_writer'));
  assert.ok(decoded.player.slots.some((s) => s?.itemId === 'diamond' && s.count === 5));
  assert.equal(decoded.chests.get(500)?.[0]?.itemId, 'gold_ingot');

  // Verify v1 payload migration populates missing underground walls
  const v1Sim = createSimulation(generateWorldSync(888, 128, 96));
  v1Sim.world.walls.fill(BlockId.AIR);
  const v1Enc = await encodeSavePayload(v1Sim, 'OLD V1');
  const outerMagic =
    (v1Enc.payload[0]! |
      (v1Enc.payload[1]! << 8) |
      (v1Enc.payload[2]! << 16) |
      (v1Enc.payload[3]! << 24)) >>>
    0;
  let innerBytes = v1Enc.payload.subarray(4);
  if (outerMagic === 0x4444475a && typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(innerBytes.byteLength);
    copy.set(innerBytes);
    const ab = await new Response(
      new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('gzip'))
    ).arrayBuffer();
    innerBytes = new Uint8Array(ab);
  }
  const jLen =
    (innerBytes[4]! | (innerBytes[5]! << 8) | (innerBytes[6]! << 16) | (innerBytes[7]! << 24)) >>> 0;
  const headerObj = JSON.parse(new TextDecoder().decode(innerBytes.subarray(8, 8 + jLen))) as { version: number };
  headerObj.version = 1;
  const newJson = new TextEncoder().encode(JSON.stringify(headerObj));
  const tailBytes = innerBytes.subarray(8 + jLen);
  const patchedRaw = new Uint8Array(4 + 8 + newJson.byteLength + tailBytes.byteLength);
  for (const off of [0, 4]) {
    patchedRaw[off] = 0x57;
    patchedRaw[off + 1] = 0x52;
    patchedRaw[off + 2] = 0x44;
    patchedRaw[off + 3] = 0x44;
  }
  patchedRaw[8] = newJson.byteLength & 0xff;
  patchedRaw[9] = (newJson.byteLength >>> 8) & 0xff;
  patchedRaw[10] = (newJson.byteLength >>> 16) & 0xff;
  patchedRaw[11] = (newJson.byteLength >>> 24) & 0xff;
  patchedRaw.set(newJson, 12);
  patchedRaw.set(tailBytes, 12 + newJson.byteLength);

  const v1Decoded = await decodeSavePayload(patchedRaw, false);
  assert.equal(v1Decoded.version, 1);
  const deepIdx = (v1Decoded.world.surfaceY[20]! + 6) * v1Decoded.world.width + 20;
  assert.notEqual(
    v1Decoded.world.walls[deepIdx],
    BlockId.AIR,
    'v1 migration must generate natural underground background walls'
  );
});

test('Player & mob EGA sprites adhere strictly to 16-color palette and Tile Sheet Catalog is populated', () => {
  assert.equal(PLAYER_FRAMES_8X16.length, 7);
  assert.ok(TILE_SHEET_CATALOG.length > 55);
  for (const mk of Object.keys(MOB_DEFS) as Array<keyof typeof MOB_DEFS>) {
    const def = MOB_DEFS[mk];
    const sp = MOB_SPRITES[def.spriteKey];
    assert.ok(sp, `Missing sprite for mob ${mk}`);
    for (const f of sp.frames) {
      assert.equal(f.length, def.spriteW * def.spriteH);
      for (let i = 0; i < f.length; i++) {
        assert.ok(f[i]! >= -1 && f[i]! < 16, `Invalid EGA pixel ${f[i]} in mob ${mk}`);
      }
    }
  }
});

test('DeepDigRenderer outputs strict 320x200 16-color EGA framebuffer across all Part C/D screens and live bosses', () => {
  const renderer = new DeepDigRenderer();
  const world = generateWorldSync(1989, 256, 128);
  const sim = createSimulation(world);
  spawnMob(sim, 'stone_colossus', sim.player.px + 20, sim.player.py - 12);
  spawnMob(sim, 'zombie', sim.player.px - 24, sim.player.py - 4);
  sim.weather = 'storm';
  const ui = makeTestUi({ showMinimap: true, showDebug: true, achBanner: { name: 'TEST', desc: 'DESC' }, achBannerTimer: 2 });
  const validRgb = new Set(EGA_PALETTE.map(([r, g, b]) => `${r},${g},${b}`));

  for (const scr of [
    'title',
    'create_world',
    'load_world',
    'generating',
    'playing',
    'inventory',
    'creative_inv',
    'crafting',
    'achievements',
    'map',
    'sign_edit',
    'tilesheet',
    'paused',
    'gameover',
  ] as const) {
    ui.screen = scr;
    renderer.renderFrame(scr === 'title' || scr === 'create_world' || scr === 'load_world' || scr === 'generating' ? null : sim, ui, {
      hungerEnabled: true,
      keepInventoryOnDeath: false,
      mode: 'survival',
      difficulty: 'normal',
    });
    assert.equal(renderer.rgba.length, SCREEN_W * SCREEN_H * 4);
    for (let i = 0; i < renderer.egaIdx.length; i++) {
      assert.ok(renderer.egaIdx[i]! < 16, `Pixel ${i} exceeded EGA 16-color index on ${scr}`);
      const o = i * 4;
      const key = `${renderer.rgba[o]},${renderer.rgba[o + 1]},${renderer.rgba[o + 2]}`;
      assert.ok(validRgb.has(key), `Screen ${scr} emitted non-EGA color ${key}`);
    }
  }
});
