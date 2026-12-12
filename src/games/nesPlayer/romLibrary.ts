/**
 * ============================================================================
 * NES PLAYER — ROM LIBRARY, DISPLAY NAME CLEANUP, SORTING & FAVORITES
 * Pure, DOM-free logic except safe localStorage try/catch wrappers.
 * ============================================================================
 */

export interface RomEntry {
  key: string;
  rawFileName: string;
  displayName: string;
  relativePath: string;
  getFile: () => Promise<File>;
}

const FAVORITES_STORAGE_KEY = 'nes_player_favorites_v1';

/**
 * Cleans up an NES ROM filename for DOS library display:
 * - Removes .nes extension
 * - Replaces underscores with spaces
 * - Strips tags inside (...) and [...] such as (USA) or [!]
 * - Collapses extra whitespace (display-only; underlying filename stays intact)
 */
export function cleanRomDisplayName(fileName: string): string {
  const noExt = fileName.replace(/\.nes$/i, '');
  const withSpaces = noExt.replace(/_/g, ' ');
  const stripped = withSpaces
    .replace(/\s*(\([^)]*\)|\[[^\]]*\])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length > 0) {
    return stripped;
  }
  return withSpaces.replace(/\s+/g, ' ').trim() || noExt || 'UNTITLED ROM';
}

/**
 * Sorts ROM entries with Favorites first (starred), then alphabetically by displayName.
 */
export function sortRomEntries(
  entries: readonly RomEntry[],
  favorites: ReadonlySet<string>
): RomEntry[] {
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
 * Jumps to the next game in the list starting with `prefixChar` (wrapping around).
 * Returns the matched index, or -1 if no match exists.
 */
export function findNextRomByPrefix(
  entries: readonly RomEntry[],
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

export function loadFavorites(): Set<string> {
  try {
    if (typeof localStorage === 'undefined') return new Set<string>();
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set<string>(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Gracefully ignore unavailable/blocked localStorage
  }
  return new Set<string>();
}

export function saveFavorites(favorites: ReadonlySet<string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...favorites]));
  } catch {
    // Gracefully ignore unavailable/blocked localStorage
  }
}
