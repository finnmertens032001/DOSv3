/**
 * ============================================================================
 * CRYPT OF ECHOES III — COMBAT, PROJECTILES, SKILLS & LEVELING
 * ============================================================================
 */

import {
  PLAYER_CONFIG,
  SKILL_CONFIG,
  calcExpToNext,
  calcMaxEp,
  calcMaxHp,
} from './config';
import { createItemFromTemplate, generateProceduralItem, generateUniqueBossDrop } from './items';
import { hash2DFloat } from './prng';
import type { ItemDef, PlayerState, Projectile, WorldEntity } from './types';

export interface DerivedCombatStats {
  str: number;
  agi: number;
  vit: number;
  eng: number;
  atk: number;
  def: number;
  maxHp: number;
  maxEp: number;
  weaponRange: number;
  weaponCooldown: number;
  weaponClass: string;
  warmth: number;
  lightRadius: number;
}

export function computeDerivedStats(player: PlayerState, isDungeon: boolean, isNight: boolean): DerivedCombatStats {
  let str = player.str;
  let agi = player.agi;
  let vit = player.vit;
  let eng = player.eng;
  let atk = 2 + Math.floor(str * 0.8);
  let def = Math.floor(agi * 0.3);
  let hpBonus = 0;
  let epBonus = 0;
  let warmth = 0;

  for (const slot of Object.keys(player.equipped) as Array<keyof typeof player.equipped>) {
    const it = player.equipped[slot];
    if (!it) continue;
    if (it.strBonus) str += it.strBonus;
    if (it.agiBonus) agi += it.agiBonus;
    if (it.vitBonus) vit += it.vitBonus;
    if (it.engBonus) eng += it.engBonus;
    if (it.atk) atk += it.atk;
    if (it.def) def += it.def;
    if (it.hpBonus) hpBonus += it.hpBonus;
    if (it.epBonus) epBonus += it.epBonus;
    if (it.warmth) warmth += it.warmth;
  }

  if (player.guardBuffSec > 0) {
    def += 8;
  }

  const wpn = player.equipped.mainHand;
  const weaponRange = wpn?.range ?? 1;
  const baseCd = wpn?.cooldown ?? 0.28;
  const weaponCooldown = Math.max(0.16, baseCd * Math.max(0.55, 1 - (agi - 5) * 0.02));
  const weaponClass = wpn?.weaponClass ?? 'unarmed';

  const maxHp = calcMaxHp(vit, player.level) + hpBonus;
  const maxEp = calcMaxEp(eng) + epBonus;

  let lightRadius = isDungeon
    ? PLAYER_CONFIG.baseFovDungeonDark
    : isNight
      ? PLAYER_CONFIG.baseFovOutsideNight
      : PLAYER_CONFIG.baseFovOutsideDay;
  const lightItem = player.equipped.light;
  if (lightItem && (lightItem.burnSec ?? 0) > 0) {
    const itemR =
      lightItem.templateId === 'lantern'
        ? PLAYER_CONFIG.lanternFovRadius
        : PLAYER_CONFIG.torchFovRadius;
    lightRadius = Math.max(lightRadius, itemR);
  }

  return {
    str,
    agi,
    vit,
    eng,
    atk,
    def,
    maxHp,
    maxEp,
    weaponRange,
    weaponCooldown,
    weaponClass,
    warmth,
    lightRadius,
  };
}

export function grantPlayerExp(
  player: PlayerState,
  amount: number,
  onLevelUp: (newLevel: number) => void
): void {
  if (player.level >= PLAYER_CONFIG.maxLevel) return;
  player.exp += amount;
  while (player.exp >= player.expToNext && player.level < PLAYER_CONFIG.maxLevel) {
    player.exp -= player.expToNext;
    player.level += 1;
    player.statPoints += PLAYER_CONFIG.statPointsPerLevel;
    player.expToNext = calcExpToNext(player.level);
    const derived = computeDerivedStats(player, false, false);
    player.maxHp = derived.maxHp;
    player.maxEp = derived.maxEp;
    player.hp = player.maxHp;
    player.ep = player.maxEp;
    onLevelUp(player.level);
  }
}

export interface HitResult {
  hit: boolean;
  crit: boolean;
  damage: number;
  killed: boolean;
  loot: ItemDef[];
  gold: number;
}

export function resolvePlayerMeleeHit(
  player: PlayerState,
  stats: DerivedCombatStats,
  target: WorldEntity,
  dx: number,
  dy: number,
  isWalkable: (x: number, y: number) => boolean,
  damageMultiplier = 1,
  rollSeed = 1
): HitResult {
  const r1 = hash2DFloat(rollSeed, target.x + player.x, target.y + player.y);
  const r2 = hash2DFloat(rollSeed ^ 0x1234, target.hp, player.level);

  const hitChance = Math.min(0.96, 0.78 + stats.agi * 0.015);
  if (r1 > hitChance) {
    return { hit: false, crit: false, damage: 0, killed: false, loot: [], gold: 0 };
  }

  const critChance = Math.min(0.45, 0.06 + stats.agi * 0.014);
  const crit = r2 < critChance;
  const raw = Math.round(stats.atk * damageMultiplier * (crit ? 1.6 : 1));
  const damage = Math.max(1, raw - target.def);

  target.hp -= damage;
  target.hitFlashTimer = 0.22;
  target.hostile = true;

  // Knockback 1 tile on hit
  const kx = target.x + Math.sign(dx);
  const ky = target.y + Math.sign(dy);
  if (isWalkable(kx, ky) && target.kind !== 'boss') {
    target.x = kx;
    target.y = ky;
  }

  if (target.hp <= 0) {
    target.alive = false;
    const loot: ItemDef[] = [];
    if (target.meatDrop) loot.push(createItemFromTemplate('raw_meat', 1, rollSeed));
    if (target.kind === 'boss') {
      loot.push(generateUniqueBossDrop(target.name, target.dangerTier, rollSeed));
    } else if (target.kind === 'monster' && r1 < 0.32) {
      loot.push(
        r2 < 0.45
          ? createItemFromTemplate('health_potion', 1, rollSeed)
          : generateProceduralItem(Math.ceil(target.dangerTier / 2), rollSeed)
      );
    }
    return {
      hit: true,
      crit,
      damage,
      killed: true,
      loot,
      gold: target.goldDrop,
    };
  }

  return { hit: true, crit, damage, killed: false, loot: [], gold: 0 };
}

export function tryActivateSkill(
  slot: 1 | 2 | 3 | 4,
  player: PlayerState,
  stats: DerivedCombatStats
): { ok: boolean; msg: string; damageMult?: number; aoe?: boolean } {
  const sk = SKILL_CONFIG.find((s) => s.slot === slot);
  if (!sk) return { ok: false, msg: 'NO SUCH SKILL.' };
  if (player.level < sk.unlockLevel) {
    return { ok: false, msg: `${sk.name} UNLOCKS AT LEVEL ${sk.unlockLevel}.` };
  }
  const cd = player.skillCooldowns[sk.id] ?? 0;
  if (cd > 0) {
    return { ok: false, msg: `${sk.name} RECHARGING (${cd.toFixed(1)}S).` };
  }
  if (player.ep < sk.epCost) {
    return { ok: false, msg: `NOT ENOUGH EP (${sk.epCost} NEEDED).` };
  }

  player.ep -= sk.epCost;
  player.skillCooldowns[sk.id] = sk.cooldown;

  if (sk.id === 'heal') {
    const amount = sk.healBase + stats.eng * 2;
    player.hp = Math.min(player.maxHp, player.hp + amount);
    player.status.poisonSec = 0;
    player.status.bleedSec = 0;
    return { ok: true, msg: `MEND WOUNDS RESTORES ${amount} HP!` };
  }
  if (sk.id === 'guard') {
    player.guardBuffSec = sk.duration;
    return { ok: true, msg: `IRON GUARD RAISED (+${sk.defBonus} DEF FOR ${sk.duration}S)!` };
  }
  if (sk.id === 'whirlwind') {
    return { ok: true, msg: 'WHIRLWIND STRIKE!', damageMult: sk.damageMult, aoe: true };
  }
  return { ok: true, msg: 'POWER STRIKE!', damageMult: sk.damageMult, aoe: false };
}

export function stepProjectiles(
  projectiles: Projectile[],
  dt: number,
  playerX: number,
  playerY: number,
  entities: WorldEntity[],
  isWalkable: (x: number, y: number) => boolean,
  onHitEntity: (e: WorldEntity, dmg: number) => void,
  onHitPlayer: (dmg: number, status?: 'poison' | 'freeze' | 'burn' | 'bleed') => void
): void {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i]!;
    p.stepTimer -= dt;
    if (p.stepTimer > 0) continue;
    p.stepTimer = 0.045;
    p.x += p.dx;
    p.y += p.dy;
    p.remainingTiles -= 1;

    if (!isWalkable(p.x, p.y) || p.remainingTiles <= 0) {
      projectiles.splice(i, 1);
      continue;
    }

    if (p.fromPlayer) {
      const target = entities.find((e) => e.alive && e.x === p.x && e.y === p.y);
      if (target) {
        onHitEntity(target, p.damage);
        projectiles.splice(i, 1);
      }
    } else if (p.x === playerX && p.y === playerY) {
      onHitPlayer(p.damage, p.status);
      projectiles.splice(i, 1);
    }
  }
}
