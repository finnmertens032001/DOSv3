/**
 * ============================================================================
 * FLASH PLAYER — SWF LIBRARY, HEADER VALIDATION, NAME CLEANUP & PERSISTENCE
 * Pure, DOM-free logic except safe localStorage try/catch wrappers.
 * ============================================================================
 */

export interface SwfEntry {
  key: string;
  rawFileName: string;
  displayName: string;
  sizeBytes: number;
  sizeKb: number;
  folderTag: string;
  relativePath: string;
  getFile: () => Promise<File>;
}

export interface SwfHeaderCheck {
  valid: boolean;
  compression?: 'FWS' | 'CWS' | 'ZWS';
  version?: number;
  error?: string;
}

const FAVORITES_STORAGE_KEY = 'flash_player_favorites_v1';
const RECENT_STORAGE_KEY = 'flash_player_recent_v1';
const MAX_RECENT_ITEMS = 30;

/**
 * Validates the 8-byte SWF file header magic signature:
 * - FWS (uncompressed), CWS (zlib), or ZWS (LZMA)
 * - Version byte >= 1
 */
export function validateSwfHeader(bytes: Uint8Array): SwfHeaderCheck {
  if (bytes.length < 8) {
    return { valid: false, error: 'INVALID SWF: FILE TOO SMALL (< 8 BYTES).' };
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const isSig =
    (b0 === 0x46 || b0 === 0x43 || b0 === 0x5a) && // 'F', 'C', 'Z'
    b1 === 0x57 && // 'W'
    b2 === 0x53;   // 'S'

  if (!isSig) {
    return { valid: false, error: 'INVALID SWF: MISSING FWS/CWS/ZWS HEADER.' };
  }
  const version = bytes[3];
  if (version === 0) {
    return { valid: false, error: 'INVALID SWF: UNSUPPORTED VERSION 0.' };
  }
  const compression = String.fromCharCode(b0, b1, b2) as 'FWS' | 'CWS' | 'ZWS';
  return { valid: true, compression, version };
}

/**
 * Cleans up an SWF filename for library/portal display:
 * - Strips .swf extension
 * - Replaces underscores & hyphens with spaces
 * - Removes (...) and [...] tags
 * - Collapses extra whitespace
 */
export function cleanSwfDisplayName(fileName: string): string {
  const noExt = fileName.replace(/\.swf$/i, '');
  const withSpaces = noExt.replace(/[_-]+/g, ' ');
  const stripped = withSpaces
    .replace(/\s*(\([^)]*\)|\[[^\]]*\])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length > 0) {
    return stripped;
  }
  return withSpaces.replace(/\s+/g, ' ').trim() || noExt || 'UNTITLED SWF';
}

export function formatSizeKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function extractFolderTag(relativePath: string): string {
  const parts = relativePath.split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  return parts[0].toUpperCase();
}

/**
 * Sorts SWF entries with Favorites first (starred), then alphabetically.
 */
export function sortSwfEntries(
  entries: readonly SwfEntry[],
  favorites: ReadonlySet<string>
): SwfEntry[] {
  return [...entries].sort((a, b) => {
    const aFav = favorites.has(a.key);
    const bFav = favorites.has(b.key);
    if (aFav !== bFav) {
      return aFav ? -1 : 1;
    }
    const cmp = a.displayName.localeCompare(b.displayName, undefined, {
      sensitivity: 'base',
      numeric: true,
    });
    if (cmp !== 0) return cmp;
    return a.rawFileName.localeCompare(b.rawFileName, undefined, {
      sensitivity: 'base',
      numeric: true,
    });
  });
}

/**
 * Jumps to the next SWF entry in the list starting with `prefixChar` (wrapping).
 */
export function findNextSwfByPrefix(
  entries: readonly SwfEntry[],
  currentIndex: number,
  prefixChar: string
): number {
  if (entries.length === 0) return -1;
  const target = prefixChar.toLowerCase();
  if (!/^[a-z0-9]$/.test(target)) return -1;

  for (let step = 1; step <= entries.length; step++) {
    const idx = (currentIndex + step + entries.length) % entries.length;
    const first = entries[idx].displayName.trimStart().charAt(0).toLowerCase();
    if (first === target) {
      return idx;
    }
  }
  return -1;
}

export function loadFlashFavorites(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set<string>();
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set<string>(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore storage errors in sandboxed contexts
  }
  return new Set<string>();
}

export function saveFlashFavorites(favorites: ReadonlySet<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...favorites]));
  } catch {
    // Ignore storage errors in sandboxed contexts
  }
}

export function loadRecentGames(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function saveRecentGames(keys: readonly string[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(keys.slice(0, MAX_RECENT_ITEMS)));
  } catch {
    // Ignore storage errors
  }
}

export function pushRecentGame(recent: readonly string[], key: string): string[] {
  const next = [key, ...recent.filter((k) => k !== key)].slice(0, MAX_RECENT_ITEMS);
  saveRecentGames(next);
  return next;
}
