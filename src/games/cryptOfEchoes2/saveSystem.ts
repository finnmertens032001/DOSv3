import {
  DEFAULT_PLAYER_COLOR_ID,
  DEFAULT_PLAYER_SYMBOL,
  GAME2_CONFIG,
  PLAYER_COLOR_SWATCHES,
  PLAYER_SYMBOLS,
  type LayoutMode,
} from './config';
import {
  MAPS_CONFIG,
  scaleMonsterForMap,
  type EquipSlot,
  type Facing,
  type InventoryItem,
  type StatBlock,
} from './data';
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

export interface SaveDataV1 {
  version: 1;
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
  activeQuests: QuestProgressRecord[];
  completedQuestIds: string[];
  defeatedBossMapIds: string[];
  highestMapIndex: number;
  location: 'town' | 'dungeon';
  currentMapIndex: number;
  currentFloor: number;
  playerPos?: { x: number; y: number; facing: Facing };
  floorStates?: Record<string, SerializedFloorState>;
  mapLeftAt?: Record<string, number>;
  visitSeed: number;
  slainCount: number;
  layoutMode?: LayoutMode;
  savedAt: number;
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

export function needsProfileMigration(data: SaveDataV1): boolean {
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

const memoryFallback = new Map<string, string>();

export function writeSaveData(data: SaveDataV1): boolean {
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

export function readSaveData(): SaveDataV1 | null {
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

  try {
    const parsed = JSON.parse(raw) as Partial<SaveDataV1>;
    if (!parsed || parsed.version !== 1 || typeof parsed.level !== 'number' || !parsed.stats) {
      return null;
    }
    return parsed as SaveDataV1;
  } catch {
    return null;
  }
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

export function loadSavedLayoutMode(): LayoutMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(GAME2_CONFIG.layoutStorageKey);
      if (raw === 'viewMain' || raw === 'mapMain') return raw;
    }
  } catch {
    // ignore storage errors
  }
  const fallback = memoryFallback.get(GAME2_CONFIG.layoutStorageKey);
  if (fallback === 'viewMain' || fallback === 'mapMain') return fallback;
  return GAME2_CONFIG.defaultLayoutMode;
}

export function saveLayoutMode(mode: LayoutMode): void {
  memoryFallback.set(GAME2_CONFIG.layoutStorageKey, mode);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GAME2_CONFIG.layoutStorageKey, mode);
    }
  } catch {
    // ignore storage errors
  }
}

