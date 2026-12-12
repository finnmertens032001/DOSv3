import { MAX_SCAN_DEPTH } from './constants';
import { cleanSwfDisplayName, extractFolderTag, type SwfEntry } from './swfLibrary';

/**
 * ============================================================================
 * FLASH PLAYER — FOLDER SCANNING, INDEXEDDB RECALL & THUMBNAIL CACHE
 * Scans subfolders recursively up to depth 4 lazily (metadata only: name and
 * byte size) without loading SWF file contents until launch.
 * ============================================================================
 */

export interface StoredFlashFolderInfo {
  name: string;
  handle: FileSystemDirectoryHandle;
}

interface DirectoryHandleWithPerms extends FileSystemDirectoryHandle {
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

const IDB_NAME = 'flash_player_library_db';
const IDB_VERSION = 1;
const STORE_FOLDERS = 'folders';
const STORE_THUMBS = 'thumbnails';
const LAST_FOLDER_KEY = 'lastFolder';

function openFlashDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
          db.createObjectStore(STORE_FOLDERS);
        }
        if (!db.objectStoreNames.contains(STORE_THUMBS)) {
          db.createObjectStore(STORE_THUMBS);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLastFlashFolderHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openFlashDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readwrite');
      tx.objectStore(STORE_FOLDERS).put({ name: handle.name, handle }, LAST_FOLDER_KEY);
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

export async function loadLastFlashFolderHandle(): Promise<StoredFlashFolderInfo | null> {
  const db = await openFlashDb();
  if (!db) return null;
  return new Promise<StoredFlashFolderInfo | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_FOLDERS, 'readonly');
      const req = tx.objectStore(STORE_FOLDERS).get(LAST_FOLDER_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as StoredFlashFolderInfo | undefined;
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

export async function saveCachedThumbnail(key: string, dataUrl: string): Promise<void> {
  const db = await openFlashDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_THUMBS, 'readwrite');
      tx.objectStore(STORE_THUMBS).put(dataUrl, key);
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

export async function loadAllCachedThumbnails(): Promise<Record<string, string>> {
  const db = await openFlashDb();
  if (!db) return {};
  return new Promise<Record<string, string>>((resolve) => {
    try {
      const tx = db.transaction(STORE_THUMBS, 'readonly');
      const store = tx.objectStore(STORE_THUMBS);
      const out: Record<string, string> = {};
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          if (typeof cursor.key === 'string' && typeof cursor.value === 'string') {
            out[cursor.key] = cursor.value;
          }
          cursor.continue();
        } else {
          db.close();
          resolve(out);
        }
      };
      cursorReq.onerror = () => {
        db.close();
        resolve(out);
      };
    } catch {
      db.close();
      resolve({});
    }
  });
}

export async function requestFlashDirectoryPermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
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
 * Recursively collects .swf metadata (name & byte size) up to maxDepth (default 4)
 * without reading SWF file contents into memory.
 */
export async function scanSwfDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle,
  maxDepth = MAX_SCAN_DEPTH
): Promise<SwfEntry[]> {
  const results: SwfEntry[] = [];

  const walk = async (
    dir: FileSystemDirectoryHandle,
    prefix: string,
    depth: number
  ): Promise<void> => {
    const iterable = (dir as DirectoryHandleWithPerms).entries?.();
    if (!iterable) return;

    for await (const [name, entry] of iterable) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'file') {
        if (/\.swf$/i.test(name)) {
          const fh = entry as FileSystemFileHandle;
          let sizeBytes = 0;
          try {
            // getFile() exposes lazy File metadata (size) without loading bytes
            const metaFile = await fh.getFile();
            sizeBytes = metaFile.size;
          } catch {
            sizeBytes = 0;
          }
          results.push({
            key: rel,
            rawFileName: name,
            displayName: cleanSwfDisplayName(name),
            sizeBytes,
            sizeKb: sizeBytes > 0 ? Math.max(1, Math.round(sizeBytes / 1024)) : 0,
            folderTag: extractFolderTag(rel),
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
 * Builds lazy SwfEntry descriptors from a FileList (<input webkitdirectory> or file drop),
 * filtering strictly for .swf files within maxDepth.
 */
export function swfEntriesFromFileList(
  files: FileList | File[],
  maxDepth = MAX_SCAN_DEPTH
): { folderName: string; entries: SwfEntry[] } {
  const entries: SwfEntry[] = [];
  let folderName = '';

  const list = Array.from(files);
  for (const file of list) {
    const rawRel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    let rel = rawRel;
    if (rawRel.includes('/')) {
      const parts = rawRel.split('/');
      if (!folderName) folderName = parts[0] || '';
      rel = parts.slice(1).join('/') || file.name;
    }
    const depth = rel.includes('/') ? rel.split('/').length - 1 : 0;
    if (depth > maxDepth) continue;

    if (/\.swf$/i.test(file.name)) {
      entries.push({
        key: rel,
        rawFileName: file.name,
        displayName: cleanSwfDisplayName(file.name),
        sizeBytes: file.size,
        sizeKb: file.size > 0 ? Math.max(1, Math.round(file.size / 1024)) : 0,
        folderTag: extractFolderTag(rel),
        relativePath: rel,
        getFile: () => Promise.resolve(file),
      });
    }
  }

  return {
    folderName: folderName || 'FLASH ARCADE',
    entries,
  };
}

interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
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

function getWebkitFileMeta(fileEntry: WebkitFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    try {
      fileEntry.file(
        (f) => resolve(f),
        () => resolve(null)
      );
    } catch {
      resolve(null);
    }
  });
}

/**
 * Scans dragged DataTransfer items recursively up to maxDepth (4).
 */
export async function scanSwfDataTransferItems(
  items: DataTransferItemList | undefined,
  fallbackFiles: FileList | undefined,
  maxDepth = MAX_SCAN_DEPTH
): Promise<{ folderName: string; isFolderOrMulti: boolean; entries: SwfEntry[] }> {
  const entries: SwfEntry[] = [];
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
      const walkEntry = async (
        entry: WebkitEntry,
        prefix: string,
        depth: number
      ): Promise<void> => {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isFile) {
          if (/\.swf$/i.test(entry.name)) {
            const fileEntry = entry as WebkitFileEntry;
            const metaFile = await getWebkitFileMeta(fileEntry);
            const sizeBytes = metaFile?.size ?? 0;
            entries.push({
              key: rel,
              rawFileName: entry.name,
              displayName: cleanSwfDisplayName(entry.name),
              sizeBytes,
              sizeKb: sizeBytes > 0 ? Math.max(1, Math.round(sizeBytes / 1024)) : 0,
              folderTag: extractFolderTag(rel),
              relativePath: rel,
              getFile: () =>
                new Promise<File>((resolve, reject) => {
                  fileEntry.file(resolve, reject);
                }),
            });
          }
        } else if (entry.isDirectory && depth < maxDepth) {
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
          folderName = folderName ? 'DROPPED FLASH GAMES' : root.name || 'DROPPED FOLDER';
          const dirEntry = root as WebkitDirectoryEntry;
          const children = await readAllDirectoryEntries(dirEntry.createReader());
          for (const child of children) {
            await walkEntry(child, '', 0);
          }
        } else if (root.isFile) {
          await walkEntry(root, '', 0);
        }
      }

      return {
        folderName: folderName || 'DROPPED FLASH GAMES',
        isFolderOrMulti: sawDirectory || entries.length > 1,
        entries,
      };
    }
  }

  if (fallbackFiles && fallbackFiles.length > 0) {
    const parsed = swfEntriesFromFileList(fallbackFiles, maxDepth);
    return {
      folderName: parsed.folderName,
      isFolderOrMulti: parsed.entries.length > 1,
      entries: parsed.entries,
    };
  }

  return { folderName: 'DROPPED FLASH GAMES', isFolderOrMulti: false, entries: [] };
}
