import {
  BiomeId,
  DEFAULT_WORLD_H,
  DEFAULT_WORLD_W,
  SAVE_VERSION,
  type DifficultyLevel,
  type GameMode,
  type WeatherKind,
} from './constants';
import type { DeepDigSim, FurnaceEntity, GameOptions, ItemStack, PlayerState } from './simulation';
import type { PlacedStructure } from './structures';
import { createDefaultCreationOptions, type WorldCreationOptions } from './tables';
import {
  createEmptyWorld,
  populateNaturalWalls,
  rebuildAllSkyClear,
  type CloudSpec,
  type StarSpec,
  type WorldGrid,
} from './worldGen';

/**
 * ============================================================================
 * DEEP DIG — INDEXEDDB MULTI-WORLD SAVE SYSTEM (GZIP + v1/v2 -> v3 MIGRATION)
 * Supports 8 persistent world slots, rename, copy/duplicate, delete, and full
 * v1/v2 -> v3 save migration.
 * ============================================================================
 */

const DB_NAME = 'deepdig_saves_v1';
const STORE_NAME = 'slots';
export const MAX_SAVE_SLOTS = 8;

export interface SavedBlueprint {
  name: string;
  w: number;
  h: number;
  blocks: number[];
  walls: number[];
  paint: number[];
  wallsPaint: number[];
}

export interface SaveSlotSummary {
  slot: number;
  empty: boolean;
  version: number;
  name: string;
  seed: number;
  width: number;
  height: number;
  mode: GameMode;
  difficulty: DifficultyLevel;
  playTimeSec: number;
  savedAt: number;
}

interface SerializedHeader {
  version: number;
  name: string;
  seed: number;
  width: number;
  height: number;
  worldTimeSec: number;
  playTimeSec: number;
  savedAt: number;
  spawnX: number;
  spawnY: number;
  options: GameOptions;
  creationOptions?: WorldCreationOptions;
  player: PlayerState;
  chests: Array<[number, Array<ItemStack | null>]>;
  furnaces: Array<[number, FurnaceEntity]>;
  signs?: Array<[number, string]>;
  structuresPlaced?: PlacedStructure[];
  weather?: WeatherKind;
  weatherTimer?: number;
  achievementsUnlocked?: string[];
  achievementStats?: Record<string, number>;
  collectedItems?: string[];
  creativeUsed?: boolean;
  visitedStructures?: string[];
  blueprints?: SavedBlueprint[];
  mobs?: unknown[];
  clouds: CloudSpec[];
  stars: StarSpec[];
  biomes: number[];
  surfaceY: number[];
  farMountains: number[];
  nearMountains: number[];
}

interface StoredSlotRecord {
  slot: number;
  summary: SaveSlotSummary;
  compressed: boolean;
  payload: ArrayBuffer;
}

const MAGIC_GZIP = 0x4444475a; // 'DDGZ'
const MAGIC_RAW = 0x44445257; // 'DDRW'

function writeUint32LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset]! |
      (buf[offset + 1]! << 8) |
      (buf[offset + 2]! << 16) |
      (buf[offset + 3]! << 24)) >>>
    0
  );
}

async function gzipBytes(raw: Uint8Array): Promise<{ compressed: boolean; bytes: Uint8Array }> {
  if (typeof CompressionStream === 'undefined') {
    return { compressed: false, bytes: raw };
  }
  try {
    const cs = new CompressionStream('gzip');
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const stream = new Blob([copy.buffer]).stream().pipeThrough(cs);
    const ab = await new Response(stream).arrayBuffer();
    return { compressed: true, bytes: new Uint8Array(ab) };
  } catch {
    return { compressed: false, bytes: raw };
  }
}

async function gunzipBytes(bytes: Uint8Array, compressed: boolean): Promise<Uint8Array> {
  if (!compressed || typeof DecompressionStream === 'undefined') {
    return bytes;
  }
  const ds = new DecompressionStream('gzip');
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export async function encodeSavePayload(
  sim: DeepDigSim,
  slotName: string
): Promise<{ summary: SaveSlotSummary; compressed: boolean; payload: Uint8Array }> {
  const { world } = sim;
  const savedAt = Date.now();
  const creationOpts = world.creationOptions ?? {
    ...createDefaultCreationOptions(),
    name: slotName,
    seed: world.seed,
    width: world.width,
    height: world.height,
  };

  const header: SerializedHeader = {
    version: SAVE_VERSION,
    name: slotName,
    seed: world.seed,
    width: world.width,
    height: world.height,
    worldTimeSec: sim.worldTimeSec,
    playTimeSec: sim.playTimeSec,
    savedAt,
    spawnX: world.spawnX,
    spawnY: world.spawnY,
    options: { ...sim.options },
    creationOptions: { ...creationOpts, name: slotName },
    player: structuredClone(sim.player),
    chests: Array.from(sim.chests.entries()),
    furnaces: Array.from(sim.furnaces.entries()),
    signs: Array.from(world.signs.entries()),
    structuresPlaced: world.structuresPlaced ?? [],
    weather: sim.weather,
    weatherTimer: sim.weatherTimer,
    achievementsUnlocked: Array.from(sim.achievementsUnlocked),
    achievementStats: { ...sim.achievementStats },
    collectedItems: Array.from(sim.collectedItems),
    creativeUsed: sim.creativeUsed,
    visitedStructures: Array.from(sim.visitedStructures),
    blueprints: sim.blueprints ?? [],
    mobs: sim.mobs ?? [],
    clouds: world.clouds,
    stars: world.stars,
    biomes: Array.from(world.biomes),
    surfaceY: Array.from(world.surfaceY),
    farMountains: Array.from(world.farMountains),
    nearMountains: Array.from(world.nearMountains),
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(header));
  const cellCount = world.width * world.height;
  const exploredLen = world.explored.byteLength;
  const rawLen = 8 + jsonBytes.byteLength + cellCount * 6 + exploredLen;
  const raw = new Uint8Array(rawLen);
  writeUint32LE(raw, 0, MAGIC_RAW);
  writeUint32LE(raw, 4, jsonBytes.byteLength);
  raw.set(jsonBytes, 8);
  let ptr = 8 + jsonBytes.byteLength;
  raw.set(world.blocks, ptr);
  ptr += cellCount;
  raw.set(world.walls, ptr);
  ptr += cellCount;
  raw.set(world.meta, ptr);
  ptr += cellCount;
  raw.set(world.paint, ptr);
  ptr += cellCount;
  raw.set(world.wallsPaint, ptr);
  ptr += cellCount;
  raw.set(world.wire, ptr);
  ptr += cellCount;
  raw.set(world.explored, ptr);

  const gz = await gzipBytes(raw);
  const out = new Uint8Array(4 + gz.bytes.byteLength);
  writeUint32LE(out, 0, gz.compressed ? MAGIC_GZIP : MAGIC_RAW);
  out.set(gz.bytes, 4);

  const summary: SaveSlotSummary = {
    slot: 0,
    empty: false,
    version: SAVE_VERSION,
    name: slotName,
    seed: world.seed,
    width: world.width,
    height: world.height,
    mode: creationOpts.mode,
    difficulty: creationOpts.difficulty,
    playTimeSec: sim.playTimeSec,
    savedAt,
  };

  return { summary, compressed: gz.compressed, payload: out };
}

export interface DecodedSaveData {
  version: number;
  name: string;
  world: WorldGrid;
  player: PlayerState;
  options: GameOptions;
  creationOptions: WorldCreationOptions;
  worldTimeSec: number;
  playTimeSec: number;
  chests: Map<number, Array<ItemStack | null>>;
  furnaces: Map<number, FurnaceEntity>;
  weather: WeatherKind;
  weatherTimer: number;
  achievementsUnlocked: string[];
  achievementStats: Record<string, number>;
  collectedItems: string[];
  creativeUsed: boolean;
  visitedStructures: string[];
  blueprints: SavedBlueprint[];
  mobs: unknown[];
}

export async function decodeSavePayload(payload: Uint8Array, compressedHint?: boolean): Promise<DecodedSaveData> {
  if (payload.byteLength < 12) {
    throw new Error('Corrupt save payload: too short.');
  }
  const outerMagic = readUint32LE(payload, 0);
  const isGz = outerMagic === MAGIC_GZIP || Boolean(compressedHint && outerMagic !== MAGIC_RAW);
  const inner =
    outerMagic === MAGIC_GZIP || outerMagic === MAGIC_RAW
      ? await gunzipBytes(payload.subarray(4), isGz)
      : await gunzipBytes(payload, Boolean(compressedHint));

  const rawMagic = readUint32LE(inner, 0);
  if (rawMagic !== MAGIC_RAW) {
    throw new Error('Invalid save stream header.');
  }
  const jsonLen = readUint32LE(inner, 4);
  const jsonBytes = inner.subarray(8, 8 + jsonLen);
  const header = JSON.parse(new TextDecoder().decode(jsonBytes)) as SerializedHeader;
  if (header.version !== 1 && header.version !== 2 && header.version !== SAVE_VERSION) {
    throw new Error(`Unsupported save version: ${header.version}`);
  }

  const w = header.width || DEFAULT_WORLD_W;
  const h = header.height || DEFAULT_WORLD_H;
  const creationOptions: WorldCreationOptions = header.creationOptions
    ? { ...createDefaultCreationOptions(), ...header.creationOptions }
    : {
        ...createDefaultCreationOptions(),
        name: header.name || 'MIGRATED WORLD',
        seed: header.seed,
        width: w,
        height: h,
        hungerEnabled: header.options?.hungerEnabled ?? true,
        keepInventoryOnDeath: header.options?.keepInventoryOnDeath ?? false,
      };

  const world = createEmptyWorld(header.seed, w, h, creationOptions);
  world.spawnX = header.spawnX;
  world.spawnY = header.spawnY;
  world.clouds = header.clouds ?? [];
  world.stars = header.stars ?? [];
  world.structuresPlaced = header.structuresPlaced ?? [];
  world.signs = new Map(header.signs ?? []);

  for (let i = 0; i < w; i++) {
    world.biomes[i] = (header.biomes[i] ?? BiomeId.PLAINS) & 0xff;
    world.surfaceY[i] = header.surfaceY[i] ?? Math.floor(h * 0.28);
  }
  for (let i = 0; i < world.farMountains.length; i++) {
    world.farMountains[i] = header.farMountains[i] ?? 64;
    world.nearMountains[i] = header.nearMountains[i] ?? 90;
  }

  const cellCount = w * h;
  let ptr = 8 + jsonLen;
  world.blocks.set(inner.subarray(ptr, ptr + cellCount));
  ptr += cellCount;
  world.walls.set(inner.subarray(ptr, ptr + cellCount));
  ptr += cellCount;
  world.meta.set(inner.subarray(ptr, ptr + cellCount));
  ptr += cellCount;

  // Version 3 extends payload with paint, wallsPaint, wire, and explored bitfield
  if (header.version >= 3 && ptr + cellCount * 3 <= inner.byteLength) {
    world.paint.set(inner.subarray(ptr, ptr + cellCount));
    ptr += cellCount;
    world.wallsPaint.set(inner.subarray(ptr, ptr + cellCount));
    ptr += cellCount;
    world.wire.set(inner.subarray(ptr, ptr + cellCount));
    ptr += cellCount;
    const expLen = Math.min(world.explored.byteLength, inner.byteLength - ptr);
    if (expLen > 0) {
      world.explored.set(inner.subarray(ptr, ptr + expLen));
    }
  }

  // Migrate v1 saves by populating natural underground walls
  if (header.version < 2) {
    populateNaturalWalls(world);
  }

  rebuildAllSkyClear(world);

  // Migrate player fields cleanly
  const rawPlayer = (header.player ?? {}) as Partial<PlayerState>;
  const player: PlayerState = {
    ...(rawPlayer as PlayerState),
    air: rawPlayer.air ?? 20,
    maxAir: rawPlayer.maxAir ?? 20,
    attackCooldown: rawPlayer.attackCooldown ?? 0,
    flying: rawPlayer.flying ?? false,
    jumpTapTicks: rawPlayer.jumpTapTicks ?? 0,
    ridingCart: rawPlayer.ridingCart ?? false,
    respawnX: rawPlayer.respawnX ?? world.spawnX,
    respawnY: rawPlayer.respawnY ?? world.spawnY,
  };

  const rawOptions = (header.options ?? {}) as Partial<GameOptions>;
  return {
    version: header.version,
    name: header.name,
    world,
    player,
    options: {
      ...(rawOptions as GameOptions),
      hungerEnabled: rawOptions.hungerEnabled ?? creationOptions.hungerEnabled,
      keepInventoryOnDeath: rawOptions.keepInventoryOnDeath ?? creationOptions.keepInventoryOnDeath,
      mode: rawOptions.mode ?? creationOptions.mode,
      difficulty: rawOptions.difficulty ?? creationOptions.difficulty,
    },
    creationOptions,
    worldTimeSec: header.worldTimeSec,
    playTimeSec: header.playTimeSec,
    chests: new Map(header.chests ?? []),
    furnaces: new Map(header.furnaces ?? []),
    weather: header.weather ?? 'clear',
    weatherTimer: header.weatherTimer ?? 120,
    achievementsUnlocked: header.achievementsUnlocked ?? [],
    achievementStats: header.achievementStats ?? {},
    collectedItems: header.collectedItems ?? [],
    creativeUsed: header.creativeUsed ?? (creationOptions.mode === 'creative'),
    visitedStructures: header.visitedStructures ?? [],
    blueprints: header.blueprints ?? [],
    mobs: header.mobs ?? [],
  };
}

function openSaveDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'slot' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function emptySlotSummary(slot: number): SaveSlotSummary {
  return {
    slot,
    empty: true,
    version: SAVE_VERSION,
    name: `WORLD ${slot + 1}`,
    seed: 0,
    width: DEFAULT_WORLD_W,
    height: DEFAULT_WORLD_H,
    mode: 'survival',
    difficulty: 'normal',
    playTimeSec: 0,
    savedAt: 0,
  };
}

export async function listSaveSlots(): Promise<SaveSlotSummary[]> {
  const results = Array.from({ length: MAX_SAVE_SLOTS }, (_, i) => emptySlotSummary(i));
  const db = await openSaveDb();
  if (!db) return results;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as StoredSlotRecord[];
        for (const r of rows) {
          if (r && r.slot >= 0 && r.slot < MAX_SAVE_SLOTS && r.summary) {
            const rawSummary = r.summary as Partial<SaveSlotSummary>;
            results[r.slot] = {
              ...(rawSummary as SaveSlotSummary),
              mode: rawSummary.mode ?? 'survival',
              difficulty: rawSummary.difficulty ?? 'normal',
              slot: r.slot,
              empty: false,
            };
          }
        }
        db.close();
        resolve(results);
      };
      req.onerror = () => {
        db.close();
        resolve(results);
      };
    } catch {
      db.close();
      resolve(results);
    }
  });
}

export async function saveWorldToSlot(slot: number, sim: DeepDigSim, slotName: string): Promise<SaveSlotSummary | null> {
  if (slot < 0 || slot >= MAX_SAVE_SLOTS) return null;
  const encoded = await encodeSavePayload(sim, slotName);
  encoded.summary.slot = slot;
  const db = await openSaveDb();
  if (!db) return encoded.summary;

  const copyAb = new Uint8Array(encoded.payload.byteLength);
  copyAb.set(encoded.payload);

  const record: StoredSlotRecord = {
    slot,
    summary: encoded.summary,
    compressed: encoded.compressed,
    payload: copyAb.buffer,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(encoded.summary);
      };
      tx.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function loadWorldFromSlot(slot: number): Promise<DecodedSaveData | null> {
  if (slot < 0 || slot >= MAX_SAVE_SLOTS) return null;
  const db = await openSaveDb();
  if (!db) return null;

  const record = await new Promise<StoredSlotRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(slot);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredSlotRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });

  if (!record || !record.payload) return null;
  return decodeSavePayload(new Uint8Array(record.payload), record.compressed);
}

export async function deleteSaveSlot(slot: number): Promise<void> {
  if (slot < 0 || slot >= MAX_SAVE_SLOTS) return;
  const db = await openSaveDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slot);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function renameSaveSlot(slot: number, newName: string): Promise<boolean> {
  if (slot < 0 || slot >= MAX_SAVE_SLOTS) return false;
  const cleanName = newName.trim().slice(0, 18) || `WORLD ${slot + 1}`;
  const db = await openSaveDb();
  if (!db) return false;

  const record = await new Promise<StoredSlotRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slot);
      req.onsuccess = () => resolve((req.result as StoredSlotRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!record) {
    db.close();
    return false;
  }
  record.summary = { ...record.summary, name: cleanName };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function copySaveSlot(srcSlot: number, dstSlot: number): Promise<boolean> {
  if (
    srcSlot < 0 ||
    srcSlot >= MAX_SAVE_SLOTS ||
    dstSlot < 0 ||
    dstSlot >= MAX_SAVE_SLOTS ||
    srcSlot === dstSlot
  ) {
    return false;
  }
  const db = await openSaveDb();
  if (!db) return false;

  const src = await new Promise<StoredSlotRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(srcSlot);
      req.onsuccess = () => resolve((req.result as StoredSlotRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!src) {
    db.close();
    return false;
  }

  const copyPayload = src.payload.slice(0);
  const copyRecord: StoredSlotRecord = {
    slot: dstSlot,
    summary: {
      ...src.summary,
      slot: dstSlot,
      name: `${src.summary.name.slice(0, 12)} COPY`,
      savedAt: Date.now(),
    },
    compressed: src.compressed,
    payload: copyPayload,
  };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(copyRecord);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
