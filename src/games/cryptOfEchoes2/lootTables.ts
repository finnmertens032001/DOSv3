import {
  createPotionItem,
  generateGear,
  inferGearArchetypeStat,
  nextItemUid,
  type EquipSlot,
  type InventoryItem,
  type MapConfig,
  type PotionId,
} from './data';
import { getOverworldZoneTier, type OverworldZoneId } from './emberfallRegion';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — OVERWORLD ZONE & DUNGEON MAP LOOT TABLES
 * Weighted drop lists with minTier / maxTier bounds for every zone & realm.
 * ============================================================================
 */

export interface LootTableEntry {
  id: string;
  name: string;
  kind: 'trinket' | 'gear' | 'potion';
  weight: number;
  minTier: number;
  maxTier: number;
  baseValue?: number;
  slot?: EquipSlot;
  potionId?: PotionId;
}

export const OVERWORLD_ZONE_LOOT_TABLES: Readonly<
  Record<OverworldZoneId, readonly LootTableEntry[]>
> = {
  plains: [
    {
      id: 'plains_herbs',
      name: 'PLAINS HERBS',
      kind: 'trinket',
      weight: 40,
      minTier: 1,
      maxTier: 2,
      baseValue: 8,
    },
    {
      id: 'field_dagger',
      name: 'FIELD DAGGER',
      kind: 'gear',
      slot: 'weapon',
      weight: 28,
      minTier: 1,
      maxTier: 2,
      baseValue: 26,
    },
    {
      id: 'scout_dagger',
      name: 'SCOUT DAGGER',
      kind: 'gear',
      slot: 'weapon',
      weight: 16,
      minTier: 1,
      maxTier: 3,
      baseValue: 32,
    },
    {
      id: 'plains_pot',
      name: 'SMALL HEAL POTION',
      kind: 'potion',
      potionId: 'pot_small',
      weight: 16,
      minTier: 1,
      maxTier: 2,
    },
  ],
  riverside: [
    {
      id: 'river_fish',
      name: 'RIVER FISH',
      kind: 'trinket',
      weight: 42,
      minTier: 1,
      maxTier: 2,
      baseValue: 10,
    },
    {
      id: 'river_pearl',
      name: 'RIVER PEARL',
      kind: 'trinket',
      weight: 30,
      minTier: 1,
      maxTier: 3,
      baseValue: 22,
    },
    {
      id: 'pearl_charm',
      name: 'PEARL CHARM',
      kind: 'gear',
      slot: 'charm',
      weight: 16,
      minTier: 1,
      maxTier: 3,
      baseValue: 36,
    },
    {
      id: 'river_pot',
      name: 'SMALL HEAL POTION',
      kind: 'potion',
      potionId: 'pot_small',
      weight: 12,
      minTier: 1,
      maxTier: 2,
    },
  ],
  forest: [
    {
      id: 'wolf_pelt',
      name: 'WOLF PELT',
      kind: 'trinket',
      weight: 35,
      minTier: 1,
      maxTier: 3,
      baseValue: 16,
    },
    {
      id: 'woodland_herbs',
      name: 'WOODLAND HERBS',
      kind: 'trinket',
      weight: 26,
      minTier: 1,
      maxTier: 3,
      baseValue: 12,
    },
    {
      id: 'timber_sap',
      name: 'TIMBER SAP',
      kind: 'trinket',
      weight: 20,
      minTier: 1,
      maxTier: 3,
      baseValue: 14,
    },
    {
      id: 'hunter_dagger',
      name: 'HUNTER DAGGER',
      kind: 'gear',
      slot: 'weapon',
      weight: 18,
      minTier: 1,
      maxTier: 3,
      baseValue: 38,
    },
    {
      id: 'forest_charm',
      name: 'FOREST CHARM',
      kind: 'gear',
      slot: 'charm',
      weight: 14,
      minTier: 1,
      maxTier: 3,
      baseValue: 40,
    },
  ],
  graveyard: [
    {
      id: 'grave_candle',
      name: 'GRAVE CANDLE',
      kind: 'trinket',
      weight: 35,
      minTier: 1,
      maxTier: 3,
      baseValue: 16,
    },
    {
      id: 'bone_dust',
      name: 'BONE DUST',
      kind: 'trinket',
      weight: 32,
      minTier: 1,
      maxTier: 3,
      baseValue: 15,
    },
    {
      id: 'grave_charm',
      name: 'GRAVE CHARM',
      kind: 'gear',
      slot: 'charm',
      weight: 24,
      minTier: 1,
      maxTier: 3,
      baseValue: 44,
    },
    {
      id: 'tomb_shard',
      name: 'TOMB SHARD',
      kind: 'trinket',
      weight: 16,
      minTier: 1,
      maxTier: 3,
      baseValue: 18,
    },
    {
      id: 'grave_pot',
      name: 'MEDIUM HEAL POTION',
      kind: 'potion',
      potionId: 'pot_med',
      weight: 12,
      minTier: 2,
      maxTier: 4,
    },
  ],
  foothills: [
    {
      id: 'iron_ore',
      name: 'IRON ORE',
      kind: 'trinket',
      weight: 45,
      minTier: 1,
      maxTier: 4,
      baseValue: 18,
    },
    {
      id: 'crag_stone',
      name: 'CRAG STONE',
      kind: 'trinket',
      weight: 22,
      minTier: 1,
      maxTier: 3,
      baseValue: 14,
    },
    {
      id: 'iron_pickblade',
      name: 'IRON PICKBLADE',
      kind: 'gear',
      slot: 'weapon',
      weight: 18,
      minTier: 2,
      maxTier: 4,
      baseValue: 48,
    },
    {
      id: 'stone_mail',
      name: 'STONE MAIL',
      kind: 'gear',
      slot: 'armor',
      weight: 15,
      minTier: 2,
      maxTier: 4,
      baseValue: 46,
    },
  ],
  tower_grounds: [
    {
      id: 'shadow_cloth',
      name: 'SHADOW CLOTH',
      kind: 'trinket',
      weight: 44,
      minTier: 2,
      maxTier: 4,
      baseValue: 22,
    },
    {
      id: 'dusk_charm',
      name: 'DUSK CHARM',
      kind: 'gear',
      slot: 'charm',
      weight: 24,
      minTier: 2,
      maxTier: 4,
      baseValue: 54,
    },
    {
      id: 'acolyte_dagger',
      name: 'ACOLYTE DAGGER',
      kind: 'gear',
      slot: 'weapon',
      weight: 14,
      minTier: 2,
      maxTier: 4,
      baseValue: 56,
    },
    {
      id: 'acolyte_wand',
      name: 'TWILIGHT WAND',
      kind: 'gear',
      slot: 'weapon',
      weight: 14,
      minTier: 2,
      maxTier: 4,
      baseValue: 58,
    },
    {
      id: 'tower_ep_pot',
      name: 'ENERGY POTION',
      kind: 'potion',
      potionId: 'pot_ep',
      weight: 14,
      minTier: 1,
      maxTier: 4,
    },
  ],
};

export const DUNGEON_MAP_LOOT_TABLES: Readonly<Record<string, readonly LootTableEntry[]>> = {
  dungeon: [
    {
      id: 'd1_crypt_moss',
      name: 'CRYPT MOSS',
      kind: 'trinket',
      weight: 30,
      minTier: 1,
      maxTier: 2,
      baseValue: 11,
    },
    {
      id: 'd1_chipped_goblet',
      name: 'CHIPPED GOBLET',
      kind: 'trinket',
      weight: 25,
      minTier: 1,
      maxTier: 2,
      baseValue: 14,
    },
    {
      id: 'd1_cellar_blade',
      name: 'CELLAR SHORTSWORD',
      kind: 'gear',
      slot: 'weapon',
      weight: 25,
      minTier: 1,
      maxTier: 2,
      baseValue: 42,
    },
    {
      id: 'd1_iron_talisman',
      name: 'CRYPT TALISMAN',
      kind: 'gear',
      slot: 'charm',
      weight: 20,
      minTier: 1,
      maxTier: 2,
      baseValue: 44,
    },
  ],
  deeper_dungeon: [
    {
      id: 'd2_spider_silk',
      name: 'SPIDER SILK',
      kind: 'trinket',
      weight: 30,
      minTier: 2,
      maxTier: 3,
      baseValue: 16,
    },
    {
      id: 'd2_bronze_medallion',
      name: 'BRONZE MEDALLION',
      kind: 'trinket',
      weight: 24,
      minTier: 2,
      maxTier: 3,
      baseValue: 18,
    },
    {
      id: 'd2_orc_cleaver',
      name: 'ORCISH CLEAVER',
      kind: 'gear',
      slot: 'weapon',
      weight: 24,
      minTier: 2,
      maxTier: 3,
      baseValue: 68,
    },
    {
      id: 'd2_bronze_leather',
      name: 'CHITIN LEATHER',
      kind: 'gear',
      slot: 'armor',
      weight: 22,
      minTier: 2,
      maxTier: 3,
      baseValue: 64,
    },
  ],
  frozen_crypt: [
    {
      id: 'd3_rime_shard',
      name: 'RIME CRYSTAL',
      kind: 'trinket',
      weight: 28,
      minTier: 3,
      maxTier: 4,
      baseValue: 22,
    },
    {
      id: 'd3_pale_amber',
      name: 'PALE AMBER',
      kind: 'trinket',
      weight: 22,
      minTier: 3,
      maxTier: 4,
      baseValue: 24,
    },
    {
      id: 'd3_frost_blade',
      name: 'FROST BROADSWORD',
      kind: 'gear',
      slot: 'weapon',
      weight: 26,
      minTier: 3,
      maxTier: 4,
      baseValue: 96,
    },
    {
      id: 'd3_glacial_charm',
      name: 'GLACIAL AMULET',
      kind: 'gear',
      slot: 'charm',
      weight: 24,
      minTier: 3,
      maxTier: 4,
      baseValue: 98,
    },
  ],
  tower_darkness: [
    {
      id: 'd4_obsidian_sliver',
      name: 'OBSIDIAN SLIVER',
      kind: 'trinket',
      weight: 28,
      minTier: 4,
      maxTier: 5,
      baseValue: 28,
    },
    {
      id: 'd4_ashen_quill',
      name: 'ASHEN QUILL',
      kind: 'trinket',
      weight: 22,
      minTier: 4,
      maxTier: 5,
      baseValue: 26,
    },
    {
      id: 'd4_void_sword',
      name: 'VOID GREATSWORD',
      kind: 'gear',
      slot: 'weapon',
      weight: 26,
      minTier: 4,
      maxTier: 5,
      baseValue: 132,
    },
    {
      id: 'd4_shadow_chain',
      name: 'SHADOW CHAINMAIL',
      kind: 'gear',
      slot: 'armor',
      weight: 24,
      minTier: 4,
      maxTier: 5,
      baseValue: 128,
    },
  ],
  sunken_catacombs: [
    {
      id: 'd5_coral_idol',
      name: 'CORAL IDOL',
      kind: 'trinket',
      weight: 28,
      minTier: 5,
      maxTier: 6,
      baseValue: 34,
    },
    {
      id: 'd5_salted_compass',
      name: 'SALTED COMPASS',
      kind: 'trinket',
      weight: 22,
      minTier: 5,
      maxTier: 6,
      baseValue: 36,
    },
    {
      id: 'd5_coral_axe',
      name: 'CORAL WAR AXE',
      kind: 'gear',
      slot: 'weapon',
      weight: 25,
      minTier: 5,
      maxTier: 6,
      baseValue: 170,
    },
    {
      id: 'd5_brine_scale',
      name: 'BRINE SCALE ARMOR',
      kind: 'gear',
      slot: 'armor',
      weight: 25,
      minTier: 5,
      maxTier: 6,
      baseValue: 165,
    },
  ],
  ember_caverns: [
    {
      id: 'd6_cinder_scale',
      name: 'CINDER SCALE',
      kind: 'trinket',
      weight: 28,
      minTier: 6,
      maxTier: 7,
      baseValue: 42,
    },
    {
      id: 'd6_sooty_chalice',
      name: 'SOOTY CHALICE',
      kind: 'trinket',
      weight: 22,
      minTier: 6,
      maxTier: 7,
      baseValue: 44,
    },
    {
      id: 'd6_ember_flail',
      name: 'EMBER FLAIL',
      kind: 'gear',
      slot: 'weapon',
      weight: 26,
      minTier: 6,
      maxTier: 7,
      baseValue: 215,
    },
    {
      id: 'd6_magma_plate',
      name: 'MAGMA PLATE MAIL',
      kind: 'gear',
      slot: 'armor',
      weight: 24,
      minTier: 6,
      maxTier: 7,
      baseValue: 210,
    },
  ],
  bone_cathedral: [
    {
      id: 'd7_silver_censer',
      name: 'SILVER CENSER',
      kind: 'trinket',
      weight: 28,
      minTier: 7,
      maxTier: 8,
      baseValue: 50,
    },
    {
      id: 'd7_hollow_chime',
      name: 'HOLLOW CHIME',
      kind: 'trinket',
      weight: 22,
      minTier: 7,
      maxTier: 8,
      baseValue: 48,
    },
    {
      id: 'd7_bone_scythe',
      name: 'OSSUARY SCYTHE',
      kind: 'gear',
      slot: 'weapon',
      weight: 26,
      minTier: 7,
      maxTier: 8,
      baseValue: 265,
    },
    {
      id: 'd7_ivory_plate',
      name: 'IVORY WARDPLATE',
      kind: 'gear',
      slot: 'armor',
      weight: 24,
      minTier: 7,
      maxTier: 8,
      baseValue: 258,
    },
  ],
  throne_of_echoes: [
    {
      id: 'd8_echo_prism',
      name: 'ECHO PRISM',
      kind: 'trinket',
      weight: 24,
      minTier: 8,
      maxTier: 8,
      baseValue: 64,
    },
    {
      id: 'd8_crownlet',
      name: 'HOLLOW CROWNLET',
      kind: 'trinket',
      weight: 20,
      minTier: 8,
      maxTier: 8,
      baseValue: 68,
    },
    {
      id: 'd8_echo_runeblade',
      name: 'ECHO RUNEBLADE',
      kind: 'gear',
      slot: 'weapon',
      weight: 18,
      minTier: 8,
      maxTier: 8,
      baseValue: 340,
    },
    {
      id: 'd8_astral_staff',
      name: 'ASTRAL ECHO STAFF',
      kind: 'gear',
      slot: 'weapon',
      weight: 16,
      minTier: 8,
      maxTier: 8,
      baseValue: 345,
    },
    {
      id: 'd8_eclipse_bow',
      name: 'ECLIPSE LONGBOW',
      kind: 'gear',
      slot: 'weapon',
      weight: 16,
      minTier: 8,
      maxTier: 8,
      baseValue: 340,
    },
    {
      id: 'd8_astral_plate',
      name: 'ASTRAL ROYAL PLATE',
      kind: 'gear',
      slot: 'armor',
      weight: 18,
      minTier: 8,
      maxTier: 8,
      baseValue: 330,
    },
    {
      id: 'd8_crown_sigil',
      name: 'ECHO CROWN',
      kind: 'gear',
      slot: 'charm',
      weight: 16,
      minTier: 8,
      maxTier: 8,
      baseValue: 350,
    },
  ],
};

function pickWeightedEntry(
  entries: readonly LootTableEntry[],
  targetTier: number,
  rng: () => number
): LootTableEntry {
  const tierEligible = entries.filter(
    (e) => targetTier >= e.minTier && targetTier <= e.maxTier
  );
  const pool = tierEligible.length > 0 ? tierEligible : entries;
  const totalWeight = pool.reduce((sum, e) => sum + Math.max(1, e.weight), 0);
  let roll = rng() * totalWeight;
  for (const entry of pool) {
    roll -= Math.max(1, entry.weight);
    if (roll <= 0) return entry;
  }
  return pool[pool.length - 1]!;
}

function materializeLootEntry(
  entry: LootTableEntry,
  targetTier: number,
  tierMult: number,
  rng: () => number
): InventoryItem {
  const clampedTier = Math.max(
    1,
    Math.min(8, Math.max(entry.minTier, Math.min(entry.maxTier, Math.round(targetTier))))
  );
  if (entry.kind === 'potion') {
    return createPotionItem(entry.potionId ?? 'pot_small');
  }
  if (entry.kind === 'gear') {
    const slot: EquipSlot = entry.slot ?? 'weapon';
    const archetype = inferGearArchetypeStat(entry.name, slot);
    const gear = generateGear(clampedTier, slot, rng, archetype);
    return {
      ...gear,
      name: entry.name,
      value: Math.max(gear.value, entry.baseValue ?? gear.value),
    };
  }
  const baseVal = entry.baseValue ?? 10 + clampedTier * 4;
  return {
    uid: nextItemUid('trk'),
    kind: 'trinket',
    name: entry.name,
    tier: clampedTier,
    value: Math.max(4, Math.round(baseVal * Math.max(1, tierMult))),
  };
}

export function rollZoneLoot(
  zone: OverworldZoneId,
  playerLevel = 1,
  rng: () => number = Math.random
): InventoryItem {
  const table = OVERWORLD_ZONE_LOOT_TABLES[zone] ?? OVERWORLD_ZONE_LOOT_TABLES.plains;
  const zoneTierMult = getOverworldZoneTier(zone);
  const targetTier = Math.max(1, Math.min(4, Math.round(zoneTierMult + Math.floor(playerLevel / 15))));
  const entry = pickWeightedEntry(table, targetTier, rng);
  return materializeLootEntry(entry, targetTier, zoneTierMult, rng);
}

export function rollMapLoot(
  mapCfg: MapConfig,
  rng: () => number = Math.random
): InventoryItem {
  const table = DUNGEON_MAP_LOOT_TABLES[mapCfg.id] ?? DUNGEON_MAP_LOOT_TABLES.dungeon!;
  const targetTier = Math.max(1, Math.min(8, mapCfg.lootTier));
  const entry = pickWeightedEntry(table, targetTier, rng);
  return materializeLootEntry(entry, targetTier, mapCfg.tierMultiplier, rng);
}
