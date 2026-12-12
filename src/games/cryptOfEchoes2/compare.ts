import { GAME2_CONFIG } from './config';
import type { EquipSlot, InventoryItem, StatBlock } from './data';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — LIVE EQUIPMENT COMPARISON HELPERS
 * Pure calculation utilities shared between loot logs, Inventory [I],
 * Blacksmith, and Alchemist Buy/Sell comparison panels.
 * ============================================================================
 */

export type GearItem = Extract<InventoryItem, { kind: 'gear' }>;
export type CompareVerdict = 'better' | 'worse' | 'equal' | 'locked';

export interface GearComparison {
  candidate: GearItem;
  equipped: GearItem | null;
  meetsLevel: boolean;
  meetsStr: boolean;
  canEquip: boolean;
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

export function computeCombatTotals(
  equipped: Record<EquipSlot, GearItem | null>,
  stats: StatBlock,
  level: number
): GearComparison['beforeTotals'] {
  const wAtk = equipped.weapon?.atkBonus ?? 1;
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

  const atk = wAtk + cAtk + Math.floor(stats.str * 0.8) + Math.floor(level * 0.5);
  const def = aDef + cDef + Math.floor(stats.vit * 0.35);
  const maxHp = GAME2_CONFIG.maxHpFor(stats.vit, level) + gearHp;
  const maxEp = GAME2_CONFIG.maxEpFor(stats.ene) + gearEp;

  const hitChance = Math.max(
    GAME2_CONFIG.minHitChance,
    Math.min(
      GAME2_CONFIG.maxHitChance,
      GAME2_CONFIG.baseHitChance + (stats.agi - 5) * GAME2_CONFIG.agilityHitBonusPerPoint
    )
  );
  const critChance = Math.min(
    0.45,
    GAME2_CONFIG.baseCritChance + (stats.agi - 5) * GAME2_CONFIG.agilityCritPerPoint
  );

  return {
    atk,
    def,
    maxHp,
    maxEp,
    hitPct: Math.round(hitChance * 100),
    critPct: Math.round(critChance * 100),
  };
}

export function compareGearItem(
  candidate: GearItem,
  equipped: Record<EquipSlot, GearItem | null>,
  stats: StatBlock,
  level: number
): GearComparison {
  const cur = equipped[candidate.slot];
  const meetsLevel = level >= candidate.reqLevel;
  const meetsStr = stats.str >= candidate.reqStr;
  const canEquip = meetsLevel && meetsStr;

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
    canEquip,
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
