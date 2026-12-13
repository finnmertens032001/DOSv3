/**
 * ============================================================================
 * CRYPT OF ECHOES III — NPCS, DIALOGUE, QUESTS, FERRY & REPUTATION
 * ============================================================================
 */

import { PLAYER_CONFIG } from './config';
import { createItemFromTemplate, generateProceduralItem } from './items';
import { hash2D, mulberry32 } from './prng';
import type {
  ItemDef,
  MacroWorldData,
  PlayerState,
  QuestKind,
  QuestState,
  ReputationTier,
  SettlementInfo,
  WorldEntity,
} from './types';

export function getReputationTier(rep: number): ReputationTier {
  if (rep <= -25) return 'HOSTILE';
  if (rep < 25) return 'NEUTRAL';
  if (rep < 75) return 'FRIENDLY';
  return 'HONORED';
}

export function getPriceModifier(rep: number): number {
  const tier = getReputationTier(rep);
  if (tier === 'HONORED') return 0.82;
  if (tier === 'FRIENDLY') return 0.92;
  if (tier === 'HOSTILE') return 1.3;
  return 1.0;
}

export function buildShopStock(sett: SettlementInfo, seed: number): ItemDef[] {
  const rng = mulberry32(hash2D(seed, sett.x, sett.y));
  const stock: ItemDef[] = [
    createItemFromTemplate('bread', 3, seed),
    createItemFromTemplate('apple', 3, seed + 1),
    createItemFromTemplate('torch', 1, seed + 2),
    createItemFromTemplate('health_potion', 2, seed + 3),
    createItemFromTemplate('mana_potion', 1, seed + 4),
    createItemFromTemplate('arrows', 20, seed + 5),
    createItemFromTemplate('waterskin', 1, seed + 6),
    createItemFromTemplate('warm_cloak', 1, seed + 7),
    createItemFromTemplate('region_map', 1, seed + 8),
    createItemFromTemplate('herbal_book', 1, seed + 9),
    createItemFromTemplate('fishing_rod', 1, seed + 10),
    createItemFromTemplate('hunters_bow', 1, seed + 11),
  ];
  const tierBase =
    sett.kind === 'capital' || sett.kind === 'city'
      ? 3
      : sett.kind === 'town' || sett.kind === 'port'
        ? 2
        : 1;
  for (let i = 0; i < 6; i++) {
    stock.push(generateProceduralItem(tierBase + (rng() < 0.35 ? 1 : 0), seed + 100 + i));
  }
  return stock;
}

export interface DialogueOption {
  label: string;
  action:
    | 'close'
    | 'rumor'
    | 'shop'
    | 'inn_sleep'
    | 'inn_meal'
    | 'quest_offer'
    | 'quest_turnin'
    | 'pay_fine'
    | 'ferry_menu'
    | 'sail_to'
    | 'heal_blessing';
  targetId?: string;
  cost?: number;
}

export interface DialogueState {
  npc: WorldEntity;
  settlement: SettlementInfo | null;
  text: string;
  options: DialogueOption[];
}

export function buildNpcDialogue(
  npc: WorldEntity,
  macro: MacroWorldData,
  player: PlayerState
): DialogueState {
  const sett = macro.settlements.find((s) => s.id === npc.settlementId) ?? null;
  const realmId = npc.realmId ?? sett?.realmId ?? 0;
  const fine = player.bountyFines[realmId] ?? 0;

  if (npc.npcRole === 'guard' && fine > 0) {
    return {
      npc,
      settlement: sett,
      text: `"HALT! YOU OWE ${fine} GOLD IN FINES TO THE CROWN. PAY UP OR FACE THE BLADE."`,
      options: [
        { label: `Pay ${fine}g fine to clear bounty`, action: 'pay_fine', cost: fine },
        { label: 'Step back quietly', action: 'close' },
      ],
    };
  }

  if (npc.npcRole === 'ferryman' && sett) {
    const options: DialogueOption[] = sett.ferryTargets.map((tid) => {
      const target = macro.settlements.find((s) => s.id === tid);
      const dist = target ? Math.round(Math.hypot(target.x - sett.x, target.y - sett.y)) : 100;
      const fare = Math.max(8, Math.round(dist * 0.04));
      return {
        label: `Sail to ${target?.name.toUpperCase() ?? tid} (${fare}g)`,
        action: 'sail_to',
        targetId: tid,
        cost: fare,
      };
    });
    options.push({ label: 'Ask about sea lanes (rumor)', action: 'rumor' });
    options.push({ label: 'Stay ashore', action: 'close' });
    return {
      npc,
      settlement: sett,
      text: `"TIDES ARE FAVORABLE FROM ${sett.name.toUpperCase()}. WHERE ARE YOU BOUND?"`,
      options: options.slice(0, 4),
    };
  }

  if (npc.npcRole === 'innkeeper') {
    return {
      npc,
      settlement: sett,
      text: `"WELCOME TO THE HEARTH! WARM BEDS AND HOT TRAVELER STEW."`,
      options: [
        { label: 'Rest in a room (10g — Full HP/EP, Dawn, Save)', action: 'inn_sleep', cost: 10 },
        { label: 'Order hot Traveler Stew (12g — +65 Food)', action: 'inn_meal', cost: 12 },
        { label: 'Hear local rumors', action: 'rumor' },
        { label: 'Leave', action: 'close' },
      ],
    };
  }

  if (npc.npcRole === 'shopkeeper' || npc.npcRole === 'blacksmith' || npc.npcRole === 'alchemist') {
    return {
      npc,
      settlement: sett,
      text: `"FINEST WARES IN ${sett?.name.toUpperCase() ?? 'THE REALM'}. CARE TO TRADE?"`,
      options: [
        { label: 'Browse wares & sell items', action: 'shop' },
        { label: 'Hear local rumors', action: 'rumor' },
        { label: 'Leave', action: 'close' },
      ],
    };
  }

  if (npc.npcRole === 'priest') {
    return {
      npc,
      settlement: sett,
      text: `"THE LIGHT SHIELDS THOSE WHO WALK THE ECHOES. SEEK YOU A BLESSING?"`,
      options: [
        { label: 'Receive healing & purification (5g)', action: 'heal_blessing', cost: 5 },
        { label: 'Hear local rumors', action: 'rumor' },
        { label: 'Leave', action: 'close' },
      ],
    };
  }

  if (npc.npcRole === 'noble') {
    const turnInQuest = player.quests.find(
      (q) => q.settlementId === sett?.id && q.completed && !q.turnedIn
    );
    const options: DialogueOption[] = [];
    if (turnInQuest) {
      options.push({
        label: `Report success: ${turnInQuest.title}`,
        action: 'quest_turnin',
        targetId: turnInQuest.id,
      });
    }
    if (player.quests.length < PLAYER_CONFIG.maxActiveQuests) {
      options.push({ label: 'Accept royal crown commission', action: 'quest_offer' });
    }
    options.push({ label: 'Ask about the Echoes & realm news', action: 'rumor' });
    options.push({ label: 'Bow and depart', action: 'close' });
    return {
      npc,
      settlement: sett,
      text: `"THE REALM STANDS FIRM, TRAVELER. THE ECHOES DEEPEN BENEATH THESE WALLS..."`,
      options: options.slice(0, 4),
    };
  }

  // Quest giver or villager
  const turnInQuest = player.quests.find(
    (q) => q.settlementId === sett?.id && q.completed && !q.turnedIn
  );
  const options: DialogueOption[] = [];
  if (turnInQuest) {
    options.push({
      label: `Claim reward for: ${turnInQuest.title}`,
      action: 'quest_turnin',
      targetId: turnInQuest.id,
    });
  }
  if (player.quests.length < PLAYER_CONFIG.maxActiveQuests) {
    options.push({ label: 'Ask for available work / quest', action: 'quest_offer' });
  }
  options.push({ label: 'Ask for rumors about nearby places', action: 'rumor' });
  options.push({ label: 'Farewell', action: 'close' });

  return {
    npc,
    settlement: sett,
    text: `"GREETINGS, TRAVELER. DARK THINGS STIR BEYOND THE TOWN WALLS."`,
    options: options.slice(0, 4),
  };
}

export function generateLocalRumor(
  macro: MacroWorldData,
  fromX: number,
  fromY: number,
  seed: number
): { text: string; discoveredId?: string } {
  const nearestDung = macro.dungeons
    .slice()
    .sort((a, b) => Math.hypot(a.x - fromX, a.y - fromY) - Math.hypot(b.x - fromX, b.y - fromY))[0];
  const nearestSett = macro.settlements
    .filter((s) => Math.hypot(s.x - fromX, s.y - fromY) > 25)
    .sort((a, b) => Math.hypot(a.x - fromX, a.y - fromY) - Math.hypot(b.x - fromX, b.y - fromY))[0];

  const pickDungeon = seed % 2 === 0 && nearestDung;
  if (pickDungeon && nearestDung) {
    const dx = nearestDung.x - fromX;
    const dy = nearestDung.y - fromY;
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'EAST' : 'WEST') : dy > 0 ? 'SOUTH' : 'NORTH';
    const dist = Math.round(Math.hypot(dx, dy));
    return {
      text: `"FOLK WHISPER OF ${nearestDung.name} SOME ${dist} PACES ${dir}. DANGER TIER ${nearestDung.danger}."`,
      discoveredId: nearestDung.id,
    };
  }
  if (nearestSett) {
    const dx = nearestSett.x - fromX;
    const dy = nearestSett.y - fromY;
    const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'EAST' : 'WEST') : dy > 0 ? 'SOUTH' : 'NORTH';
    const dist = Math.round(Math.hypot(dx, dy));
    return {
      text: `"CARAVANS FROM ${nearestSett.name.toUpperCase()} (${dist} PACES ${dir}) REPORT GOOD TRADE."`,
      discoveredId: nearestSett.id,
    };
  }
  return { text: `"THE ROADS ARE QUIET TODAY, YET KEEP A TORCH AT HAND."` };
}

export function generateQuestForSettlement(
  macro: MacroWorldData,
  sett: SettlementInfo,
  npcName: string,
  player: PlayerState,
  seed: number
): QuestState {
  const rng = mulberry32(hash2D(seed, sett.x, sett.y) + player.quests.length * 79);
  const nearestDung = macro.dungeons
    .slice()
    .sort((a, b) => Math.hypot(a.x - sett.x, a.y - sett.y) - Math.hypot(b.x - sett.x, b.y - sett.y))[0];
  const otherSett = macro.settlements
    .filter((s) => s.id !== sett.id && s.kind !== 'bandit_camp' && s.kind !== 'ruin_village')
    .sort((a, b) => Math.hypot(a.x - sett.x, a.y - sett.y) - Math.hypot(b.x - sett.x, b.y - sett.y))[0];

  const kinds: QuestKind[] = ['kill', 'bounty', 'fetch', 'deliver', 'clear', 'explore'];
  const kind = kinds[Math.floor(rng() * kinds.length)]!;
  const id = `q_${sett.id}_${seed & 0xffff}`;

  if (kind === 'deliver' && otherSett) {
    return {
      id,
      kind: 'deliver',
      title: `COURIER TO ${otherSett.name.toUpperCase()}`,
      giverNpcName: npcName,
      settlementId: sett.id,
      realmId: sett.realmId,
      targetName: otherSett.name.toUpperCase(),
      targetX: otherSett.x,
      targetY: otherSett.y,
      targetSettlementId: otherSett.id,
      requiredCount: 1,
      currentCount: 0,
      rewardGold: 35,
      rewardExp: 45,
      rewardRep: 12,
      completed: false,
      turnedIn: false,
    };
  }

  if ((kind === 'clear' || kind === 'explore' || kind === 'bounty' || kind === 'fetch') && nearestDung) {
    const title =
      kind === 'clear'
        ? `PURGE ${nearestDung.name}`
        : kind === 'bounty'
          ? `BOUNTY: GUARDIAN OF ${nearestDung.name}`
          : kind === 'fetch'
            ? `RECOVER RELIC FROM ${nearestDung.name}`
            : `SCOUT ${nearestDung.name}`;
    return {
      id,
      kind,
      title: title.slice(0, 44),
      giverNpcName: npcName,
      settlementId: sett.id,
      realmId: sett.realmId,
      targetName: nearestDung.name,
      targetX: nearestDung.x,
      targetY: nearestDung.y,
      targetDungeonId: nearestDung.id,
      requiredCount: 1,
      currentCount: 0,
      rewardGold: 40 + nearestDung.danger * 12,
      rewardExp: 55 + nearestDung.danger * 18,
      rewardRep: 15,
      completed: false,
      turnedIn: false,
    };
  }

  // Fallback KILL quest
  const targets = ['FIELD RAT', 'GREEN SLIME', 'GREY WOLF', 'WILD BOAR', 'FOREST BANDIT'];
  const tName = targets[Math.floor(rng() * targets.length)]!;
  const count = 3 + Math.floor(rng() * 3);
  return {
    id,
    kind: 'kill',
    title: `CULL ${count} ${tName}S`,
    giverNpcName: npcName,
    settlementId: sett.id,
    realmId: sett.realmId,
    targetName: tName,
    targetX: sett.x + 20,
    targetY: sett.y + 20,
    requiredCount: count,
    currentCount: 0,
    rewardGold: count * 10,
    rewardExp: count * 14,
    rewardRep: 10,
    completed: false,
    turnedIn: false,
  };
}
