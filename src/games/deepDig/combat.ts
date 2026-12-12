import {
  BlockId,
  Col,
  LOGIC_DT,
  TILE_SIZE,
  ToolKind,
} from './constants';
import { BLOCKS, ITEMS } from './data';
import { getDayNightState } from './lighting';
import { checkValidRoomHousing, rollLootTable } from './structures';
import {
  DIFFICULTY_SCALING,
  MOB_DEFS,
  type MobKind,
} from './tables';
import type { DeepDigSim } from './simulation';

/**
 * ============================================================================
 * DEEP DIG — MOBS, COMBAT, PROJECTILES, BOSSES, TAMING & NPC HOUSING AI
 * Pure simulation logic shared by browser runtime and Node unit tests.
 * ============================================================================
 */

export interface MobEntity {
  id: number;
  kind: MobKind;
  px: number;
  py: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  hp: number;
  maxHp: number;
  hurtTicks: number;
  phase: 0 | 1 | 2;
  stateTimer: number;
  fuseTicks: number;
  tamed: boolean;
  grounded: boolean;
  animAccum: number;
  homeTx?: number;
  homeTy?: number;
}

export interface ProjectileEntity {
  id: number;
  kind: 'arrow' | 'enemy_arrow' | 'rock' | 'fireball' | 'dart';
  fromPlayer: boolean;
  px: number;
  py: number;
  vx: number;
  vy: number;
  damage: number;
  lifeTicks: number;
}

export interface FloatingText {
  px: number;
  py: number;
  vy: number;
  text: string;
  color: number;
  lifeTicks: number;
}

export interface NpcTradeOffer {
  label: string;
  costItem: string;
  costCount: number;
  outItem?: string;
  outCount?: number;
  healFull?: boolean;
}

export function getNpcOffers(kind: MobKind): NpcTradeOffer[] {
  if (kind === 'npc_nurse') {
    return [
      { label: 'FULL HEAL + CURE', costItem: 'gold_coin', costCount: 5, healFull: true },
      { label: 'COOKED STEAK x2', costItem: 'gold_coin', costCount: 4, outItem: 'cooked_meat', outCount: 2 },
    ];
  }
  if (kind === 'npc_blacksmith') {
    return [
      { label: 'IRON INGOT x2', costItem: 'gold_coin', costCount: 8, outItem: 'iron_ingot', outCount: 2 },
      { label: 'ARROWS x12', costItem: 'gold_coin', costCount: 4, outItem: 'arrow', outCount: 12 },
      { label: 'WIRE WRENCH', costItem: 'gold_coin', costCount: 15, outItem: 'wire_tool', outCount: 1 },
      { label: 'MINECART', costItem: 'gold_coin', costCount: 18, outItem: 'minecart_item', outCount: 1 },
    ];
  }
  return [
    { label: 'TORCHES x12', costItem: 'gold_coin', costCount: 3, outItem: 'torch', outCount: 12 },
    { label: 'BREAD x3', costItem: 'gold_coin', costCount: 3, outItem: 'bread', outCount: 3 },
    { label: 'FISHING ROD', costItem: 'gold_coin', costCount: 10, outItem: 'fishing_rod', outCount: 1 },
    { label: 'YELLOW DYE x4', costItem: 'gold_coin', costCount: 4, outItem: 'dye_yellow', outCount: 4 },
    { label: 'CYAN DYE x4', costItem: 'gold_coin', costCount: 4, outItem: 'dye_cyan', outCount: 4 },
  ];
}

function isMobSolidAt(sim: DeepDigSim, x0: number, y0: number, w: number, h: number): boolean {
  const { world } = sim;
  const tx0 = Math.floor(x0 / TILE_SIZE);
  const tx1 = Math.floor((x0 + w - 0.01) / TILE_SIZE);
  const ty0 = Math.floor(y0 / TILE_SIZE);
  const ty1 = Math.floor((y0 + h - 0.01) / TILE_SIZE);
  for (let ty = ty0; ty <= ty1; ty++) {
    if (ty < 0) continue;
    if (ty >= world.height) return true;
    for (let tx = tx0; tx <= tx1; tx++) {
      if (tx < 0 || tx >= world.width) return true;
      const b = world.blocks[ty * world.width + tx] as BlockId;
      if (BLOCKS[b].collisionClass === 'SOLID') return true;
    }
  }
  return false;
}

export function addFloatingText(
  sim: DeepDigSim,
  px: number,
  py: number,
  text: string,
  color = Col.LIGHT_RED
): void {
  sim.floatingTexts.push({
    px,
    py,
    vy: -0.45,
    text,
    color,
    lifeTicks: 26,
  });
  if (sim.floatingTexts.length > 32) {
    sim.floatingTexts.shift();
  }
}

export function spawnMob(
  sim: DeepDigSim,
  kind: MobKind,
  px: number,
  py: number,
  tamed = false
): MobEntity {
  const def = MOB_DEFS[kind];
  const mob: MobEntity = {
    id: sim.nextMobId++,
    kind,
    px: Math.max(8, Math.min(sim.world.width * TILE_SIZE - def.w - 8, px)),
    py: Math.max(8, Math.min(sim.world.height * TILE_SIZE - def.h - 8, py)),
    vx: 0,
    vy: 0,
    facing: 1,
    hp: def.maxHp,
    maxHp: def.maxHp,
    hurtTicks: 0,
    phase: 0,
    stateTimer: 20,
    fuseTicks: 0,
    tamed,
    grounded: false,
    animAccum: 0,
  };
  sim.mobs.push(mob);
  return mob;
}

export function spawnProjectile(
  sim: DeepDigSim,
  kind: ProjectileEntity['kind'],
  fromPlayer: boolean,
  px: number,
  py: number,
  vx: number,
  vy: number,
  damage: number
): ProjectileEntity {
  const p: ProjectileEntity = {
    id: sim.nextProjId++,
    kind,
    fromPlayer,
    px,
    py,
    vx,
    vy,
    damage,
    lifeTicks: 150,
  };
  sim.projectiles.push(p);
  return p;
}

function getPlayerDefenseLocal(sim: DeepDigSim): number {
  let def = 0;
  for (const a of sim.player.armor) {
    if (a) def += ITEMS[a.itemId]?.armorDefense ?? 0;
  }
  return def;
}

export function damagePlayerCombat(
  sim: DeepDigSim,
  rawDamage: number,
  knockVx = 0
): number {
  const { player } = sim;
  if (player.dead || sim.options.mode === 'creative' || player.hurtCooldown > 0) return 0;
  const diffMult = DIFFICULTY_SCALING[sim.options.difficulty].damageMult;
  if (diffMult <= 0) return 0;

  const def = getPlayerDefenseLocal(sim);
  // Each defense point absorbs ~5% damage, minimum 1 hit point
  const scaled = Math.max(1, Math.round(rawDamage * diffMult * Math.max(0.25, 1 - def * 0.04)));

  player.hurtCooldown = 22;
  if (knockVx !== 0) {
    player.vx = knockVx;
    player.vy = Math.min(player.vy, -1.8);
  }
  addFloatingText(sim, player.px + 3, player.py - 4, `-${scaled}`, Col.LIGHT_RED);
  // Note: simulation's applyDamage will handle death & drops via callback or direct check
  sim.pendingPlayerDamage += scaled;
  return scaled;
}

export function damageMob(
  sim: DeepDigSim,
  mob: MobEntity,
  amount: number,
  knockVx = 0,
  knockVy = -1.6
): boolean {
  const def = MOB_DEFS[mob.kind];
  const dmg = Math.max(1, Math.round(amount));
  mob.hp = Math.max(0, mob.hp - dmg);
  mob.hurtTicks = 10;
  if (!def.boss) {
    mob.vx = knockVx;
    mob.vy = knockVy;
  } else {
    mob.vx += knockVx * 0.25;
  }
  addFloatingText(
    sim,
    mob.px + def.w * 0.5,
    mob.py - 4,
    `-${dmg}`,
    def.hostile ? Col.YELLOW : Col.WHITE
  );
  sim.soundQueue.push({ type: 'hurt', pitch: def.boss ? 140 : 280 });

  if (mob.hp <= 0) {
    onMobKilled(sim, mob);
    return true;
  }
  return false;
}

function onMobKilled(sim: DeepDigSim, mob: MobEntity): void {
  const def = MOB_DEFS[mob.kind];
  const tx = Math.max(1, Math.min(sim.world.width - 2, Math.floor((mob.px + def.w * 0.5) / TILE_SIZE)));
  const ty = Math.max(1, Math.min(sim.world.height - 2, Math.floor((mob.py + def.h * 0.5) / TILE_SIZE)));

  if (mob.kind === 'slime') {
    for (const dx of [-6, 6]) {
      spawnMob(sim, 'mini_slime', mob.px + dx, mob.py - 2);
    }
  }

  // Boss loot & stats
  if (mob.kind === 'stone_colossus' || mob.kind === 'night_wyrm') {
    const tableId = mob.kind === 'stone_colossus' ? 'boss_colossus' : 'boss_wyrm';
    const rand = () => ((Math.sin((sim.tickCount + mob.id * 17) * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const drops = rollLootTable(tableId, rand, 4);
    for (const d of drops) {
      if (d) sim.pendingMobDrops.push({ itemId: d.itemId, count: d.count, tx, ty, durability: d.durability });
    }
    sim.pendingStats.push(mob.kind === 'stone_colossus' ? 'colossus_killed' : 'wyrm_killed');
    sim.pendingStats.push('hostiles_killed');
    sim.soundQueue.push({ type: 'craft', pitch: 660 });
    return;
  }

  for (const d of def.drops) {
    const r = (((mob.id * 37 + sim.tickCount * 13) % 100) / 100);
    if (r <= d.chance) {
      const cnt = d.min + ((mob.id + sim.tickCount) % (d.max - d.min + 1));
      if (cnt > 0) {
        sim.pendingMobDrops.push({ itemId: d.itemId, count: cnt, tx, ty });
      }
    }
  }

  if (def.hostile) {
    sim.pendingStats.push('hostiles_killed');
    if (mob.kind === 'zombie') sim.pendingStats.push('zombies_killed');
    if (mob.kind === 'boomer') sim.pendingStats.push('boomers_killed');
  }
}

export function performPlayerAttack(sim: DeepDigSim): boolean {
  const { player, world } = sim;
  if (player.dead || player.attackCooldown > 0) return false;

  const held = player.slots[player.selectedHotbar] ?? null;
  const itemDef = held ? ITEMS[held.itemId] : undefined;

  // Bow shoots arrow projectile toward aim tile
  if (itemDef?.toolKind === ToolKind.BOW) {
    const hasArrow =
      sim.options.mode === 'creative' ||
      player.slots.some((s) => s && s.itemId === 'arrow' && s.count > 0);
    if (!hasArrow) return false;
    if (sim.options.mode !== 'creative') {
      for (let i = 0; i < player.slots.length; i++) {
        const s = player.slots[i];
        if (s && s.itemId === 'arrow') {
          s.count--;
          if (s.count <= 0) player.slots[i] = null;
          break;
        }
      }
    }
    const sx = player.px + 3;
    const sy = player.py + 5;
    const txPx = sim.aimTx * TILE_SIZE + 4;
    const tyPx = sim.aimTy * TILE_SIZE + 4;
    const dx = txPx - sx;
    const dy = tyPx - sy;
    const len = Math.max(1, Math.hypot(dx, dy));
    spawnProjectile(sim, 'arrow', true, sx, sy, (dx / len) * 4.4, (dy / len) * 4.4 - 0.35, 6);
    player.attackCooldown = 14;
    player.swingTicks = 8;
    sim.soundQueue.push({ type: 'door', pitch: 520 });
    return true;
  }

  // Melee attack arc
  const weaponDmg = itemDef?.weaponDamage ?? 2;
  const pCx = player.px + 3;
  const pCy = player.py + 7;
  const aimWorldX = sim.aimTx * TILE_SIZE + 4;
  if (Math.abs(aimWorldX - pCx) > 2) {
    player.facing = aimWorldX >= pCx ? 1 : -1;
  }
  const reachX = pCx + player.facing * 12;
  const reachRadius = 20;

  let hitAny = false;
  for (let i = sim.mobs.length - 1; i >= 0; i--) {
    const m = sim.mobs[i]!;
    if (m.kind.startsWith('npc_')) continue;
    const mDef = MOB_DEFS[m.kind];
    const mCx = m.px + mDef.w * 0.5;
    const mCy = m.py + mDef.h * 0.5;
    if (Math.hypot(mCx - reachX, mCy - pCy) <= reachRadius + mDef.w * 0.4) {
      const knockX = player.facing * 2.4;
      const killed = damageMob(sim, m, weaponDmg, knockX, -1.7);
      if (killed) {
        sim.mobs.splice(i, 1);
      }
      hitAny = true;
    }
  }

  if (hitAny || itemDef?.toolKind === ToolKind.SWORD) {
    player.attackCooldown = 11;
    player.swingTicks = 7;
    if (hitAny && held && itemDef?.maxDurability && held.durability !== undefined && sim.options.mode !== 'creative') {
      held.durability--;
      if (held.durability <= 0) {
        player.slots[player.selectedHotbar] = null;
        sim.soundQueue.push({ type: 'tool_break' });
      }
    }
    if (!hitAny) {
      sim.soundQueue.push({ type: 'mine_tick', pitch: 380 });
    }
  }

  // Also check if aiming right at a mob to tame wolf with raw_meat
  void world;
  return hitAny;
}

export function tryInteractMobAtAim(sim: DeepDigSim): boolean {
  const { player } = sim;
  const ax = sim.aimTx * TILE_SIZE + 4;
  const ay = sim.aimTy * TILE_SIZE + 4;
  const held = player.slots[player.selectedHotbar] ?? null;

  for (const m of sim.mobs) {
    const def = MOB_DEFS[m.kind];
    const cx = m.px + def.w * 0.5;
    const cy = m.py + def.h * 0.5;
    if (Math.hypot(cx - ax, cy - ay) > 18) continue;

    if (m.kind === 'wolf' && !m.tamed && held?.itemId === 'raw_meat') {
      m.tamed = true;
      m.hp = m.maxHp;
      if (sim.options.mode !== 'creative') {
        held.count--;
        if (held.count <= 0) player.slots[player.selectedHotbar] = null;
      }
      addFloatingText(sim, cx, m.py - 4, 'TAMED!', Col.YELLOW);
      sim.pendingStats.push('wolves_tamed');
      sim.soundQueue.push({ type: 'craft', pitch: 620 });
      return true;
    }
    if (m.kind === 'npc_merchant' || m.kind === 'npc_nurse' || m.kind === 'npc_blacksmith') {
      sim.activeNpcId = m.id;
      return true;
    }
  }
  return false;
}

export function trySummonBoss(sim: DeepDigSim, itemId: string): { ok: boolean; reason?: string } {
  const { world, player } = sim;
  const dn = getDayNightState(sim.worldTimeSec);

  if (itemId === 'colossus_core') {
    if (sim.mobs.some((m) => m.kind === 'stone_colossus')) {
      return { ok: false, reason: 'COLOSSUS ALREADY ACTIVE!' };
    }
    const ptx = Math.floor((player.px + 3) / TILE_SIZE);
    const pty = Math.floor((player.py + 7) / TILE_SIZE);
    let nearAltar = false;
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -5; dx <= 5; dx++) {
        const nx = ptx + dx;
        const ny = pty + dy;
        if (nx >= 0 && nx < world.width && ny >= 0 && ny < world.height) {
          if (world.blocks[ny * world.width + nx] === BlockId.ALTAR) nearAltar = true;
        }
      }
    }
    const deepEnough = pty > (world.surfaceY[ptx] ?? 40) + 10;
    if (!nearAltar && !deepEnough) {
      return { ok: false, reason: 'USE AT ALTAR OR UNDERGROUND!' };
    }
    spawnMob(sim, 'stone_colossus', player.px + player.facing * 44, player.py - 28);
    addFloatingText(sim, player.px, player.py - 12, 'COLOSSUS AWAKENS!', Col.LIGHT_RED);
    sim.soundQueue.push({ type: 'death', pitch: 110 });
    return { ok: true };
  }

  if (itemId === 'wyrm_idol') {
    if (sim.mobs.some((m) => m.kind === 'night_wyrm')) {
      return { ok: false, reason: 'NIGHT WYRM ALREADY ACTIVE!' };
    }
    if (!dn.isNight && dn.periodLabel !== 'DUSK') {
      return { ok: false, reason: 'NIGHT WYRM ONLY AT NIGHT!' };
    }
    spawnMob(sim, 'night_wyrm', player.px + 48, Math.max(16, player.py - 48));
    addFloatingText(sim, player.px, player.py - 12, 'NIGHT WYRM RISES!', Col.LIGHT_MAGENTA);
    sim.soundQueue.push({ type: 'death', pitch: 180 });
    return { ok: true };
  }

  return { ok: false };
}

function detonateBoomer(sim: DeepDigSim, mob: MobEntity): void {
  const { world } = sim;
  const cx = Math.floor((mob.px + 3) / TILE_SIZE);
  const cy = Math.floor((mob.py + 7) / TILE_SIZE);
  const rad = 2;
  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      if (dx * dx + dy * dy > rad * rad + 0.5) continue;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx <= 1 || nx >= world.width - 2 || ny <= 1 || ny >= world.height - 2) continue;
      const idx = ny * world.width + nx;
      const b = world.blocks[idx] as BlockId;
      if (b === BlockId.BEDROCK || b === BlockId.OBSIDIAN || b === BlockId.ALTAR) continue;
      if (b !== BlockId.AIR) {
        world.blocks[idx] = BlockId.AIR;
        world.paint[idx] = 0;
        sim.lighting.updateAroundBlock(world, nx, ny, getDayNightState(sim.worldTimeSec).sunLight, 6);
      }
    }
  }
  const dist = Math.hypot(sim.player.px + 3 - (mob.px + 3), sim.player.py + 7 - (mob.py + 7));
  if (dist < 32) {
    const dir = sim.player.px >= mob.px ? 1 : -1;
    damagePlayerCombat(sim, 10, dir * 3.0);
  }
  addFloatingText(sim, mob.px, mob.py - 6, 'BOOM!', Col.LIGHT_RED);
  sim.soundQueue.push({ type: 'sizzle', pitch: 95 });
}

function trySpawningPass(sim: DeepDigSim, camPx: number, camPy: number): void {
  const { world, player } = sim;
  if (sim.tickCount % 45 !== 0) return;

  const dn = getDayNightState(sim.worldTimeSec);
  const scale = DIFFICULTY_SCALING[sim.options.difficulty];
  const passiveCap = 12;
  const hostileCap = Math.round(14 * scale.hostileCapMult);

  let passiveCount = 0;
  let hostileCount = 0;
  for (const m of sim.mobs) {
    const def = MOB_DEFS[m.kind];
    if (def.boss || m.kind.startsWith('npc_')) continue;
    if (def.hostile) hostileCount++;
    else passiveCount++;
  }

  // Pick candidate spawn column near (but outside) camera view
  const side = (sim.tickCount / 45) % 2 === 0 ? -1 : 1;
  const tx = Math.max(
    4,
    Math.min(
      world.width - 5,
      Math.floor(camPx / TILE_SIZE) + (side > 0 ? 44 + (sim.tickCount % 12) : -6 - (sim.tickCount % 12))
    )
  );
  const sy = world.surfaceY[tx] ?? Math.floor(world.height * 0.28);

  // Passive surface spawning during daytime
  if (!dn.isNight && passiveCount < passiveCap) {
    const topB = world.blocks[sy * world.width + tx] as BlockId;
    const aboveB = sy > 2 ? (world.blocks[(sy - 1) * world.width + tx] as BlockId) : BlockId.AIR;
    if (topB === BlockId.GRASS && aboveB === BlockId.AIR) {
      const roll = (sim.tickCount * 19 + tx * 7) % 100;
      const kind: MobKind = roll < 38 ? 'chicken' : roll < 68 ? 'pig' : roll < 90 ? 'cow' : 'wolf';
      spawnMob(sim, kind, tx * TILE_SIZE, (sy - 2) * TILE_SIZE);
    } else if (topB === BlockId.WATER) {
      spawnMob(sim, 'fish', tx * TILE_SIZE, (sy + 1) * TILE_SIZE);
    }
  }

  // Hostile & cave spawning in darkness outside view
  if (hostileCount < hostileCap && scale.mobSpawnMult > 0) {
    const tryDeep = (sim.tickCount % 90 === 0) || player.py / TILE_SIZE > sy + 10;
    let spawnY = Math.max(4, sy - 2);
    if (tryDeep) {
      const yMin = sy + 8;
      const yMax = world.height - 6;
      const randFrac = (((tx * 37 + sim.tickCount * 53) % 97) / 97);
      const searchStart = Math.floor(yMin + randFrac * Math.max(1, yMax - yMin));
      for (let dy = 0; dy < 16; dy++) {
        const cy = Math.min(yMax, searchStart + dy);
        const cur = world.blocks[cy * world.width + tx] as BlockId;
        const below = world.blocks[(cy + 1) * world.width + tx] as BlockId;
        if (cur === BlockId.AIR && BLOCKS[below].solid && (world.light[cy * world.width + tx] ?? 0) <= 1) {
          spawnY = cy - 2;
          break;
        }
      }
    }

    const idx = Math.max(0, Math.min(world.width * world.height - 1, spawnY * world.width + tx));
    const lightHere = world.light[idx] ?? 0;
    const insideView =
      tx * TILE_SIZE >= camPx - 16 &&
      tx * TILE_SIZE <= camPx + 336 &&
      spawnY * TILE_SIZE >= camPy - 16 &&
      spawnY * TILE_SIZE <= camPy + 192;

    if (!insideView && lightHere <= 1 && !BLOCKS[world.blocks[idx] as BlockId].solid) {
      const depthBelow = spawnY - sy;
      let kind: MobKind = 'zombie';
      const roll = (sim.tickCount * 13 + tx * 29) % 100;
      if (depthBelow < 6) {
        kind = roll < 52 ? 'zombie' : roll < 82 ? 'skeleton' : 'slime';
      } else if (depthBelow < world.height * 0.42) {
        if (roll < 15 && passiveCount < passiveCap) {
          spawnMob(sim, 'bat', tx * TILE_SIZE, spawnY * TILE_SIZE);
          return;
        }
        kind = roll < 34 ? 'zombie' : roll < 58 ? 'skeleton' : roll < 78 ? 'spider' : roll < 92 ? 'slime' : 'boomer';
      } else {
        kind = roll < 32 ? 'deep_crawler' : roll < 56 ? 'abyss_wraith' : roll < 76 ? 'boomer' : 'spider';
      }
      spawnMob(sim, kind, tx * TILE_SIZE, spawnY * TILE_SIZE);
    }
  }
}

export function checkNpcHousingSpawns(sim: DeepDigSim): void {
  if (sim.tickCount % 300 !== 60) return;
  const { player, world } = sim;
  const ptx = Math.floor((player.px + 3) / TILE_SIZE);
  const pty = Math.floor((player.py + 7) / TILE_SIZE);
  const room = checkValidRoomHousing(world, ptx, pty);
  if (!room.validShelter) return;

  sim.pendingStats.push('rooms_built');
  if (!room.validNpcHouse) return;

  const npcs: MobKind[] = ['npc_merchant', 'npc_nurse', 'npc_blacksmith'];
  for (const nk of npcs) {
    if (!sim.mobs.some((m) => m.kind === nk)) {
      const m = spawnMob(sim, nk, room.centerX * TILE_SIZE, (room.centerY - 1) * TILE_SIZE);
      m.homeTx = room.centerX;
      m.homeTy = room.centerY;
      addFloatingText(sim, m.px, m.py - 6, `${MOB_DEFS[nk].name} MOVED IN!`, Col.LIGHT_CYAN);
      break;
    }
  }
}

export function stepMobsAndCombat(sim: DeepDigSim, camPx: number, camPy: number): void {
  const { world, player } = sim;
  if (player.attackCooldown > 0) player.attackCooldown--;

  const dn = getDayNightState(sim.worldTimeSec);
  trySpawningPass(sim, camPx, camPy);
  checkNpcHousingSpawns(sim);

  const pCx = player.px + 3;
  const pCy = player.py + 7;

  // Step mobs
  for (let i = sim.mobs.length - 1; i >= 0; i--) {
    const m = sim.mobs[i]!;
    const def = MOB_DEFS[m.kind];
    if (m.hurtTicks > 0) m.hurtTicks--;
    m.stateTimer--;

    // Despawn non-boss non-tamed non-NPC mobs far away (> 56 tiles)
    const distToPlayer = Math.hypot(m.px + def.w * 0.5 - pCx, m.py + def.h * 0.5 - pCy);
    if (!def.boss && !m.tamed && !m.kind.startsWith('npc_') && distToPlayer > 56 * TILE_SIZE) {
      sim.mobs.splice(i, 1);
      continue;
    }

    // Sunlight burns zombies & skeletons on open surface during bright day
    if (def.burnsInSun && dn.sunLight === 3 && !dn.isNight) {
      const mtx = Math.max(0, Math.min(world.width - 1, Math.floor((m.px + def.w * 0.5) / TILE_SIZE)));
      const mty = Math.floor(m.py / TILE_SIZE);
      if (mty <= (world.skyClearY[mtx] ?? world.height)) {
        if (sim.tickCount % 30 === 0) {
          const dead = damageMob(sim, m, 3, 0, -0.5);
          if (dead) {
            sim.mobs.splice(i, 1);
            continue;
          }
        }
      }
    }

    const mCx = m.px + def.w * 0.5;
    const mCy = m.py + def.h * 0.5;
    const dxToP = pCx - mCx;
    const dyToP = pCy - mCy;
    const dirToP: -1 | 1 = dxToP >= 0 ? 1 : -1;

    // AI dispatch
    if (def.behavior === 'passive' || def.behavior === 'npc') {
      if (m.stateTimer <= 0) {
        m.stateTimer = 45 + ((m.id * 19 + sim.tickCount) % 60);
        const r = (m.id + sim.tickCount) % 5;
        m.vx = r === 0 ? -def.speed : r === 1 ? def.speed : 0;
        if (m.vx !== 0) m.facing = m.vx > 0 ? 1 : -1;
      }
      if (m.hurtTicks > 0) m.vx = m.facing * def.speed * 1.6;
    } else if (def.behavior === 'swim') {
      if (m.stateTimer <= 0) {
        m.stateTimer = 40;
        m.facing = (m.id + sim.tickCount) % 2 === 0 ? 1 : -1;
        m.vx = m.facing * def.speed;
      }
      m.vy = Math.sin((sim.tickCount + m.id) * 0.1) * 0.2;
    } else if (def.behavior === 'bat') {
      if (m.stateTimer <= 0) {
        m.stateTimer = 25;
        m.vx = (distToPlayer < 48 ? -dirToP : ((m.id + sim.tickCount) % 3) - 1) * def.speed;
        m.vy = Math.sin((sim.tickCount + m.id) * 0.15) * 0.65;
        if (m.vx !== 0) m.facing = m.vx > 0 ? 1 : -1;
      }
    } else if (def.behavior === 'wolf') {
      if (m.tamed) {
        // Seek nearest hostile, else follow player
        let target: MobEntity | null = null;
        let bestD = 96;
        for (const other of sim.mobs) {
          if (!MOB_DEFS[other.kind].hostile) continue;
          const d = Math.hypot(other.px - m.px, other.py - m.py);
          if (d < bestD) {
            bestD = d;
            target = other;
          }
        }
        if (target) {
          const td: -1 | 1 = target.px >= m.px ? 1 : -1;
          m.facing = td;
          m.vx = td * def.speed;
          if (bestD < 14 && sim.tickCount % 20 === 0) {
            const killed = damageMob(sim, target, def.damage, td * 1.8, -1.2);
            if (killed) {
              const idx = sim.mobs.indexOf(target);
              if (idx >= 0) sim.mobs.splice(idx, 1);
            }
          }
        } else if (distToPlayer > 28) {
          m.facing = dirToP;
          m.vx = dirToP * def.speed;
        } else {
          m.vx *= 0.6;
        }
      } else if (m.stateTimer <= 0) {
        m.stateTimer = 50;
        m.vx = ((m.id + sim.tickCount) % 3 - 1) * def.speed * 0.6;
      }
    } else if (def.behavior === 'walker_hostile') {
      if (!player.dead && distToPlayer < 220) {
        m.facing = dirToP;
        m.vx = dirToP * def.speed;
      } else {
        m.vx *= 0.7;
      }
    } else if (def.behavior === 'archer') {
      if (!player.dead && distToPlayer < 220) {
        m.facing = dirToP;
        m.vx = distToPlayer < 52 ? -dirToP * def.speed * 0.7 : distToPlayer > 110 ? dirToP * def.speed : 0;
        if (m.stateTimer <= 0) {
          m.stateTimer = 75;
          const len = Math.max(1, Math.hypot(dxToP, dyToP));
          spawnProjectile(
            sim,
            'enemy_arrow',
            false,
            mCx,
            m.py + 5,
            (dxToP / len) * 2.8,
            (dyToP / len) * 2.8 - 0.5,
            def.damage
          );
          sim.soundQueue.push({ type: 'door', pitch: 440 });
        }
      }
    } else if (def.behavior === 'slime') {
      if (m.grounded && m.stateTimer <= 0) {
        m.stateTimer = 35;
        m.facing = dirToP;
        m.vx = dirToP * def.speed * 1.45;
        m.vy = -3.1;
        m.grounded = false;
      } else if (m.grounded) {
        m.vx *= 0.6;
      }
    } else if (def.behavior === 'spider') {
      m.facing = dirToP;
      m.vx = dirToP * def.speed;
      if (isMobSolidAt(sim, m.px + m.facing * 2, m.py, def.w, def.h)) {
        m.vy = -1.6; // Climbs vertical walls!
      }
    } else if (def.behavior === 'boomer') {
      m.facing = dirToP;
      if (!player.dead && distToPlayer < 22) {
        m.vx = 0;
        m.fuseTicks++;
        if (m.fuseTicks === 1 || m.fuseTicks % 10 === 0) {
          sim.soundQueue.push({ type: 'crackle', pitch: 650 + m.fuseTicks * 10 });
        }
        if (m.fuseTicks >= 42) {
          detonateBoomer(sim, m);
          sim.mobs.splice(i, 1);
          continue;
        }
      } else {
        m.fuseTicks = Math.max(0, m.fuseTicks - 2);
        m.vx = !player.dead && distToPlayer < 200 ? dirToP * def.speed : 0;
      }
    } else if (def.behavior === 'wraith') {
      const len = Math.max(1, distToPlayer);
      m.facing = dirToP;
      m.vx = (dxToP / len) * def.speed;
      m.vy = (dyToP / len) * def.speed * 0.8;
      m.px += m.vx;
      m.py += m.vy;
    } else if (def.behavior === 'boss_colossus') {
      const hpFrac = m.hp / m.maxHp;
      m.phase = hpFrac < 0.25 ? 2 : hpFrac < 0.6 ? 1 : 0;
      m.facing = dirToP;
      const spd = def.speed * (m.phase === 2 ? 1.55 : m.phase === 1 ? 1.25 : 1);
      m.vx = dirToP * spd;
      if (m.stateTimer <= 0) {
        m.stateTimer = m.phase === 2 ? 38 : 62;
        if (m.grounded && (m.phase >= 1 || distToPlayer < 64)) {
          m.vy = -3.8; // Ground slam leap!
          m.grounded = false;
        }
        const len = Math.max(1, Math.hypot(dxToP, dyToP));
        spawnProjectile(
          sim,
          'rock',
          false,
          mCx,
          m.py + 8,
          (dxToP / len) * 2.9,
          (dyToP / len) * 2.9 - 0.9,
          6 + m.phase * 2
        );
        sim.soundQueue.push({ type: 'break', pitch: 150 });
      }
    } else if (def.behavior === 'boss_wyrm') {
      const hpFrac = m.hp / m.maxHp;
      m.phase = hpFrac < 0.25 ? 2 : hpFrac < 0.6 ? 1 : 0;
      m.facing = dirToP;
      const targetY = m.phase === 2 ? pCy : pCy - 44 + Math.sin(sim.tickCount * 0.08) * 14;
      const txW = pCx + Math.sin(sim.tickCount * 0.04) * 56;
      const wdx = txW - mCx;
      const wdy = targetY - mCy;
      const wLen = Math.max(1, Math.hypot(wdx, wdy));
      const spd = def.speed * (m.phase === 2 ? 1.45 : 1.0);
      m.px += (wdx / wLen) * spd;
      m.py += (wdy / wLen) * spd;
      if (m.stateTimer <= 0) {
        m.stateTimer = m.phase === 2 ? 32 : 54;
        const len = Math.max(1, Math.hypot(dxToP, dyToP));
        spawnProjectile(
          sim,
          'fireball',
          false,
          mCx,
          mCy,
          (dxToP / len) * 3.1,
          (dyToP / len) * 3.1,
          7 + m.phase * 2
        );
        sim.soundQueue.push({ type: 'sizzle', pitch: 260 });
      }
    }

    // Physics for grounded / non-flying mobs
    if (def.behavior !== 'wraith' && def.behavior !== 'boss_wyrm') {
      if (def.behavior !== 'bat' && def.behavior !== 'swim') {
        m.vy = Math.min(4.8, m.vy + 0.26);
      }

      // X move + 1-tile step/hop
      const nextX = m.px + m.vx;
      if (!isMobSolidAt(sim, nextX, m.py, def.w, def.h)) {
        m.px = nextX;
      } else if (m.grounded && !isMobSolidAt(sim, nextX, m.py - TILE_SIZE, def.w, def.h)) {
        m.px = nextX;
        m.py -= TILE_SIZE;
      } else if (m.grounded && def.hostile) {
        m.vy = -3.4;
        m.grounded = false;
      } else {
        m.vx = -m.vx;
      }

      // Y move
      const nextY = m.py + m.vy;
      if (!isMobSolidAt(sim, m.px, nextY, def.w, def.h)) {
        m.py = nextY;
        m.grounded = false;
      } else {
        if (m.vy > 0) {
          m.py = Math.floor((nextY + def.h) / TILE_SIZE) * TILE_SIZE - def.h;
          m.grounded = true;
        }
        m.vy = 0;
      }
    }

    m.animAccum += Math.abs(m.vx) + (def.behavior === 'bat' || def.behavior === 'boss_wyrm' ? 0.5 : 0);

    // Hostile contact damage to player
    if (def.hostile && !player.dead && def.damage > 0) {
      if (
        player.px < m.px + def.w &&
        player.px + 6 > m.px &&
        player.py < m.py + def.h &&
        player.py + 14 > m.py
      ) {
        damagePlayerCombat(sim, def.damage, dirToP * 2.2);
      }
    }
  }

  // Step projectiles
  for (let i = sim.projectiles.length - 1; i >= 0; i--) {
    const p = sim.projectiles[i]!;
    p.lifeTicks--;
    if (p.lifeTicks <= 0) {
      sim.projectiles.splice(i, 1);
      continue;
    }

    if (p.kind === 'arrow' || p.kind === 'enemy_arrow' || p.kind === 'rock') {
      p.vy = Math.min(4.5, p.vy + 0.14);
    }
    p.px += p.vx;
    p.py += p.vy;

    const tx = Math.floor(p.px / TILE_SIZE);
    const ty = Math.floor(p.py / TILE_SIZE);
    if (tx < 0 || tx >= world.width || ty < 0 || ty >= world.height) {
      sim.projectiles.splice(i, 1);
      continue;
    }
    const b = world.blocks[ty * world.width + tx] as BlockId;
    if (BLOCKS[b].collisionClass === 'SOLID') {
      sim.projectiles.splice(i, 1);
      continue;
    }

    if (p.fromPlayer) {
      let hit = false;
      for (let mi = sim.mobs.length - 1; mi >= 0; mi--) {
        const m = sim.mobs[mi]!;
        if (m.kind.startsWith('npc_')) continue;
        const mDef = MOB_DEFS[m.kind];
        if (p.px >= m.px && p.px <= m.px + mDef.w && p.py >= m.py && p.py <= m.py + mDef.h) {
          const killed = damageMob(sim, m, p.damage, Math.sign(p.vx) * 1.8, -1.2);
          if (killed) sim.mobs.splice(mi, 1);
          hit = true;
          break;
        }
      }
      if (hit) {
        sim.projectiles.splice(i, 1);
        continue;
      }
    } else if (!player.dead) {
      if (p.px >= player.px && p.px <= player.px + 6 && p.py >= player.py && p.py <= player.py + 14) {
        damagePlayerCombat(sim, p.damage, Math.sign(p.vx) * 2.0);
        sim.projectiles.splice(i, 1);
        continue;
      }
    }
  }

  // Step floating damage numbers
  for (let i = sim.floatingTexts.length - 1; i >= 0; i--) {
    const ft = sim.floatingTexts[i]!;
    ft.py += ft.vy;
    ft.vy *= 0.92;
    ft.lifeTicks--;
    if (ft.lifeTicks <= 0) sim.floatingTexts.splice(i, 1);
  }
  void LOGIC_DT;
}
