import { cleanRomDisplayName, type RomEntry } from './romLibrary';

/**
 * ============================================================================
 * NES PLAYER — FOLDER SCANNING & INDEXEDDB HANDLE PERSISTENCE
 * Keeps all file handles lazy (bytes are only read when launching a ROM).
 * ============================================================================
 */

export interface StoredFolderInfo {
  name: string;
  handle: FileSystemDirectoryHandle;
}

interface DirectoryHandleWithPerms extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

const IDB_NAME = 'nes_player_library_db';
const IDB_STORE = 'folders';
const IDB_KEY = 'lastFolder';
const MAX_SCAN_DEPTH = 3;

function openFolderDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLastFolderHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openFolderDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ name: handle.name, handle }, IDB_KEY);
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

export async function loadLastFolderHandle(): Promise<StoredFolderInfo | null> {
  const db = await openFolderDb();
  if (!db) return null;
  return new Promise<StoredFolderInfo | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as StoredFolderInfo | undefined;
        if (val && val.handle && typeof val.name === 'string') {
          resolve(val);
        } else {
          resolve(null);
        }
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
}

export async function requestDirectoryPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const h = handle as DirectoryHandleWithPerms;
    if (typeof h.queryPermission === 'function') {
      const state = await h.queryPermission({ mode: 'read' });
      if (state === 'granted') return true;
    }
    if (typeof h.requestPermission === 'function') {
      const state = await h.requestPermission({ mode: 'read' });
      return state === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Recursively collects .nes files from a FileSystemDirectoryHandle up to maxDepth (default 3)
 * without reading file bytes into memory.
 */
export async function scanDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  maxDepth = MAX_SCAN_DEPTH
): Promise<RomEntry[]> {
  const results: RomEntry[] = [];

  const walk = async (dir: FileSystemDirectoryHandle, prefix: string, depth: number): Promise<void> => {
    const iterable = (dir as DirectoryHandleWithPerms).entries?.();
    if (!iterable) return;

    for await (const [name, entry] of iterable) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'file') {
        if (/\.nes$/i.test(name)) {
          const fh = entry as FileSystemFileHandle;
          results.push({
            key: rel,
            rawFileName: name,
            displayName: cleanRomDisplayName(name),
            relativePath: rel,
            getFile: () => fh.getFile(),
          });
        }
      } else if (entry.kind === 'directory' && depth < maxDepth) {
        await walk(entry as FileSystemDirectoryHandle, rel, depth + 1);
      }
    }
  };

  await walk(rootHandle, '', 0);
  return results;
}

/**
 * Builds lazy RomEntry descriptors from a FileList (fallback <input webkitdirectory> or file drop),
 * filtering strictly for .nes files within maxDepth.
 */
export function entriesFromFileList(
  files: FileList | File[],
  maxDepth = MAX_SCAN_DEPTH
): { folderName: string; entries: RomEntry[] } {
  const entries: RomEntry[] = [];
  let folderName = '';

  const list = Array.from(files);
  for (const file of list) {
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (!folderName && rel.includes('/')) {
      folderName = rel.split('/')[0] || '';
    }
    const slashCount = rel.split('/').length - 1;
    // Note: webkitRelativePath starts with `<rootFolder>/...`, so depth inside root is slashCount - 1
    const depth = rel.includes('/') ? Math.max(0, slashCount - 1) : 0;
    if (depth > maxDepth) continue;

    if (/\.nes$/i.test(file.name)) {
      entries.push({
        key: rel,
        rawFileName: file.name,
        displayName: cleanRomDisplayName(file.name),
        relativePath: rel,
        getFile: () => Promise.resolve(file),
      });
    }
  }

  return {
    folderName: folderName || 'ROM FOLDER',
    entries,
  };
}

interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
}

interface WebkitFileEntry extends WebkitEntry {
  file: (success: (f: File) => void, error?: (err: unknown) => void) => void;
}

interface WebkitDirectoryReader {
  readEntries: (
    success: (entries: WebkitEntry[]) => void,
    error?: (err: unknown) => void
  ) => void;
}

interface WebkitDirectoryEntry extends WebkitEntry {
  createReader: () => WebkitDirectoryReader;
}

function readAllDirectoryEntries(reader: WebkitDirectoryReader): Promise<WebkitEntry[]> {
  return new Promise((resolve) => {
    const all: WebkitEntry[] = [];
    const nextBatch = (): void => {
      try {
        reader.readEntries(
          (batch) => {
            if (!batch || batch.length === 0) {
              resolve(all);
              return;
            }
            all.push(...batch);
            nextBatch();
          },
          () => resolve(all)
        );
      } catch {
        resolve(all);
      }
    };
    nextBatch();
  });
}

/**
 * Scans dragged DataTransfer items using webkitGetAsEntry() so dropped folders
 * are traversed recursively up to maxDepth (3) without reading file bytes upfront.
 */
export async function scanDataTransferItems(
  items: DataTransferItemList | undefined,
  fallbackFiles: FileList | undefined,
  maxDepth = MAX_SCAN_DEPTH
): Promise<{ folderName: string; isFolderOrMulti: boolean; entries: RomEntry[] }> {
  const entries: RomEntry[] = [];
  let folderName = '';
  let sawDirectory = false;

  if (items && items.length > 0) {
    const rootEntries: WebkitEntry[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as DataTransferItem & { webkitGetAsEntry?: () => WebkitEntry | null };
      if (item.kind !== 'file') continue;
      const entry = item.webkitGetAsEntry?.();
      if (entry) rootEntries.push(entry);
    }

    if (rootEntries.length > 0) {
      const walkEntry = async (entry: WebkitEntry, prefix: string, depth: number): Promise<void> => {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isFile) {
          if (/\.nes$/i.test(entry.name)) {
            const fileEntry = entry as WebkitFileEntry;
            entries.push({
              key: rel,
              rawFileName: entry.name,
              displayName: cleanRomDisplayName(entry.name),
              relativePath: rel,
              getFile: () =>
                new Promise<File>((resolve, reject) => {
                  fileEntry.file(resolve, reject);
                }),
            });
          }
        } else if (entry.isDirectory && depth <= maxDepth) {
          const dirEntry = entry as WebkitDirectoryEntry;
          const children = await readAllDirectoryEntries(dirEntry.createReader());
          for (const child of children) {
            await walkEntry(child, rel, depth + 1);
          }
        }
      };

      for (const root of rootEntries) {
        if (root.isDirectory) {
          sawDirectory = true;
          folderName = folderName ? 'DROPPED ROMS' : root.name || 'DROPPED FOLDER';
          await walkEntry(root, '', 0);
        } else if (root.isFile) {
          await walkEntry(root, '', 0);
        }
      }

      return {
        folderName: folderName || 'DROPPED ROMS',
        isFolderOrMulti: sawDirectory || entries.length > 1,
        entries,
      };
    }
  }

  if (fallbackFiles && fallbackFiles.length > 0) {
    const parsed = entriesFromFileList(fallbackFiles, maxDepth);
    return {
      folderName: parsed.folderName,
      isFolderOrMulti: parsed.entries.length > 1,
      entries: parsed.entries,
    };
  }

  return { folderName: 'DROPPED ROMS', isFolderOrMulti: false, entries: [] };
}
