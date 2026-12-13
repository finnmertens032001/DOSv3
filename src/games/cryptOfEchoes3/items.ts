/**
 * ============================================================================
 * CRYPT OF ECHOES III — ITEMS, EQUIPMENT, LOOT GENERATOR & UNIQUES
 * ============================================================================
 */

import { GLYPH_TABLES, PLAYER_CONFIG } from './config';
import { hash2D, mulberry32 } from './prng';
import type { EquipSlot, ItemDef, WeaponClass } from './types';

let itemSeq = 1;
export function nextItemUid(prefix = 'it'): string {
  return `${prefix}_${itemSeq++}_${Date.now().toString(36).slice(-4)}`;
}

export function createStarterKnife(): ItemDef {
  return {
    uid: 'starter_knife',
    templateId: 'rusty_knife',
    name: 'RUSTY SKINNING KNIFE',
    category: 'weapon',
    slot: 'mainHand',
    weaponClass: 'knife',
    glyph: GLYPH_TABLES.items.dagger,
    fg: 7,
    tier: 1,
    atk: 4,
    range: 1,
    cooldown: 0.24,
    reqStr: 3,
    reqLvl: 1,
    value: 8,
    stackable: false,
    count: 1,
    desc: 'A worn iron blade. Light and quick, enough for rats and slimes.',
  };
}

export function createItemFromTemplate(templateId: string, count = 1, seed = 1): ItemDef {
  const uid = nextItemUid(templateId);
  switch (templateId) {
    case 'torch':
      return {
        uid,
        templateId,
        name: 'PITCH TORCH',
        category: 'light',
        slot: 'light',
        glyph: GLYPH_TABLES.items.torch,
        fg: 14,
        tier: 1,
        burnSec: PLAYER_CONFIG.torchBurnSeconds,
        maxBurnSec: PLAYER_CONFIG.torchBurnSeconds,
        warmth: 1,
        value: 10,
        stackable: false,
        count: 1,
        desc: 'Sheds bright light (radius 8) in dark caves and nights.',
      };
    case 'lantern':
      return {
        uid,
        templateId,
        name: 'BRASS LANTERN',
        category: 'light',
        slot: 'light',
        glyph: '☼',
        fg: 14,
        tier: 3,
        burnSec: PLAYER_CONFIG.lanternBurnSeconds,
        maxBurnSec: PLAYER_CONFIG.lanternBurnSeconds,
        warmth: 1,
        value: 45,
        stackable: false,
        count: 1,
        desc: 'Steady hooded oil lantern (radius 11). Long-lasting.',
      };
    case 'health_potion':
      return {
        uid,
        templateId,
        name: 'CRIMSON HEALING VIAL',
        category: 'potion',
        glyph: GLYPH_TABLES.items.potion,
        fg: 12,
        tier: 1,
        healHp: 28,
        value: 18,
        stackable: true,
        count,
        desc: 'Restores 28 HP instantly.',
      };
    case 'greater_potion':
      return {
        uid,
        templateId,
        name: 'ELIXIR OF VITALITY',
        category: 'potion',
        glyph: GLYPH_TABLES.items.potion,
        fg: 13,
        tier: 3,
        healHp: 65,
        value: 48,
        stackable: true,
        count,
        desc: 'Restores 65 HP and steadies bleeding.',
      };
    case 'mana_potion':
      return {
        uid,
        templateId,
        name: 'AZURE SPIRIT PHIAL',
        category: 'potion',
        glyph: GLYPH_TABLES.items.potion,
        fg: 11,
        tier: 1,
        restoreEp: 25,
        value: 20,
        stackable: true,
        count,
        desc: 'Restores 25 EP.',
      };
    case 'bread':
      return {
        uid,
        templateId,
        name: 'HEARTY LOAF',
        category: 'food',
        glyph: GLYPH_TABLES.items.food,
        fg: 6,
        tier: 1,
        feedAmount: 35,
        healHp: 3,
        value: 8,
        stackable: true,
        count,
        desc: 'Crusty hearth-baked bread. Restores 35 food.',
      };
    case 'berries':
      return {
        uid,
        templateId,
        name: 'WILD BERRIES',
        category: 'food',
        glyph: GLYPH_TABLES.items.herb,
        fg: 12,
        tier: 1,
        feedAmount: 15,
        value: 4,
        stackable: true,
        count,
        desc: 'Sweet forest berries. Restores 15 food.',
      };
    case 'apple':
      return {
        uid,
        templateId,
        name: 'ORCHARD APPLE',
        category: 'food',
        glyph: 'o',
        fg: 12,
        tier: 1,
        feedAmount: 20,
        healHp: 2,
        value: 5,
        stackable: true,
        count,
        desc: 'Crisp red apple. Restores 20 food.',
      };
    case 'raw_meat':
      return {
        uid,
        templateId,
        name: 'RAW GAME MEAT',
        category: 'food',
        glyph: GLYPH_TABLES.items.food,
        fg: 4,
        tier: 1,
        feedAmount: 18,
        value: 6,
        stackable: true,
        count,
        desc: 'Cook at a campfire or hearth [E] for rich nourishment.',
      };
    case 'cooked_meat':
      return {
        uid,
        templateId,
        name: 'ROASTED STEAK',
        category: 'food',
        glyph: GLYPH_TABLES.items.food,
        fg: 14,
        tier: 2,
        feedAmount: 48,
        healHp: 8,
        value: 16,
        stackable: true,
        count,
        desc: 'Sizzling roasted meat. Restores 48 food and 8 HP.',
      };
    case 'fish':
      return {
        uid,
        templateId,
        name: 'RIVER TROUT',
        category: 'food',
        glyph: 'α',
        fg: 11,
        tier: 1,
        feedAmount: 28,
        value: 9,
        stackable: true,
        count,
        desc: 'Fresh catch. Restores 28 food.',
      };
    case 'stew':
      return {
        uid,
        templateId,
        name: 'TRAVELER STEW',
        category: 'food',
        glyph: GLYPH_TABLES.items.food,
        fg: 14,
        tier: 2,
        feedAmount: 65,
        healHp: 14,
        value: 24,
        stackable: true,
        count,
        desc: 'Hot tavern stew. Restores 65 food and 14 HP.',
      };
    case 'mushroom_unknown':
      return {
        uid,
        templateId: hash2D(seed, count, 17) % 3 === 0 ? 'mushroom_poison' : 'mushroom_good',
        name: 'SPOTTED MUSHROOM',
        category: 'food',
        glyph: '♣',
        fg: 13,
        tier: 1,
        feedAmount: 22,
        poisonRisk: hash2D(seed, count, 17) % 3 === 0,
        identified: false,
        value: 7,
        stackable: true,
        count,
        desc: 'An unknown cavern mushroom. May nourish or poison.',
      };
    case 'arrows':
      return {
        uid,
        templateId,
        name: 'BODKIN ARROWS',
        category: 'ammo',
        glyph: GLYPH_TABLES.items.arrow,
        fg: 7,
        tier: 1,
        value: 2,
        stackable: true,
        count,
        desc: 'Ammunition for bows and crossbows.',
      };
    case 'waterskin':
      return {
        uid,
        templateId,
        name: 'LEATHER WATERSKIN',
        category: 'tool',
        glyph: 'Θ',
        fg: 3,
        tier: 1,
        waterCharges: 5,
        value: 16,
        stackable: false,
        count: 1,
        desc: 'Protects from desert heat drain when carried.',
      };
    case 'fishing_rod':
      return {
        uid,
        templateId,
        name: 'ASH FISHING ROD',
        category: 'tool',
        glyph: '/',
        fg: 6,
        tier: 1,
        value: 18,
        stackable: false,
        count: 1,
        desc: 'Use [E] facing water to catch fish.',
      };
    case 'herbal_book':
      return {
        uid,
        templateId,
        name: 'HERBALIST CODEX',
        category: 'book',
        glyph: GLYPH_TABLES.items.book,
        fg: 10,
        tier: 2,
        value: 35,
        stackable: false,
        count: 1,
        desc: 'Reading identifies wild mushrooms permanently.',
      };
    case 'region_map':
      return {
        uid,
        templateId,
        name: 'SURVEYOR CHART',
        category: 'scroll',
        glyph: GLYPH_TABLES.items.scroll,
        fg: 14,
        tier: 2,
        value: 40,
        stackable: true,
        count,
        desc: 'Reveals a wide region on your World Map [M].',
      };
    case 'iron_key':
      return {
        uid,
        templateId,
        name: 'IRON CRYPT KEY',
        category: 'key',
        glyph: GLYPH_TABLES.items.key,
        fg: 14,
        tier: 1,
        value: 15,
        stackable: true,
        count,
        desc: 'Unlocks bolted dungeon and castle doors.',
      };
    case 'warm_cloak':
      return {
        uid,
        templateId,
        name: 'FUR-LINED CLOAK',
        category: 'armor',
        slot: 'body',
        glyph: GLYPH_TABLES.items.armor,
        fg: 6,
        tier: 2,
        def: 4,
        warmth: 2,
        value: 42,
        stackable: false,
        count: 1,
        desc: 'Heavy wolf-fur cloak. Shields against frost and blizzards.',
      };
    case 'hunters_bow':
      return {
        uid,
        templateId,
        name: "HUNTER'S BOW",
        category: 'weapon',
        slot: 'mainHand',
        weaponClass: 'bow',
        glyph: GLYPH_TABLES.items.bow,
        fg: 6,
        tier: 2,
        atk: 8,
        range: 8,
        cooldown: 0.42,
        reqStr: 5,
        reqLvl: 2,
        value: 52,
        stackable: false,
        count: 1,
        desc: 'Ranged bow (range 8). Fires arrows from your backpack.',
      };
    default:
      return generateProceduralItem(1, seed);
  }
}

export function createQuestItem(questId: string, name: string, desc: string): ItemDef {
  return {
    uid: nextItemUid('quest'),
    templateId: `quest_${questId}`,
    name: name.toUpperCase(),
    category: 'quest',
    glyph: '?',
    fg: 14,
    tier: 1,
    value: 0,
    stackable: false,
    count: 1,
    isQuestItem: true,
    questId,
    desc,
  };
}

const PREFIX_BY_TIER: readonly (readonly string[])[] = [
  ['RUSTY', 'WORN', 'CRUDE', 'SIMPLE'],
  ['IRON', 'STURDY', 'TRAVELER', 'BRONZE'],
  ['STEEL', 'TEMPERED', 'VETERAN', 'FINE'],
  ['RUNED', 'SILVER', 'ELVEN', 'FROST'],
  ['MYTHRIL', 'DRAGON', 'ROYAL', 'ANCIENT'],
];

const WEAPON_TEMPLATES: readonly {
  cls: WeaponClass;
  name: string;
  glyph: string;
  baseAtk: number;
  range: number;
  cd: number;
  strReq: number;
}[] = [
  { cls: 'knife', name: 'DAGGER', glyph: '†', baseAtk: 4, range: 1, cd: 0.22, strReq: 4 },
  { cls: 'sword', name: 'BROADSWORD', glyph: '/', baseAtk: 7, range: 1, cd: 0.32, strReq: 6 },
  { cls: 'axe', name: 'BATTLEAXE', glyph: '/', baseAtk: 10, range: 1, cd: 0.48, strReq: 9 },
  { cls: 'mace', name: 'WAR MACE', glyph: 'τ', baseAtk: 8, range: 1, cd: 0.38, strReq: 7 },
  { cls: 'spear', name: 'PIKE SPEAR', glyph: '↑', baseAtk: 7, range: 2, cd: 0.36, strReq: 6 },
  { cls: 'bow', name: 'LONGBOW', glyph: ')', baseAtk: 8, range: 8, cd: 0.44, strReq: 5 },
  { cls: 'crossbow', name: 'CROSSBOW', glyph: ')', baseAtk: 11, range: 8, cd: 0.62, strReq: 7 },
  { cls: 'staff', name: 'RUNE STAFF', glyph: '|', baseAtk: 9, range: 7, cd: 0.45, strReq: 4 },
];

const ARMOR_TEMPLATES: readonly {
  slot: EquipSlot;
  name: string;
  glyph: string;
  baseDef: number;
  warmth?: number;
}[] = [
  { slot: 'head', name: 'HELM', glyph: '∩', baseDef: 2 },
  { slot: 'body', name: 'CUIRASS', glyph: '[', baseDef: 4, warmth: 1 },
  { slot: 'legs', name: 'GREAVES', glyph: '[', baseDef: 3 },
  { slot: 'boots', name: 'BOOTS', glyph: '[', baseDef: 2, warmth: 1 },
  { slot: 'gloves', name: 'GAUNTLETS', glyph: '[', baseDef: 2 },
  { slot: 'offHand', name: 'SHIELD', glyph: 'Θ', baseDef: 4 },
  { slot: 'ring', name: 'SIGNET RING', glyph: '○', baseDef: 1 },
  { slot: 'amulet', name: 'TALISMAN', glyph: '♦', baseDef: 1 },
];

export function generateProceduralItem(tier: number, seed: number): ItemDef {
  const rng = mulberry32(seed);
  const clampedTier = Math.max(1, Math.min(5, Math.round(tier)));
  const prefixes = PREFIX_BY_TIER[clampedTier - 1]!;
  const prefix = prefixes[Math.floor(rng() * prefixes.length)]!;
  const tierColors = [7, 15, 11, 13, 14];
  const fg = tierColors[clampedTier - 1]!;

  const roll = rng();
  if (roll < 0.45) {
    const wt = WEAPON_TEMPLATES[Math.floor(rng() * WEAPON_TEMPLATES.length)]!;
    const atk = wt.baseAtk + (clampedTier - 1) * 4 + Math.floor(rng() * 3);
    const reqStr = Math.max(3, wt.strReq + (clampedTier - 1) * 2);
    const reqLvl = Math.max(1, (clampedTier - 1) * 4);
    return {
      uid: nextItemUid('wpn'),
      templateId: `proc_${wt.cls}_${clampedTier}`,
      name: `${prefix} ${wt.name}`,
      category: 'weapon',
      slot: 'mainHand',
      weaponClass: wt.cls,
      glyph: wt.glyph,
      fg,
      tier: clampedTier,
      atk,
      range: wt.range,
      cooldown: wt.cd,
      reqStr,
      reqLvl,
      value: 14 * clampedTier + atk * 4,
      stackable: false,
      count: 1,
      desc: `Tier ${clampedTier} ${wt.cls}. Range ${wt.range}.`,
    };
  }

  const at = ARMOR_TEMPLATES[Math.floor(rng() * ARMOR_TEMPLATES.length)]!;
  const def = at.baseDef + (clampedTier - 1) * 2 + Math.floor(rng() * 2);
  const strBonus = at.slot === 'ring' && rng() < 0.5 ? clampedTier : 0;
  const agiBonus = at.slot === 'boots' || at.slot === 'ring' ? Math.floor(clampedTier / 2) : 0;
  const hpBonus = at.slot === 'amulet' ? clampedTier * 8 : 0;
  const epBonus = at.slot === 'amulet' ? clampedTier * 5 : 0;
  return {
    uid: nextItemUid('arm'),
    templateId: `proc_${at.slot}_${clampedTier}`,
    name: `${prefix} ${at.name}`,
    category: 'armor',
    slot: at.slot,
    glyph: at.glyph,
    fg,
    tier: clampedTier,
    def,
    strBonus: strBonus || undefined,
    agiBonus: agiBonus || undefined,
    hpBonus: hpBonus || undefined,
    epBonus: epBonus || undefined,
    warmth: at.warmth,
    reqStr: at.slot === 'body' || at.slot === 'offHand' ? 4 + clampedTier * 2 : 3,
    reqLvl: Math.max(1, (clampedTier - 1) * 3),
    value: 12 * clampedTier + def * 5,
    stackable: false,
    count: 1,
    desc: `Tier ${clampedTier} ${at.slot} protection.`,
  };
}

export function generateUniqueBossDrop(bossName: string, tier: number, seed: number): ItemDef {
  const rng = mulberry32(seed ^ 0xfaceb00c);
  const isWeapon = rng() < 0.65;
  const base = generateProceduralItem(Math.min(5, tier + 1), seed);
  base.isUnique = true;
  base.fg = 14;
  if (isWeapon && base.slot === 'mainHand') {
    base.name = `${bossName.split(' ')[0]}'S EDGE`;
    base.atk = (base.atk ?? 8) + 6;
    base.strBonus = 2;
  } else {
    base.name = `RELIC OF ${bossName.split(' ')[0]}`;
    base.def = (base.def ?? 4) + 5;
    base.vitBonus = 2;
  }
  base.value = Math.round(base.value * 2.5);
  base.desc = `Unique boss relic claimed from ${bossName}.`;
  return base;
}

export function canEquipItem(
  item: ItemDef,
  str: number,
  level: number
): { ok: boolean; reason: string } {
  if (!item.slot) return { ok: false, reason: 'NOT EQUIPPABLE' };
  if (item.reqStr && str < item.reqStr) {
    return { ok: false, reason: `REQ STR ${item.reqStr}` };
  }
  if (item.reqLvl && level < item.reqLvl) {
    return { ok: false, reason: `REQ LVL ${item.reqLvl}` };
  }
  return { ok: true, reason: '' };
}
