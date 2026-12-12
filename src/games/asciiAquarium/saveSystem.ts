import { AQUARIUM_CONFIG, DECORATION_DEFS, SPECIES_DEFS, TANK_BOUNDS } from './data';
import type {
  AwaySummary,
  CareMode,
  DecorationInstance,
  FishEntity,
  SaveDataV1,
  SpeciesId,
} from './types';

/**
 * ============================================================================
 * ASCII AQUARIUM — TIME, SAVE/LOAD, OFFLINE CARE SIMULATION & EXPORT/IMPORT
 * Uses real Date.now() timestamps, localStorage with try/catch fallback,
 * schema versioning, and alphanumeric Base32 save codes (no symbol keys needed).
 * ============================================================================
 */

const memoryFallback = new Map<string, string>();

export function dayKeyFromMs(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTankDayNumber(save: SaveDataV1, nowMs: number): number {
  const startDay = new Date(save.createdAtMs);
  startDay.setHours(0, 0, 0, 0);
  const curDay = new Date(nowMs);
  curDay.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((curDay.getTime() - startDay.getTime()) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

export function makeEntityId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}

export function createFishEntity(
  species: SpeciesId,
  name: string,
  color?: number,
  x?: number,
  y?: number,
  initialAgeHours = 0,
  initialHungerHours = 15
): FishEntity {
  const def = SPECIES_DEFS[species];
  const vx = Math.random() < 0.5 ? 1 : -1;
  const maxX = Math.max(2, TANK_BOUNDS.cols - def.width - 2);
  const minY = TANK_BOUNDS.swimMinRow + 1;
  const maxY = Math.max(minY, TANK_BOUNDS.sandRowStart - def.height);
  const isBottom = def.behavior === 'bottom' || def.behavior === 'crawler';
  const spawnX = x ?? Math.floor(4 + Math.random() * Math.max(1, maxX - 6));
  const spawnY = y ?? (isBottom ? TANK_BOUNDS.sandRowStart - def.height + 1 : Math.floor(minY + Math.random() * Math.max(1, maxY - minY)));

  return {
    id: makeEntityId('f'),
    species,
    name: name.toUpperCase().slice(0, 14),
    x: Math.max(1, Math.min(maxX, spawnX)),
    y: Math.max(minY, Math.min(TANK_BOUNDS.tankBottomRow - def.height, spawnY)),
    vx,
    vy: 0,
    color: color ?? def.defaultColor,
    hungerHours: initialHungerHours,
    health: 100,
    ageHours: initialAgeHours,
    sick: false,
    puffedTicks: 0,
    scaredTicks: 0,
    turnTicks: 0,
    tickAccum: Math.floor(Math.random() * def.moveEveryTicks),
    animFrame: 0,
    wallCrawlSide: 'bottom',
  };
}

export function createDecorationInstance(
  type: keyof typeof DECORATION_DEFS,
  x: number
): DecorationInstance {
  const def = DECORATION_DEFS[type]!;
  const clampedX = Math.max(1, Math.min(TANK_BOUNDS.cols - def.width - 1, Math.round(x)));
  const y = TANK_BOUNDS.tankBottomRow - def.height;
  return {
    id: makeEntityId('d'),
    type: def.id,
    x: clampedX,
    y: Math.max(TANK_BOUNDS.swimMinRow, y),
  };
}

export function createStarterSave(
  tankName: string,
  careMode: CareMode,
  nowMs = Date.now()
): SaveDataV1 {
  const cleanName = tankName.trim().toUpperCase().slice(0, 18) || AQUARIUM_CONFIG.defaultTankName;
  const starterHoursAgo = 15; // Ready to enjoy first feeding without overfeed penalty
  const fish1 = createFishEntity('guppy', AQUARIUM_CONFIG.starterFishNames[0], 14, 18, 9, 26, starterHoursAgo);
  const fish2 = createFishEntity('guppy', AQUARIUM_CONFIG.starterFishNames[1], 11, 46, 12, 12, starterHoursAgo);

  const kelp = createDecorationInstance('kelp', 7);
  const rocks = createDecorationInstance('rocks', 61);

  return {
    schemaVersion: AQUARIUM_CONFIG.schemaVersion,
    tankName: cleanName,
    createdAtMs: nowMs,
    lastUpdateMs: nowMs,
    lastFedMs: nowMs - starterHoursAgo * 3_600_000,
    lastStreakDayKey: dayKeyFromMs(nowMs),
    lastEventDayKey: dayKeyFromMs(nowMs),
    streakDays: 1,
    coins: AQUARIUM_CONFIG.starterCoins,
    capacity: AQUARIUM_CONFIG.starterCapacity,
    dirtiness: 8,
    careMode,
    lightSetting: 'auto',
    soundEnabled: true,
    bubblesAudioEnabled: true,
    timeMachineUnlocked: false,
    activeTheme: 'reef',
    unlockedThemes: ['reef'],
    activeFoodTier: 'flakes',
    unlockedFoodTiers: ['flakes'],
    medicineCharges: 0,
    fish: [fish1, fish2],
    decorations: [kelp, rocks],
    tombstones: [],
  };
}

export function simulateElapsedTime(
  save: SaveDataV1,
  nowMs: number,
  showAwayThresholdHours = 0.5
): AwaySummary | null {
  const elapsedMs = Math.max(0, nowMs - save.lastUpdateMs);
  const elapsedHours = elapsedMs / 3_600_000;
  save.lastUpdateMs = nowMs;

  if (elapsedHours <= 0.0001) {
    return null;
  }

  const prevDirt = save.dirtiness;
  const hasSnail = save.fish.some((f) => f.species === 'snail');
  const snailFactor = hasSnail ? AQUARIUM_CONFIG.snailAlgaeSlowFactor : 1.0;
  const dirtRate =
    (AQUARIUM_CONFIG.dirtGainPerHourBase + save.fish.length * AQUARIUM_CONFIG.dirtGainPerFishHour) *
    snailFactor;
  save.dirtiness = Math.max(0, Math.min(100, save.dirtiness + elapsedHours * dirtRate));
  const algaeDelta = Math.max(0, Math.round(save.dirtiness - prevDirt));

  let growthCount = 0;
  let becameHungry = false;
  let becameSickCount = 0;
  const diedNames: string[] = [];

  const survivors: FishEntity[] = [];

  for (const fish of save.fish) {
    const def = SPECIES_DEFS[fish.species];
    const wasHungry = fish.hungerHours >= AQUARIUM_CONFIG.hungryHours;
    const wasSick = fish.sick;
    const adultHours = def.adultDays * 24;
    const wasStage = fish.ageHours < adultHours * 0.45 ? 0 : fish.ageHours < adultHours ? 1 : 2;

    fish.hungerHours += elapsedHours;
    if (!wasHungry && fish.hungerHours >= AQUARIUM_CONFIG.hungryHours) {
      becameHungry = true;
    }

    // Growth progresses normally when fed & tank isn't filthy
    const growthFactor =
      (fish.hungerHours < 36 ? 1.0 : 0.3) *
      (save.dirtiness < 70 ? 1.0 : 0.45) *
      (fish.sick ? 0.25 : 1.0);
    fish.ageHours += elapsedHours * growthFactor;
    const newStage = fish.ageHours < adultHours * 0.45 ? 0 : fish.ageHours < adultHours ? 1 : 2;
    if (newStage > wasStage) {
      growthCount++;
    }

    // Sickness check after 2 days without food or severe filth
    if (fish.hungerHours >= AQUARIUM_CONFIG.sickHours || save.dirtiness >= 92) {
      if (!fish.sick) {
        fish.sick = true;
        becameSickCount++;
      }
    }

    // Health drain from prolonged starvation / sickness
    if (fish.hungerHours >= AQUARIUM_CONFIG.sickHours) {
      const starveHours = Math.min(elapsedHours, fish.hungerHours - AQUARIUM_CONFIG.sickHours);
      fish.health -= starveHours * 0.9;
    }
    if (fish.sick) {
      fish.health -= elapsedHours * 0.45;
    }
    if (save.dirtiness >= 85) {
      fish.health -= elapsedHours * 0.25;
    }

    // Gentle passive recovery if fed & clean & not sick
    if (!fish.sick && fish.hungerHours < 20 && save.dirtiness < 50 && fish.health < 100) {
      fish.health = Math.min(100, fish.health + elapsedHours * 1.4);
    }

    // Death check (~7 days neglect in NORMAL mode)
    const starvedToDeath =
      save.careMode === 'normal' &&
      (fish.hungerHours >= AQUARIUM_CONFIG.deathHours || (fish.health <= 0 && fish.hungerHours >= 72));

    if (starvedToDeath) {
      diedNames.push(fish.name);
      save.tombstones.push({
        id: makeEntityId('tomb'),
        fishName: fish.name,
        species: fish.species,
        x: Math.max(2, Math.min(TANK_BOUNDS.cols - 6, Math.round(fish.x))),
        ageDays: Math.max(1, Math.floor(fish.ageHours / 24)),
        diedAtMs: nowMs,
      });
    } else {
      fish.health = save.careMode === 'peaceful' ? Math.max(15, fish.health) : Math.max(1, fish.health);
      if (wasSick) fish.sick = true;
      survivors.push(fish);
    }
  }

  save.fish = survivors;

  if (elapsedHours < showAwayThresholdHours) {
    return null;
  }

  return {
    elapsedHours,
    fedHoursAgo: Math.max(0, (nowMs - save.lastFedMs) / 3_600_000),
    algaeDelta,
    growthCount,
    becameHungry,
    becameSickCount,
    diedNames,
    dailyEventText: null,
  };
}

export function validateSaveData(raw: unknown): SaveDataV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<SaveDataV1>;
  if (obj.schemaVersion !== AQUARIUM_CONFIG.schemaVersion) return null;
  if (typeof obj.tankName !== 'string' || typeof obj.coins !== 'number') return null;
  if (!Array.isArray(obj.fish) || !Array.isArray(obj.decorations)) return null;

  const validFish: FishEntity[] = [];
  for (const f of obj.fish) {
    if (!f || typeof f !== 'object' || !(f.species in SPECIES_DEFS)) continue;
    validFish.push({
      id: typeof f.id === 'string' ? f.id : makeEntityId('f'),
      species: f.species,
      name: String(f.name ?? 'FISH').slice(0, 14),
      x: Math.max(1, Math.min(75, Math.round(Number(f.x ?? 10)))),
      y: Math.max(2, Math.min(21, Math.round(Number(f.y ?? 10)))),
      vx: f.vx === -1 ? -1 : 1,
      vy: typeof f.vy === 'number' ? Math.max(-1, Math.min(1, Math.round(f.vy))) : 0,
      color: typeof f.color === 'number' ? f.color & 15 : SPECIES_DEFS[f.species].defaultColor,
      hungerHours: Math.max(0, Number(f.hungerHours ?? 0)),
      health: Math.max(1, Math.min(100, Number(f.health ?? 100))),
      ageHours: Math.max(0, Number(f.ageHours ?? 0)),
      sick: Boolean(f.sick),
      puffedTicks: 0,
      scaredTicks: 0,
      turnTicks: 0,
      tickAccum: 0,
      animFrame: 0,
      wallCrawlSide: f.wallCrawlSide ?? 'bottom',
    });
  }

  const validDecos: DecorationInstance[] = [];
  for (const d of obj.decorations) {
    if (!d || typeof d !== 'object' || !(d.type in DECORATION_DEFS)) continue;
    validDecos.push(createDecorationInstance(d.type, Number(d.x ?? 10)));
  }

  const now = Date.now();
  return {
    schemaVersion: 1,
    tankName: obj.tankName.toUpperCase().slice(0, 18) || AQUARIUM_CONFIG.defaultTankName,
    createdAtMs: Number(obj.createdAtMs ?? now),
    lastUpdateMs: Number(obj.lastUpdateMs ?? now),
    lastFedMs: Number(obj.lastFedMs ?? now),
    lastStreakDayKey: typeof obj.lastStreakDayKey === 'string' ? obj.lastStreakDayKey : dayKeyFromMs(now),
    lastEventDayKey: typeof obj.lastEventDayKey === 'string' ? obj.lastEventDayKey : dayKeyFromMs(now),
    streakDays: Math.max(1, Math.floor(Number(obj.streakDays ?? 1))),
    coins: Math.max(0, Math.floor(Number(obj.coins))),
    capacity: Math.max(4, Math.min(16, Math.floor(Number(obj.capacity ?? 4)))),
    dirtiness: Math.max(0, Math.min(100, Number(obj.dirtiness ?? 0))),
    careMode: obj.careMode === 'normal' ? 'normal' : 'peaceful',
    lightSetting: obj.lightSetting === 'on' || obj.lightSetting === 'off' ? obj.lightSetting : 'auto',
    soundEnabled: obj.soundEnabled !== false,
    bubblesAudioEnabled: obj.bubblesAudioEnabled !== false,
    timeMachineUnlocked: Boolean(obj.timeMachineUnlocked),
    activeTheme: obj.activeTheme ?? 'reef',
    unlockedThemes: Array.isArray(obj.unlockedThemes) && obj.unlockedThemes.length > 0 ? obj.unlockedThemes : ['reef'],
    activeFoodTier: obj.activeFoodTier ?? 'flakes',
    unlockedFoodTiers: Array.isArray(obj.unlockedFoodTiers) && obj.unlockedFoodTiers.length > 0 ? obj.unlockedFoodTiers : ['flakes'],
    medicineCharges: Math.max(0, Math.floor(Number(obj.medicineCharges ?? 0))),
    fish: validFish,
    decorations: validDecos,
    tombstones: Array.isArray(obj.tombstones) ? obj.tombstones.slice(0, 12) : [],
  };
}

export function writeAquariumSave(save: SaveDataV1): boolean {
  const payload = JSON.stringify(save);
  memoryFallback.set(AQUARIUM_CONFIG.storageKey, payload);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(AQUARIUM_CONFIG.storageKey, payload);
      return true;
    }
  } catch {
    // Storage disabled or full; memory fallback already stored
  }
  return false;
}

export function readAquariumSave(): SaveDataV1 | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(AQUARIUM_CONFIG.storageKey);
      if (raw) {
        const parsed = validateSaveData(JSON.parse(raw));
        if (parsed) return parsed;
      }
    }
  } catch {
    // Fall back to memory
  }
  const mem = memoryFallback.get(AQUARIUM_CONFIG.storageKey);
  if (mem) {
    try {
      return validateSaveData(JSON.parse(mem));
    } catch {
      return null;
    }
  }
  return null;
}

export function clearAquariumSave(): void {
  memoryFallback.delete(AQUARIUM_CONFIG.storageKey);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(AQUARIUM_CONFIG.storageKey);
    }
  } catch {
    // Ignore storage errors
  }
}

// ============================================================================
// PURE ALPHANUMERIC SAVE EXPORT / IMPORT (BASE32 + FNV-1A CHECKSUM)
// Uses ONLY letters A-Z and digits 2-7/0-9 so users can copy/paste OR type
// without any symbol keys!
// ============================================================================

const B32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function fnv1a32Hex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(-6);
}

function bytesToBase32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHA[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += B32_ALPHA[(value << (5 - bits)) & 31]!;
  }
  return out;
}

function base32ToBytes(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = B32_ALPHA.indexOf(clean[i]!);
    if (idx < 0) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function encodeSaveExportCode(save: SaveDataV1): string {
  const json = JSON.stringify(save);
  const bytes = new TextEncoder().encode(json);
  const body = bytesToBase32(bytes);
  const chk = fnv1a32Hex(body);
  return `AQ1${chk}${body}`;
}

export function decodeSaveExportCode(code: string): SaveDataV1 | null {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean.startsWith('AQ1') || clean.length < 16) return null;
  const chk = clean.slice(3, 9);
  const body = clean.slice(9);
  if (fnv1a32Hex(body) !== chk) return null;
  const bytes = base32ToBytes(body);
  if (!bytes || bytes.length === 0) return null;
  try {
    const json = new TextDecoder().decode(bytes);
    return validateSaveData(JSON.parse(json));
  } catch {
    return null;
  }
}
