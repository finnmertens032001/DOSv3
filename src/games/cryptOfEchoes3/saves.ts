/**
 * ============================================================================
 * CRYPT OF ECHOES III — DELTA-ONLY SAVE SYSTEM (IndexedDB -> localStorage -> Memory)
 * 3 manual slots + 1 autosave slot. Never stores raw world tiles: stores
 * seed, parameters, player, and delta changes (kills, chests, doors, loot,
 * explored chunk bitsets). Includes JSON Export / Import.
 * ============================================================================
 */

import type { SavePayload, SaveSlotSummary } from './types';

export const SAVE_SLOTS = ['autosave', 'slot1', 'slot2', 'slot3'] as const;
const DB_NAME = 'crypt_of_echoes_3_db';
const STORE_NAME = 'saves';
const LS_PREFIX = 'coe3_save_v1_';
const memoryFallback = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB open failed'));
  });
}

export async function saveGameToSlot(slotId: string, payload: SavePayload): Promise<boolean> {
  const json = JSON.stringify({ ...payload, slotId, savedAtIso: new Date().toISOString() });
  memoryFallback.set(slotId, json);

  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(json, slotId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback below
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LS_PREFIX + slotId, json);
    }
    return true;
  } catch {
    return true; // memoryFallback still succeeded
  }
}

export async function loadGameFromSlot(slotId: string): Promise<SavePayload | null> {
  try {
    const db = await openDb();
    const raw = await new Promise<string | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slotId);
      req.onsuccess = () => resolve(req.result as string | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (raw) return JSON.parse(raw) as SavePayload;
  } catch {
    // Fall back to localStorage
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LS_PREFIX + slotId);
      if (raw) return JSON.parse(raw) as SavePayload;
    }
  } catch {
    // Ignore
  }

  const mem = memoryFallback.get(slotId);
  if (mem) {
    try {
      return JSON.parse(mem) as SavePayload;
    } catch {
      return null;
    }
  }
  return null;
}

export function loadSlotSummarySync(slotId: string): SaveSlotSummary {
  let raw: string | null = null;
  try {
    raw = typeof window !== 'undefined' && window.localStorage ? window.localStorage.getItem(LS_PREFIX + slotId) : null;
  } catch {
    raw = null;
  }
  if (!raw) raw = memoryFallback.get(slotId) ?? null;

  if (!raw) {
    return {
      slotId,
      exists: false,
      playerName: '',
      level: 0,
      worldName: '',
      sizeLabel: '',
      savedAtIso: '',
    };
  }
  try {
    const p = JSON.parse(raw) as SavePayload;
    return {
      slotId,
      exists: true,
      playerName: p.player?.name ?? 'HERO',
      level: p.player?.level ?? 1,
      worldName: p.worldName ?? 'WORLD',
      sizeLabel: p.sizeId.toUpperCase(),
      savedAtIso: p.savedAtIso ?? '',
    };
  } catch {
    return {
      slotId,
      exists: false,
      playerName: '',
      level: 0,
      worldName: '',
      sizeLabel: '',
      savedAtIso: '',
    };
  }
}

export async function refreshAllSlotSummaries(): Promise<SaveSlotSummary[]> {
  const out: SaveSlotSummary[] = [];
  for (const slot of SAVE_SLOTS) {
    const p = await loadGameFromSlot(slot);
    if (p) {
      out.push({
        slotId: slot,
        exists: true,
        playerName: p.player.name,
        level: p.player.level,
        worldName: p.worldName,
        sizeLabel: p.sizeId.toUpperCase(),
        savedAtIso: p.savedAtIso,
      });
    } else {
      out.push(loadSlotSummarySync(slot));
    }
  }
  return out;
}

export function exportSaveToFile(payload: SavePayload): void {
  if (typeof document === 'undefined') return;
  try {
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `coe3_${payload.player.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${payload.seed}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch {
    // Ignore export failure in headless contexts
  }
}

export function triggerImportSaveFile(onLoaded: (payload: SavePayload | null, err?: string) => void): void {
  if (typeof document === 'undefined') {
    onLoaded(null, 'DOM unavailable');
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as SavePayload;
        if (!parsed || typeof parsed.seed !== 'number' || !parsed.player) {
          onLoaded(null, 'INVALID SAVE FILE FORMAT');
          return;
        }
        onLoaded(parsed);
      } catch {
        onLoaded(null, 'FAILED TO PARSE SAVE JSON');
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

export function encodeExploredSet(set: Set<number>): string {
  // Compact run-length hex string for 4096 cells -> ~1KB
  const bytes = new Uint8Array(512);
  for (const idx of set) {
    if (idx >= 0 && idx < 4096) {
      bytes[idx >> 3]! |= 1 << (idx & 7);
    }
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export function decodeExploredSet(hex: string): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < Math.min(512, hex.length >> 1); i++) {
    const b = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (!b) continue;
    for (let bit = 0; bit < 8; bit++) {
      if (b & (1 << bit)) out.add(i * 8 + bit);
    }
  }
  return out;
}
