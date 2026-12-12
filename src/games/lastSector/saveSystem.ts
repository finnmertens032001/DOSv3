import type { TextModeId } from '../../engine/textMode';
import { TEXT_MODES } from '../../engine/textMode';
import type { LastSectorSaveData } from './types';

const SAVE_KEY = 'the_last_sector_save_v1';
const SAVE_VERSION = 1;

let memoryFallbackSave: string | null = null;

export function createDefaultSave(
  displayMode: TextModeId = '132x50',
  monochromePhosphor = false
): LastSectorSaveData {
  return {
    version: SAVE_VERSION,
    currentScene: 'intro',
    entryPoint: 'default',
    inventory: [],
    selectedItem: null,
    flags: {},
    solvedPuzzles: [],
    objectStates: {},
    displayMode,
    monochromePhosphor,
    hasStarted: false,
  };
}

export function cloneSaveData(save: LastSectorSaveData): LastSectorSaveData {
  const objectStates: Record<string, Record<string, string>> = {};
  for (const [sceneId, map] of Object.entries(save.objectStates)) {
    objectStates[sceneId] = { ...map };
  }
  return {
    version: save.version,
    currentScene: save.currentScene,
    entryPoint: save.entryPoint,
    inventory: [...save.inventory],
    selectedItem: save.selectedItem,
    flags: { ...save.flags },
    solvedPuzzles: [...save.solvedPuzzles],
    objectStates,
    displayMode: save.displayMode,
    monochromePhosphor: save.monochromePhosphor,
    hasStarted: save.hasStarted,
  };
}

function readStorageRaw(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(SAVE_KEY);
    }
  } catch {
    // Fallback to memory buffer
  }
  return memoryFallbackSave;
}

function writeStorageRaw(raw: string): void {
  memoryFallbackSave = raw;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SAVE_KEY, raw);
    }
  } catch {
    // Ignore restricted storage environments
  }
}

export function loadLastSectorSave(): LastSectorSaveData {
  const raw = readStorageRaw();
  if (!raw) return createDefaultSave();
  try {
    const parsed = JSON.parse(raw) as Partial<LastSectorSaveData>;
    if (!parsed || typeof parsed !== 'object') return createDefaultSave();
    const displayMode: TextModeId =
      parsed.displayMode && parsed.displayMode in TEXT_MODES ? parsed.displayMode : '132x50';
    return {
      version: SAVE_VERSION,
      currentScene: typeof parsed.currentScene === 'string' ? parsed.currentScene : 'intro',
      entryPoint: typeof parsed.entryPoint === 'string' ? parsed.entryPoint : 'default',
      inventory: Array.isArray(parsed.inventory)
        ? parsed.inventory.filter((x): x is string => typeof x === 'string')
        : [],
      selectedItem: typeof parsed.selectedItem === 'string' ? parsed.selectedItem : null,
      flags:
        parsed.flags && typeof parsed.flags === 'object'
          ? { ...(parsed.flags as Record<string, boolean | string | number>) }
          : {},
      solvedPuzzles: Array.isArray(parsed.solvedPuzzles)
        ? parsed.solvedPuzzles.filter((x): x is string => typeof x === 'string')
        : [],
      objectStates:
        parsed.objectStates && typeof parsed.objectStates === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.objectStates).map(([k, v]) => [
                k,
                v && typeof v === 'object' ? { ...(v as Record<string, string>) } : {},
              ])
            )
          : {},
      displayMode,
      monochromePhosphor: Boolean(parsed.monochromePhosphor),
      hasStarted: Boolean(parsed.hasStarted),
    };
  } catch {
    return createDefaultSave();
  }
}

export function saveLastSectorData(save: LastSectorSaveData): void {
  try {
    writeStorageRaw(JSON.stringify(save));
  } catch {
    // Never crash game loop on save failure
  }
}

export function clearLastSectorSave(
  preserveDisplayMode?: TextModeId,
  preserveMono?: boolean
): LastSectorSaveData {
  const fresh = createDefaultSave(preserveDisplayMode ?? '132x50', preserveMono ?? false);
  saveLastSectorData(fresh);
  return fresh;
}
