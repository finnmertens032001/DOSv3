import { GAME2_CONFIG } from './config';
import {
  computeHeroStatEffects,
  getGearRequirements,
  type EquipSlot,
  type InventoryItem,
  type StatBlock,
} from './data';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — LIVE EQUIPMENT COMPARISON HELPERS
 * Pure calculation utilities shared between loot logs, Inventory [I],
 * Blacksmith, and Alchemist Buy/Sell comparison panels.
 * ============================================================================
 */

export type GearItem = Extract<InventoryItem, { kind: 'gear' }>;
export type CompareVerdict = 'better' | 'worse' | 'equal' | 'locked';

export interface MissingRequirement {
  label: 'STR' | 'AGI' | 'VIT' | 'ENE' | 'LV';
  need: number;
  have: number;
}

export interface GearComparison {
  candidate: GearItem;
  equipped: GearItem | null;
  meetsLevel: boolean;
  meetsStr: boolean;
  meetsAgi: boolean;
  meetsVit: boolean;
  meetsEne: boolean;
  canEquip: boolean;
  missingReqs: MissingRequirement[];
  reqSummary: string;
  tierDelta: number;
  atkDelta: number;
  defDelta: number;
  hpDelta: number;
  epDelta: number;
  valueDelta: number;
  sellValue: number;
  beforeTotals: {
    atk: number;
    def: number;
    maxHp: number;
    maxEp: number;
    hitPct: number;
    critPct: number;
  };
  afterTotals: {
    atk: number;
    def: number;
    maxHp: number;
    maxEp: number;
    hitPct: number;
    critPct: number;
  };
  scoreDelta: number;
  verdict: CompareVerdict;
}

export function formatGearReqSummary(item: GearItem): string {
  const reqs = getGearRequirements(item);
  const parts: string[] = [`LV ${reqs.level}`];
  if (reqs.str > 0) parts.push(`STR ${reqs.str}`);
  if (reqs.agi > 0) parts.push(`AGI ${reqs.agi}`);
  if (reqs.vit > 0) parts.push(`VIT ${reqs.vit}`);
  if (reqs.ene > 0) parts.push(`ENE ${reqs.ene}`);
  return parts.join(' ');
}

export function formatMissingRequirementText(missingReqs: readonly MissingRequirement[]): string {
  if (missingReqs.length === 0) return '';
  // Prefer showing a missing stat first (exact prompt format: "NEEDS STR 40, you have 28")
  const statFirst = missingReqs.find((r) => r.label !== 'LV') ?? missingReqs[0]!;
  return `NEEDS ${statFirst.label} ${statFirst.need}, you have ${statFirst.have}`;
}

export function computeCombatTotals(
  equipped: Record<EquipSlot, GearItem | null>,
  stats: StatBlock,
  level: number
): GearComparison['beforeTotals'] {
  const effects = computeHeroStatEffects(stats);
  const wAtk = equipped.weapon?.atkBonus ?? 0;
  const cAtk = equipped.charm?.atkBonus ?? 0;
  const aDef = equipped.armor?.defBonus ?? 0;
  const cDef = equipped.charm?.defBonus ?? 0;
  const gearHp =
    (equipped.weapon?.hpBonus ?? 0) +
    (equipped.armor?.hpBonus ?? 0) +
    (equipped.charm?.hpBonus ?? 0);
  const gearEp =
    (equipped.weapon?.epBonus ?? 0) +
    (equipped.armor?.epBonus ?? 0) +
    (equipped.charm?.epBonus ?? 0);

  const atk = Math.max(1, effects.strAtk + wAtk + cAtk);
  const def = Math.max(0, effects.vitDefBonus + aDef + cDef);
  const maxHp = GAME2_CONFIG.maxHpFor(stats.vit, level) + effects.path.maxHpBonus + gearHp;
  const maxEp = GAME2_CONFIG.maxEpFor(stats.ene) + effects.path.maxEpBonus + gearEp;

  return {
    atk,
    def,
    maxHp,
    maxEp,
    hitPct: Math.round(effects.hitChance * 100),
    critPct: Math.round(effects.critChance * 100),
  };
}

export function compareGearItem(
  candidate: GearItem,
  equipped: Record<EquipSlot, GearItem | null>,
  stats: StatBlock,
  level: number
): GearComparison {
  const cur = equipped[candidate.slot];
  const reqs = getGearRequirements(candidate);
  const meetsLevel = level >= reqs.level;
  const meetsStr = stats.str >= reqs.str;
  const meetsAgi = stats.agi >= reqs.agi;
  const meetsVit = stats.vit >= reqs.vit;
  const meetsEne = stats.ene >= reqs.ene;

  const missingReqs: MissingRequirement[] = [];
  if (!meetsStr) missingReqs.push({ label: 'STR', need: reqs.str, have: stats.str });
  if (!meetsAgi) missingReqs.push({ label: 'AGI', need: reqs.agi, have: stats.agi });
  if (!meetsVit) missingReqs.push({ label: 'VIT', need: reqs.vit, have: stats.vit });
  if (!meetsEne) missingReqs.push({ label: 'ENE', need: reqs.ene, have: stats.ene });
  if (!meetsLevel) missingReqs.push({ label: 'LV', need: reqs.level, have: level });

  const canEquip = missingReqs.length === 0;
  const reqSummary = formatGearReqSummary(candidate);

  const nextEquipped: Record<EquipSlot, GearItem | null> = {
    ...equipped,
    [candidate.slot]: candidate,
  };

  const beforeTotals = computeCombatTotals(equipped, stats, level);
  const afterTotals = computeCombatTotals(nextEquipped, stats, level);

  const atkDelta = candidate.atkBonus - (cur?.atkBonus ?? 0);
  const defDelta = candidate.defBonus - (cur?.defBonus ?? 0);
  const hpDelta = candidate.hpBonus - (cur?.hpBonus ?? 0);
  const epDelta = candidate.epBonus - (cur?.epBonus ?? 0);
  const tierDelta = candidate.tier - (cur?.tier ?? 0);
  const valueDelta = candidate.value - (cur?.value ?? 0);
  const sellValue = Math.max(1, Math.round(candidate.value * GAME2_CONFIG.sellPriceRatio));

  const scoreDelta = atkDelta * 2 + defDelta * 2 + Math.round((hpDelta + epDelta) * 0.25);

  let verdict: CompareVerdict;
  if (!canEquip) {
    verdict = 'locked';
  } else if (scoreDelta > 0) {
    verdict = 'better';
  } else if (scoreDelta < 0) {
    verdict = 'worse';
  } else {
    verdict = 'equal';
  }

  return {
    candidate,
    equipped: cur,
    meetsLevel,
    meetsStr,
    meetsAgi,
    meetsVit,
    meetsEne,
    canEquip,
    missingReqs,
    reqSummary,
    tierDelta,
    atkDelta,
    defDelta,
    hpDelta,
    epDelta,
    valueDelta,
    sellValue,
    beforeTotals,
    afterTotals,
    scoreDelta,
    verdict,
  };
}

export function formatLootComparisonLine(
  gear: GearItem,
  equipped: Record<EquipSlot, GearItem | null>,
  stats: StatBlock,
  level: number
): string {
  const cmp = compareGearItem(gear, equipped, stats, level);
  const parts: string[] = [];
  if (cmp.atkDelta !== 0) {
    parts.push(`${cmp.atkDelta > 0 ? '▲+' : '▼'}${cmp.atkDelta} ATK`);
  }
  if (cmp.defDelta !== 0) {
    parts.push(`${cmp.defDelta > 0 ? '▲+' : '▼'}${cmp.defDelta} DEF`);
  }
  if (cmp.hpDelta !== 0 && parts.length < 2) {
    parts.push(`${cmp.hpDelta > 0 ? '▲+' : '▼'}${cmp.hpDelta} HP`);
  }
  const summary = parts.length > 0 ? parts.join(' ') : '= same stats';
  const reqNote = cmp.canEquip ? '' : ' [REQ!]';
  return `Found ${gear.name} ${summary} vs equipped${reqNote}`;
}
