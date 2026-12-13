/**
 * ============================================================================
 * CRYPT OF ECHOES III — OVERWORLD ENTITIES, BIOME FAUNA, NPCS & AI
 * Spawns deterministic entities per chunk (never on water/walls unless aquatic),
 * simulates only active chunks around the player, and runs 0.3s telegraphs,
 * pack flanking, low-HP fleeing, and town day/night schedules.
 * ============================================================================
 */

import { BIOME_TABLE, WORLD_GEN_PARAMS, type BiomeId } from './config';
import { FLAG_WALKABLE } from './chunkGen';
import { hash2D, mulberry32 } from './prng';
import type {
  ChunkData,
  MacroWorldData,
  NpcRole,
  SettlementInfo,
  WorldEntity,
} from './types';
import { BIOME_ORDER } from './worldMacro';

interface MobTemplate {
  name: string;
  kind: 'monster' | 'animal';
  glyph: string;
  fg: number;
  hp: number;
  atk: number;
  def: number;
  speed: number;
  hostile: boolean;
  fleeLowHp: boolean;
  packFlanker: boolean;
  ranged: boolean;
  status?: 'poison' | 'freeze' | 'burn' | 'bleed';
  meat?: boolean;
  hide?: boolean;
}

const STARTER_MOBS: readonly MobTemplate[] = [
  { name: 'FIELD RAT', kind: 'monster', glyph: 'r', fg: 6, hp: 7, atk: 2, def: 0, speed: 3.4, hostile: true, fleeLowHp: true, packFlanker: false, ranged: false, meat: true },
  { name: 'GREEN SLIME', kind: 'monster', glyph: 's', fg: 10, hp: 9, atk: 2, def: 0, speed: 2.0, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false },
  { name: 'WILD RABBIT', kind: 'animal', glyph: 'r', fg: 15, hp: 5, atk: 1, def: 0, speed: 4.2, hostile: false, fleeLowHp: true, packFlanker: false, ranged: false, meat: true, hide: true },
];

const BIOME_ROSTER: Partial<Record<BiomeId, readonly MobTemplate[]>> = {
  plains: [
    ...STARTER_MOBS,
    { name: 'MEADOW DEER', kind: 'animal', glyph: 'd', fg: 6, hp: 12, atk: 2, def: 1, speed: 4.0, hostile: false, fleeLowHp: true, packFlanker: false, ranged: false, meat: true, hide: true },
    { name: 'GREY WOLF', kind: 'animal', glyph: 'w', fg: 7, hp: 16, atk: 5, def: 1, speed: 3.8, hostile: true, fleeLowHp: false, packFlanker: true, ranged: false, meat: true, hide: true },
    { name: 'GOBLIN SCOUT', kind: 'monster', glyph: 'g', fg: 10, hp: 14, atk: 4, def: 1, speed: 3.2, hostile: true, fleeLowHp: true, packFlanker: false, ranged: true },
  ],
  forest: [
    { name: 'WILD BOAR', kind: 'animal', glyph: 'b', fg: 6, hp: 18, atk: 5, def: 2, speed: 3.3, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, meat: true, hide: true },
    { name: 'TIMBER WOLF', kind: 'animal', glyph: 'w', fg: 8, hp: 18, atk: 6, def: 1, speed: 3.9, hostile: true, fleeLowHp: false, packFlanker: true, ranged: false, meat: true, hide: true },
    { name: 'FOREST BANDIT', kind: 'monster', glyph: 'B', fg: 12, hp: 20, atk: 6, def: 2, speed: 3.1, hostile: true, fleeLowHp: true, packFlanker: false, ranged: true },
  ],
  dense_forest: [
    { name: 'BLACK BEAR', kind: 'animal', glyph: 'B', fg: 6, hp: 32, atk: 8, def: 3, speed: 3.1, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, meat: true, hide: true },
    { name: 'GIANT SPIDER', kind: 'monster', glyph: 's', fg: 13, hp: 22, atk: 7, def: 2, speed: 3.5, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'poison' },
  ],
  desert: [
    { name: 'DUNE SCORPION', kind: 'monster', glyph: 's', fg: 14, hp: 20, atk: 7, def: 3, speed: 3.4, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'poison' },
    { name: 'SAND VIPER', kind: 'animal', glyph: 'v', fg: 12, hp: 14, atk: 6, def: 1, speed: 3.7, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'poison' },
    { name: 'DESERT JACKAL', kind: 'animal', glyph: 'j', fg: 6, hp: 16, atk: 5, def: 1, speed: 4.0, hostile: true, fleeLowHp: true, packFlanker: true, ranged: false, meat: true },
  ],
  tundra: [
    { name: 'SNOW WOLF', kind: 'animal', glyph: 'w', fg: 15, hp: 24, atk: 7, def: 2, speed: 3.9, hostile: true, fleeLowHp: false, packFlanker: true, ranged: false, meat: true, hide: true },
    { name: 'FROST TROLL', kind: 'monster', glyph: 'T', fg: 11, hp: 38, atk: 10, def: 4, speed: 2.5, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'freeze' },
  ],
  glacier: [
    { name: 'ICE BEAR', kind: 'animal', glyph: 'B', fg: 15, hp: 40, atk: 11, def: 4, speed: 3.0, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, meat: true, hide: true },
    { name: 'RIME WRAITH', kind: 'monster', glyph: 'W', fg: 11, hp: 30, atk: 9, def: 3, speed: 3.3, hostile: true, fleeLowHp: false, packFlanker: false, ranged: true, status: 'freeze' },
  ],
  swamp: [
    { name: 'BOG LURKER', kind: 'monster', glyph: 'L', fg: 2, hp: 25, atk: 7, def: 2, speed: 2.7, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'poison' },
    { name: 'SWAMP SLIME', kind: 'monster', glyph: 's', fg: 10, hp: 18, atk: 5, def: 1, speed: 2.1, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'poison' },
  ],
  magical_forest: [
    { name: 'FEY SPRITE', kind: 'monster', glyph: 'f', fg: 13, hp: 22, atk: 8, def: 2, speed: 3.8, hostile: true, fleeLowHp: true, packFlanker: false, ranged: true },
    { name: 'ARCANE PANTHER', kind: 'animal', glyph: 'p', fg: 11, hp: 30, atk: 9, def: 3, speed: 4.3, hostile: true, fleeLowHp: false, packFlanker: true, ranged: false, hide: true },
  ],
  volcanic: [
    { name: 'MAGMA IMP', kind: 'monster', glyph: 'i', fg: 12, hp: 30, atk: 10, def: 3, speed: 3.4, hostile: true, fleeLowHp: false, packFlanker: false, ranged: true, status: 'burn' },
    { name: 'ASH DRAKE', kind: 'monster', glyph: 'D', fg: 14, hp: 48, atk: 13, def: 5, speed: 3.1, hostile: true, fleeLowHp: false, packFlanker: false, ranged: true, status: 'burn' },
  ],
  cursed: [
    { name: 'PLAGUE GHOUL', kind: 'monster', glyph: 'g', fg: 5, hp: 28, atk: 9, def: 2, speed: 3.2, hostile: true, fleeLowHp: false, packFlanker: false, ranged: false, status: 'bleed' },
    { name: 'SHADOW STALKER', kind: 'monster', glyph: 'S', fg: 13, hp: 34, atk: 11, def: 3, speed: 3.9, hostile: true, fleeLowHp: false, packFlanker: true, ranged: false },
  ],
};

export function spawnChunkEntities(
  macro: MacroWorldData,
  chunk: ChunkData,
  killedIds: Set<string>
): WorldEntity[] {
  const S = WORLD_GEN_PARAMS.chunkSize;
  const x0 = chunk.cx * S;
  const y0 = chunk.cy * S;
  const rng = mulberry32(hash2D(macro.seed ^ 0x50505050, chunk.cx, chunk.cy));
  const entities: WorldEntity[] = [];

  // 1. Settlement NPCs
  const nearSetts = macro.settlements.filter(
    (s) => s.x >= x0 - 4 && s.x < x0 + S + 4 && s.y >= y0 - 4 && s.y < y0 + S + 4
  );
  for (const sett of nearSetts) {
    if (sett.kind === 'bandit_camp') {
      for (let b = 0; b < 4; b++) {
        const id = `npc_${sett.id}_bandit_${b}`;
        if (killedIds.has(id)) continue;
        const bx = sett.x + ((b % 2) * 4 - 2);
        const by = sett.y + (Math.floor(b / 2) * 4 - 2);
        if (bx < x0 || bx >= x0 + S || by < y0 || by >= y0 + S) continue;
        entities.push(makeNpc(id, 'HIGHWAY BANDIT', 'bandit', 'B', 12, bx, by, sett, true, 24));
      }
      continue;
    }

    if (sett.kind === 'ruin_village') continue;

    const roles: Array<{ role: NpcRole; name: string; glyph: string; fg: number; dx: number; dy: number }> = [
      { role: 'questgiver', name: `ELDER ${sett.name.slice(0, 6).toUpperCase()}`, glyph: '@', fg: 14, dx: 0, dy: -2 },
      { role: 'guard', name: 'TOWN GUARD', glyph: 'G', fg: 11, dx: 2, dy: 2 },
      { role: 'villager', name: 'VILLAGER', glyph: 'v', fg: 7, dx: -3, dy: 1 },
    ];
    if (sett.hasInn) roles.push({ role: 'innkeeper', name: 'INNKEEPER', glyph: 'I', fg: 14, dx: -7, dy: -6 });
    if (sett.hasSmith) roles.push({ role: 'blacksmith', name: 'BLACKSMITH', glyph: 'S', fg: 6, dx: 6, dy: -6 });
    else roles.push({ role: 'shopkeeper', name: 'MERCHANT', glyph: 'M', fg: 10, dx: 6, dy: -6 });
    if (sett.hasAlchemist) roles.push({ role: 'alchemist', name: 'ALCHEMIST', glyph: 'A', fg: 13, dx: -7, dy: 6 });
    if (sett.hasPort) roles.push({ role: 'ferryman', name: 'FERRY CAPTAIN', glyph: 'F', fg: 11, dx: 0, dy: sett.radius - 1 });
    if (sett.kind === 'farm') roles.push({ role: 'farmer', name: 'FARMER', glyph: 'f', fg: 14, dx: -6, dy: 6 });
    if (sett.kind === 'castle' || sett.kind === 'capital') {
      roles.push({
        role: 'noble',
        name: `LORD OF ${sett.name.slice(0, 7).toUpperCase()}`,
        glyph: 'N',
        fg: 13,
        dx: 8,
        dy: 6,
      });
    }

    for (let i = 0; i < roles.length; i++) {
      const r = roles[i]!;
      const nx = sett.x + r.dx;
      const ny = sett.y + r.dy;
      if (nx < x0 || nx >= x0 + S || ny < y0 || ny >= y0 + S) continue;
      const id = `npc_${sett.id}_${i}`;
      if (killedIds.has(id)) continue;
      entities.push(
        makeNpc(id, r.name, r.role, r.glyph, r.fg, nx, ny, sett, false, r.role === 'guard' ? 45 : 22)
      );
    }

    // Farm animals near starter & farm settlements
    if (sett.kind === 'village' || sett.kind === 'farm' || sett.id === macro.startSettlementId) {
      const animals = [
        { name: 'SHEEP', glyph: 's', fg: 15, dx: -5, dy: 5 },
        { name: 'CHICKEN', glyph: 'c', fg: 14, dx: 5, dy: 5 },
      ];
      animals.forEach((a, idx) => {
        const ax = sett.x + a.dx;
        const ay = sett.y + a.dy;
        if (ax >= x0 && ax < x0 + S && ay >= y0 && ay < y0 + S) {
          const id = `anim_${sett.id}_${idx}`;
          if (!killedIds.has(id)) {
            entities.push({
              id,
              name: a.name,
              kind: 'animal',
              glyph: a.glyph,
              fg: a.fg,
              x: ax,
              y: ay,
              homeX: ax,
              homeY: ay,
              hp: 6,
              maxHp: 6,
              atk: 1,
              def: 0,
              speed: 2.2,
              aggroRadius: 0,
              leashRadius: 8,
              hostile: false,
              fleeLowHp: true,
              packFlanker: false,
              ranged: false,
              dangerTier: 1,
              expReward: 4,
              goldDrop: 0,
              meatDrop: true,
              hideDrop: a.name === 'SHEEP',
              attackCooldown: 0,
              telegraphTimer: 0,
              hitFlashTimer: 0,
              moveAccum: 0,
              aiTimer: rng(),
              status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
              alive: true,
            });
          }
        }
      });
    }
  }

  // 2. Wild fauna & monsters
  const isNearStart = Math.hypot(x0 + 32 - macro.startX, y0 + 32 - macro.startY) < 96;
  const targetCount = isNearStart ? 5 : 6;
  for (let i = 0; i < targetCount; i++) {
    const lx = 4 + Math.floor(rng() * (S - 8));
    const ly = 4 + Math.floor(rng() * (S - 8));
    const idx = ly * S + lx;
    if (!(chunk.flags[idx]! & FLAG_WALKABLE)) continue;
    const wx = x0 + lx;
    const wy = y0 + ly;

    // Don't spawn hostile monsters inside towns
    const insideSett = macro.settlements.some(
      (s) => Math.hypot(wx - s.x, wy - s.y) <= s.radius + 4
    );
    if (insideSett) continue;

    const bId = BIOME_ORDER[chunk.biome[idx]!] ?? 'plains';
    if (BIOME_TABLE[bId].waterTile) continue;

    const dist = Math.hypot(wx - macro.startX, wy - macro.startY);
    const tier = Math.max(1, Math.min(10, Math.round(1 + dist / 340 + BIOME_TABLE[bId].dangerBase * 0.45)));
    const pool = isNearStart
      ? STARTER_MOBS
      : BIOME_ROSTER[bId] ?? BIOME_ROSTER.plains!;
    const tmpl = pool[Math.floor(rng() * pool.length)]!;
    const id = `mob_${chunk.cx}_${chunk.cy}_${i}`;
    if (killedIds.has(id)) continue;

    const scale = isNearStart ? 1 : 1 + (tier - 1) * 0.25;
    const hp = Math.round(tmpl.hp * scale);
    entities.push({
      id,
      name: tmpl.name,
      kind: tmpl.kind,
      glyph: tmpl.glyph,
      fg: tmpl.fg,
      x: wx,
      y: wy,
      homeX: wx,
      homeY: wy,
      hp,
      maxHp: hp,
      atk: Math.round(tmpl.atk * scale),
      def: Math.round(tmpl.def * scale),
      speed: tmpl.speed,
      aggroRadius: tmpl.hostile ? 8 : 0,
      leashRadius: 16,
      hostile: tmpl.hostile,
      fleeLowHp: tmpl.fleeLowHp,
      packFlanker: tmpl.packFlanker,
      ranged: tmpl.ranged,
      appliesStatus: tmpl.status,
      dangerTier: tier,
      expReward: Math.round((6 + tmpl.hp * 0.6) * scale),
      goldDrop: tmpl.kind === 'monster' ? Math.round((2 + tier * 2) * rng()) : 0,
      meatDrop: tmpl.meat,
      hideDrop: tmpl.hide,
      attackCooldown: 0,
      telegraphTimer: 0,
      hitFlashTimer: 0,
      moveAccum: 0,
      aiTimer: rng() * 2,
      status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
      alive: true,
    });
  }

  return entities;
}

function makeNpc(
  id: string,
  name: string,
  npcRole: NpcRole,
  glyph: string,
  fg: number,
  x: number,
  y: number,
  sett: SettlementInfo,
  hostile: boolean,
  hp: number
): WorldEntity {
  return {
    id,
    name,
    kind: 'npc',
    npcRole,
    glyph,
    fg,
    x,
    y,
    homeX: x,
    homeY: y,
    hp,
    maxHp: hp,
    atk: hostile ? 7 : 9,
    def: hostile ? 2 : 5,
    speed: 2.5,
    aggroRadius: hostile ? 8 : 0,
    leashRadius: 14,
    hostile,
    fleeLowHp: false,
    packFlanker: false,
    ranged: false,
    dangerTier: hostile ? 3 : 2,
    expReward: hostile ? 25 : 10,
    goldDrop: hostile ? 12 : 5,
    attackCooldown: 0,
    telegraphTimer: 0,
    hitFlashTimer: 0,
    moveAccum: 0,
    aiTimer: 0,
    settlementId: sett.id,
    realmId: sett.realmId,
    status: { poisonSec: 0, burnSec: 0, bleedSec: 0, freezeSec: 0 },
    alive: true,
  };
}

export interface AiStepContext {
  playerX: number;
  playerY: number;
  cellAspect: number;
  isNight: boolean;
  playerCrimeHostileRealms: Set<number>;
  isWalkable: (x: number, y: number) => boolean;
  onAttackPlayer: (attacker: WorldEntity) => void;
  onShootPlayer: (attacker: WorldEntity, dx: number, dy: number) => void;
}

export function stepEntitiesAi(
  entities: WorldEntity[],
  dt: number,
  ctx: AiStepContext
): void {
  for (const e of entities) {
    if (!e.alive) continue;

    if (e.hitFlashTimer > 0) e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
    if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);

    // Status ticks
    if (e.status.freezeSec > 0) e.status.freezeSec = Math.max(0, e.status.freezeSec - dt);
    if (e.status.poisonSec > 0) {
      e.status.poisonSec = Math.max(0, e.status.poisonSec - dt);
      e.hp -= dt * 1.4;
    }
    if (e.status.burnSec > 0) {
      e.status.burnSec = Math.max(0, e.status.burnSec - dt);
      e.hp -= dt * 2.2;
    }
    if (e.status.bleedSec > 0) {
      e.status.bleedSec = Math.max(0, e.status.bleedSec - dt);
      e.hp -= dt * 1.6;
    }
    if (e.hp <= 0) {
      e.alive = false;
      continue;
    }

    // Attack telegraph resolution (0.3s flash before hit)
    if (e.telegraphTimer > 0) {
      e.telegraphTimer -= dt;
      if (e.telegraphTimer <= 0) {
        e.telegraphTimer = 0;
        const dist = Math.hypot((ctx.playerX - e.x) * ctx.cellAspect, ctx.playerY - e.y);
        if (dist <= 1.65) {
          ctx.onAttackPlayer(e);
        } else if (e.ranged && dist <= 8) {
          const sx = Math.sign(ctx.playerX - e.x);
          const sy = Math.sign(ctx.playerY - e.y);
          ctx.onShootPlayer(e, sx, sy);
        }
        e.attackCooldown = 1.05;
      }
      continue;
    }

    // Crime hostility for guards
    const isGuardHostile =
      e.kind === 'npc' &&
      e.npcRole === 'guard' &&
      e.realmId !== undefined &&
      ctx.playerCrimeHostileRealms.has(e.realmId);
    const effectiveHostile = e.hostile || isGuardHostile;

    const dx = ctx.playerX - e.x;
    const dy = ctx.playerY - e.y;
    const distToPlayer = Math.hypot(dx * ctx.cellAspect, dy);
    const distFromHome = Math.hypot(e.x - e.homeX, e.y - e.homeY);

    // Boss phase transition at 50% HP
    if (e.kind === 'boss' && e.bossPhase === 1 && e.hp <= e.maxHp * 0.5) {
      e.bossPhase = 2;
      e.speed += 0.6;
      e.atk = Math.round(e.atk * 1.25);
    }

    const speedMult = e.status.freezeSec > 0 ? 0.45 : 1;
    e.moveAccum += e.speed * speedMult * dt;

    // Fleeing animals/mobs
    const shouldFlee = e.fleeLowHp && (e.hp <= e.maxHp * 0.3 || !e.hostile) && distToPlayer < 6;

    if (effectiveHostile && !shouldFlee && distToPlayer <= e.aggroRadius && distFromHome <= e.leashRadius) {
      // Attack if in melee range or ranged line
      if (distToPlayer <= 1.45 && e.attackCooldown <= 0) {
        e.telegraphTimer = 0.3;
        continue;
      }
      if (e.ranged && distToPlayer <= 7 && (e.x === ctx.playerX || e.y === ctx.playerY) && e.attackCooldown <= 0) {
        e.telegraphTimer = 0.3;
        continue;
      }

      if (e.moveAccum >= 1) {
        e.moveAccum -= 1;
        // Pack flankers slightly offset approach vector
        let stepX = Math.sign(dx);
        let stepY = Math.sign(dy);
        if (e.packFlanker && Math.abs(dx) + Math.abs(dy) > 2) {
          if (Math.abs(dx) > Math.abs(dy)) stepY = (e.id.charCodeAt(e.id.length - 1) % 2 === 0 ? 1 : -1);
          else stepX = (e.id.charCodeAt(e.id.length - 1) % 2 === 0 ? 1 : -1);
        }
        tryStepEntity(e, stepX, stepY, ctx.isWalkable, ctx.playerX, ctx.playerY);
      }
    } else if (shouldFlee) {
      if (e.moveAccum >= 1) {
        e.moveAccum -= 1;
        tryStepEntity(e, -Math.sign(dx), -Math.sign(dy), ctx.isWalkable, ctx.playerX, ctx.playerY);
      }
    } else {
      // Idle / town wander / return home
      e.aiTimer -= dt;
      if (e.aiTimer <= 0 && e.moveAccum >= 1) {
        e.moveAccum -= 1;
        e.aiTimer = 1.2 + (hash2D(99, e.x, e.y) % 20) * 0.1;
        if (distFromHome > 4) {
          tryStepEntity(
            e,
            Math.sign(e.homeX - e.x),
            Math.sign(e.homeY - e.y),
            ctx.isWalkable,
            ctx.playerX,
            ctx.playerY
          );
        } else if (e.npcRole !== 'shopkeeper' && e.npcRole !== 'innkeeper' && e.npcRole !== 'blacksmith') {
          const dir = hash2D(Math.floor(e.homeX * 3 + e.aiTimer * 10), e.x, e.y) % 5;
          const ox = dir === 0 ? 1 : dir === 1 ? -1 : 0;
          const oy = dir === 2 ? 1 : dir === 3 ? -1 : 0;
          if (!ctx.isNight || e.kind !== 'npc') {
            tryStepEntity(e, ox, oy, ctx.isWalkable, ctx.playerX, ctx.playerY);
          }
        }
      }
    }
  }
}

function tryStepEntity(
  e: WorldEntity,
  dx: number,
  dy: number,
  isWalkable: (x: number, y: number) => boolean,
  px: number,
  py: number
): void {
  const candidates: Array<[number, number]> = [
    [dx, dy],
    [dx, 0],
    [0, dy],
  ];
  for (const [cx, cy] of candidates) {
    if (cx === 0 && cy === 0) continue;
    const nx = e.x + cx;
    const ny = e.y + cy;
    if (nx === px && ny === py) continue;
    if (isWalkable(nx, ny)) {
      e.x = nx;
      e.y = ny;
      return;
    }
  }
}
