import {
  DEFAULT_LAYOUT_MODE,
  DEFAULT_PLAYER_COLOR_ID,
  DEFAULT_PLAYER_SYMBOL,
  GAME2_CONFIG,
  PLAYER_COLOR_SWATCHES,
  PLAYER_SYMBOLS,
  type LayoutMode,
} from './config';
import {
  MAPS_CONFIG,
  SKILLS,
  TOWN_SPAWN_POS,
  getWeaponShortTag,
  scaleMonsterForMap,
  type EquipSlot,
  type Facing,
  type InventoryItem,
  type StatBlock,
  type TownLocationId,
} from './data';
import {
  TOWN_PORTAL_REGION_POS,
  buildOverworldMonsterFromTemplate,
  type OverworldMonsterInstance,
  type OverworldZoneId,
} from './emberfallRegion';
import type { FloorState, MonsterSpawnSpec, RoomMeta } from './mapGen';

/**
 * ============================================================================
 * CRYPT OF ECHOES II: THE DEEP — SAVE SYSTEM & PROFILE MIGRATION
 * Persists full hero profile (name, symbol, VGA color), gear, quests,
 * persistent floorStates ("<mapId>:<floorNumber>"), and dungeon progress
 * in localStorage with automatic in-memory fallback.
 * ============================================================================
 */

export interface QuestProgressRecord {
  questId: string;
  progress: number;
  completed: boolean;
  turnedIn: boolean;
}

export interface SerializedMonsterState {
  uid: string;
  templateId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  awake: boolean;
  turnCounter: number;
  isBoss: boolean;
  dead: boolean;
  deadAt?: number;
  poisonTurns?: number;
  burnTurns?: number;
  slowTurns?: number;
}

export interface SerializedFloorState {
  floor: number;
  areaName: string;
  width: number;
  height: number;
  tiles: string[][];
  visited: boolean[][];
  roomIdGrid: number[][];
  rooms: RoomMeta[];
  propSeed: number;
  spawnUp: { x: number; y: number; facing: Facing };
  stairsDownPos: { x: number; y: number } | null;
  stairsUpPos: { x: number; y: number } | null;
  monsters: SerializedMonsterState[];
  monsterSpawns: MonsterSpawnSpec[];
  bossDefeated: boolean;
  hasKey: boolean;
}

export interface SerializedOverworldMonsterState {
  uid: string;
  templateId: string;
  zone: OverworldZoneId;
  homeX: number;
  homeY: number;
  rx: number;
  ry: number;
  hp: number;
  maxHp: number;
  awake: boolean;
  turnCounter: number;
  dead: boolean;
  deadAt: number;
}

export const CURRENT_SAVE_VERSION = 4 as const;
export const QUICK_SLOT_COUNT = 9;

export interface SaveDataV4 {
  version: 1 | 2 | 3 | 4;
  heroName: string;
  playerSymbol?: string;
  playerColorId?: string;
  hasProfile?: boolean;
  level: number;
  exp: number;
  hp: number;
  ep: number;
  gold: number;
  stats: StatBlock;
  unspentPoints: number;
  equipped: Record<EquipSlot, Extract<InventoryItem, { kind: 'gear' }> | null>;
  inventory: InventoryItem[];
  quickSlots?: (string | null)[];
  quickSlotLabels?: (string | null)[];
  activeQuests: QuestProgressRecord[];
  completedQuestIds: string[];
  defeatedBossMapIds: string[];
  highestMapIndex: number;
  location: 'town' | 'dungeon';
  currentMapIndex: number;
  currentFloor: number;
  currentAreaName?: string;
  townLocation?: TownLocationId;
  playerPos?: { x: number; y: number; facing: Facing };
  townPos?: { x: number; y: number; facing: Facing };
  overworldPos?: { x: number; y: number; facing: Facing };
  overworldExitPos?: { x: number; y: number; facing: Facing } | null;
  discoveredEntrances?: string[];
  overworldMonsters?: SerializedOverworldMonsterState[];
  floorStates?: Record<string, SerializedFloorState>;
  mapLeftAt?: Record<string, number>;
  exploredTiles?: string[];
  lootedChests?: string[];
  visitedQuestLandmarks?: string[];
  visitSeed: number;
  slainCount: number;
  layoutMode?: LayoutMode;
  savedAt: number;
}

export type SaveData = SaveDataV4;

export function buildMigratedQuickSlots(
  equipped: Record<EquipSlot, Extract<InventoryItem, { kind: 'gear' }> | null>,
  inventory: readonly InventoryItem[],
  level: number
): { quickSlots: (string | null)[]; quickSlotLabels: (string | null)[] } {
  const quickSlots: (string | null)[] = new Array(QUICK_SLOT_COUNT).fill(null);
  const quickSlotLabels: (string | null)[] = new Array(QUICK_SLOT_COUNT).fill(null);

  // Slot 1 (index 0): equipped weapon
  if (equipped.weapon) {
    quickSlots[0] = equipped.weapon.uid;
    quickSlotLabels[0] = getWeaponShortTag(equipped.weapon.name);
  }

  // Slots 4-5 (indices 3-4): first two distinct potion types in bag
  const seenPotions = new Set<string>();
  let potSlot = 3;
  for (const item of inventory) {
    if (item.kind !== 'potion') continue;
    if (seenPotions.has(item.potionId)) continue;
    seenPotions.add(item.potionId);
    quickSlots[potSlot] = item.potionId;
    potSlot++;
    if (potSlot > 4) break;
  }

  // Slots 6-8 (indices 5-7): learned skills in unlock order
  const unlockedSkills = SKILLS.filter((sk) => level >= sk.unlockLevel);
  for (let i = 0; i < unlockedSkills.length && i < 3; i++) {
    quickSlots[5 + i] = unlockedSkills[i]!.id;
  }

  return { quickSlots, quickSlotLabels };
}

export function normalizeQuickSlots(
  rawSlots: unknown,
  rawLabels: unknown,
  equipped: Record<EquipSlot, Extract<InventoryItem, { kind: 'gear' }> | null>,
  inventory: readonly InventoryItem[],
  level: number
): { quickSlots: (string | null)[]; quickSlotLabels: (string | null)[] } {
  if (!Array.isArray(rawSlots)) {
    return buildMigratedQuickSlots(equipped, inventory, level);
  }
  const quickSlots: (string | null)[] = new Array(QUICK_SLOT_COUNT).fill(null);
  const quickSlotLabels: (string | null)[] = new Array(QUICK_SLOT_COUNT).fill(null);
  for (let i = 0; i < QUICK_SLOT_COUNT; i++) {
    const val = rawSlots[i];
    quickSlots[i] = typeof val === 'string' && val.length > 0 ? val : null;
    const lbl = Array.isArray(rawLabels) ? rawLabels[i] : null;
    quickSlotLabels[i] = typeof lbl === 'string' && lbl.length > 0 ? lbl : null;
  }
  return { quickSlots, quickSlotLabels };
}

export function serializeOverworldMonsters(
  list: readonly OverworldMonsterInstance[]
): SerializedOverworldMonsterState[] {
  return list.map((m) => ({
    uid: m.uid,
    templateId: m.templateId,
    zone: m.zone,
    homeX: m.homeX,
    homeY: m.homeY,
    rx: m.rx,
    ry: m.ry,
    hp: m.hp,
    maxHp: m.maxHp,
    awake: m.awake,
    turnCounter: m.turnCounter,
    dead: m.dead,
    deadAt: m.deadAt,
  }));
}

export function deserializeOverworldMonsters(
  raw?: readonly SerializedOverworldMonsterState[]
): OverworldMonsterInstance[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return raw.map((s) => {
    const inst = buildOverworldMonsterFromTemplate(
      s.uid,
      s.templateId,
      s.zone,
      s.homeX,
      s.homeY,
      s.rx,
      s.ry
    );
    inst.hp = Math.max(0, Math.min(inst.maxHp, s.hp));
    inst.awake = Boolean(s.awake);
    inst.turnCounter = s.turnCounter ?? 0;
    inst.dead = Boolean(s.dead || inst.hp <= 0);
    inst.deadAt = s.deadAt ?? 0;
    return inst;
  });
}

export function serializeFloorStates(
  floorStates: Record<string, FloorState>
): Record<string, SerializedFloorState> {
  const out: Record<string, SerializedFloorState> = {};
  for (const [key, fs] of Object.entries(floorStates)) {
    out[key] = {
      floor: fs.floor,
      areaName: fs.areaName,
      width: fs.width,
      height: fs.height,
      tiles: fs.tiles.map((r) => [...r]),
      visited: fs.visited.map((r) => [...r]),
      roomIdGrid: fs.roomIdGrid.map((r) => [...r]),
      rooms: fs.rooms.map((rm) => ({ ...rm })),
      propSeed: fs.propSeed,
      spawnUp: { ...fs.spawnUp },
      stairsDownPos: fs.stairsDownPos ? { ...fs.stairsDownPos } : null,
      stairsUpPos: fs.stairsUpPos ? { ...fs.stairsUpPos } : null,
      monsters: fs.monsters.map((m) => ({
        uid: m.uid,
        templateId: m.templateId || m.def.id,
        x: m.x,
        y: m.y,
        hp: m.hp,
        maxHp: m.maxHp,
        awake: m.awake,
        turnCounter: m.turnCounter,
        isBoss: m.isBoss,
        dead: Boolean(m.dead || m.hp <= 0),
        deadAt: m.deadAt,
        poisonTurns: m.poisonTurns,
        burnTurns: m.burnTurns,
        slowTurns: m.slowTurns,
      })),
      monsterSpawns: fs.monsterSpawns.map((sp) => ({ ...sp })),
      bossDefeated: fs.bossDefeated,
      hasKey: Boolean(fs.hasKey),
    };
  }
  return out;
}

export function deserializeFloorStates(
  raw?: Record<string, SerializedFloorState>
): Record<string, FloorState> {
  const out: Record<string, FloorState> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, s] of Object.entries(raw)) {
    if (!s || !Array.isArray(s.tiles) || !Array.isArray(s.visited)) continue;
    const mapId = key.split(':')[0] ?? 'dungeon';
    const mapCfg = MAPS_CONFIG.find((m) => m.id === mapId) ?? MAPS_CONFIG[0]!;
    out[key] = {
      floor: s.floor,
      areaName: s.areaName,
      width: s.width,
      height: s.height,
      tiles: s.tiles.map((r) => [...r]),
      visited: s.visited.map((r) => [...r]),
      roomIdGrid: Array.isArray(s.roomIdGrid)
        ? s.roomIdGrid.map((r) => [...r])
        : s.tiles.map((r) => r.map(() => -1)),
      rooms: Array.isArray(s.rooms) ? s.rooms.map((rm) => ({ ...rm })) : [],
      propSeed: s.propSeed ?? 1,
      spawnUp: s.spawnUp ? { ...s.spawnUp } : { x: 1, y: 1, facing: 0 },
      stairsDownPos: s.stairsDownPos ? { ...s.stairsDownPos } : null,
      stairsUpPos: s.stairsUpPos ? { ...s.stairsUpPos } : null,
      monsters: Array.isArray(s.monsters)
        ? s.monsters.map((m) => {
            const tplId = m.templateId || 'rat';
            const def = scaleMonsterForMap(tplId, mapCfg);
            return {
              uid: m.uid,
              templateId: tplId,
              def,
              x: m.x,
              y: m.y,
              hp: m.hp,
              maxHp: m.maxHp ?? def.hp,
              awake: Boolean(m.awake),
              turnCounter: m.turnCounter ?? 0,
              isBoss: Boolean(m.isBoss),
              dead: Boolean(m.dead || m.hp <= 0),
              deadAt: m.deadAt,
              poisonTurns: m.poisonTurns,
              burnTurns: m.burnTurns,
              slowTurns: m.slowTurns,
            };
          })
        : [],
      monsterSpawns: Array.isArray(s.monsterSpawns)
        ? s.monsterSpawns.map((sp) => ({ ...sp }))
        : [],
      bossDefeated: Boolean(s.bossDefeated),
      hasKey: Boolean(s.hasKey),
    };
  }
  return out;
}

export function needsProfileMigration(data: SaveData): boolean {
  const validSymbol =
    typeof data.playerSymbol === 'string' && PLAYER_SYMBOLS.includes(data.playerSymbol);
  const validColor =
    typeof data.playerColorId === 'string' &&
    PLAYER_COLOR_SWATCHES.some((c) => c.id === data.playerColorId);
  return data.hasProfile !== true || !validSymbol || !validColor;
}

export function normalizePlayerSymbol(sym?: string): string {
  return sym && PLAYER_SYMBOLS.includes(sym) ? sym : DEFAULT_PLAYER_SYMBOL;
}

export function normalizePlayerColorId(colorId?: string): string {
  return colorId && PLAYER_COLOR_SWATCHES.some((c) => c.id === colorId)
    ? colorId
    : DEFAULT_PLAYER_COLOR_ID;
}

export function normalizeLayoutMode(mode?: string): LayoutMode {
  return mode === 'viewMain' ? 'viewMain' : DEFAULT_LAYOUT_MODE;
}

const memoryFallback = new Map<string, string>();

export function normalizeSaveData(data: SaveData): SaveData {
  return {
    ...data,
    version: CURRENT_SAVE_VERSION,
  };
}

export function writeSaveData(data: SaveData): boolean {
  const json = JSON.stringify(data);
  memoryFallback.set(GAME2_CONFIG.saveStorageKey, json);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GAME2_CONFIG.saveStorageKey, json);
    }
    return true;
  } catch {
    return false;
  }
}

export function parseAndMigrateSaveJson(raw: string): { data: SaveData; migrated: boolean } | null {
  try {
    const parsed = JSON.parse(raw) as Partial<SaveData> & { version?: number };
    if (!parsed || typeof parsed.level !== 'number' || !parsed.stats) {
      return null;
    }
    const ver = typeof parsed.version === 'number' ? parsed.version : 1;
    if (ver < CURRENT_SAVE_VERSION) {
      const equipped = parsed.equipped ?? { weapon: null, armor: null, charm: null };
      const inventory = Array.isArray(parsed.inventory) ? parsed.inventory : [];
      const { quickSlots, quickSlotLabels } = normalizeQuickSlots(
        parsed.quickSlots,
        parsed.quickSlotLabels,
        equipped,
        inventory,
        parsed.level
      );
      const isV3Plus = ver >= 3;
      const migrated: SaveData = {
        version: CURRENT_SAVE_VERSION,
        heroName: parsed.heroName ?? 'HERO',
        playerSymbol: parsed.playerSymbol,
        playerColorId: parsed.playerColorId,
        hasProfile: parsed.hasProfile === true,
        level: parsed.level,
        exp: parsed.exp ?? 0,
        hp: parsed.hp ?? 30,
        ep: parsed.ep ?? 20,
        gold: parsed.gold ?? 0,
        stats: parsed.stats,
        unspentPoints: parsed.unspentPoints ?? 0,
        equipped,
        inventory,
        quickSlots,
        quickSlotLabels,
        activeQuests: Array.isArray(parsed.activeQuests) ? parsed.activeQuests : [],
        completedQuestIds: Array.isArray(parsed.completedQuestIds) ? parsed.completedQuestIds : [],
        defeatedBossMapIds: Array.isArray(parsed.defeatedBossMapIds) ? parsed.defeatedBossMapIds : [],
        highestMapIndex: parsed.highestMapIndex ?? 0,
        location: isV3Plus && parsed.location === 'dungeon' ? 'dungeon' : 'town',
        currentMapIndex: parsed.currentMapIndex ?? 0,
        currentFloor: parsed.currentFloor ?? 1,
        currentAreaName: isV3Plus && parsed.currentAreaName ? parsed.currentAreaName : 'EMBERFALL SQUARE',
        townLocation: isV3Plus && parsed.townLocation ? parsed.townLocation : 'square',
        playerPos: isV3Plus ? parsed.playerPos : undefined,
        townPos: isV3Plus && parsed.townPos ? parsed.townPos : { ...TOWN_SPAWN_POS },
        overworldPos:
          isV3Plus && parsed.overworldPos
            ? parsed.overworldPos
            : {
                x: TOWN_PORTAL_REGION_POS.x,
                y: TOWN_PORTAL_REGION_POS.y,
                facing: TOWN_PORTAL_REGION_POS.facing,
              },
        overworldExitPos: isV3Plus ? (parsed.overworldExitPos ?? null) : null,
        discoveredEntrances: Array.isArray(parsed.discoveredEntrances) ? parsed.discoveredEntrances : [],
        overworldMonsters: Array.isArray(parsed.overworldMonsters) ? parsed.overworldMonsters : [],
        floorStates: parsed.floorStates ?? {},
        mapLeftAt: parsed.mapLeftAt ?? {},
        exploredTiles: Array.isArray(parsed.exploredTiles) ? parsed.exploredTiles : [],
        lootedChests: Array.isArray(parsed.lootedChests) ? parsed.lootedChests : [],
        visitedQuestLandmarks: Array.isArray(parsed.visitedQuestLandmarks) ? parsed.visitedQuestLandmarks : [],
        visitSeed: parsed.visitSeed ?? 7,
        slainCount: parsed.slainCount ?? 0,
        layoutMode: parsed.layoutMode,
        savedAt: parsed.savedAt ?? Date.now(),
      };
      return { data: migrated, migrated: true };
    }
    return { data: parsed as SaveData, migrated: false };
  } catch {
    return null;
  }
}

export function readSaveData(): SaveData | null {
  let raw: string | null = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      raw = window.localStorage.getItem(GAME2_CONFIG.saveStorageKey);
    }
  } catch {
    raw = null;
  }
  if (!raw) {
    raw = memoryFallback.get(GAME2_CONFIG.saveStorageKey) ?? null;
  }
  if (!raw) return null;

  const result = parseAndMigrateSaveJson(raw);
  if (!result) return null;
  if (result.migrated) {
    writeSaveData(result.data);
  }
  return result.data;
}

export function hasSaveData(): boolean {
  return readSaveData() !== null;
}

export function clearSaveData(): void {
  memoryFallback.delete(GAME2_CONFIG.saveStorageKey);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GAME2_CONFIG.saveStorageKey);
    }
  } catch {
    // ignore storage errors
  }
}
