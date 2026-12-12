import { StoredAssetRecord, StyleAnchorState } from './types';

const DB_NAME = 'tiny-metropolis-asset-studio';
const DB_VERSION = 1;
const STORE_ASSETS = 'assets';
const STORE_META = 'meta';
const STYLE_ANCHOR_KEY = 'style-anchor';

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function loadStyleAnchorState(): Promise<StyleAnchorState> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(STYLE_ANCHOR_KEY);
    req.onsuccess = () => {
      db.close();
      const val = req.result as StyleAnchorState | undefined;
      resolve(val ?? { candidates: [], selectedIndex: null });
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveStyleAnchorState(state: StyleAnchorState): Promise<void> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put(state, STYLE_ANCHOR_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadAllAssetRecords(): Promise<Record<string, StoredAssetRecord>> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ASSETS, 'readonly');
    const req = tx.objectStore(STORE_ASSETS).getAll();
    req.onsuccess = () => {
      db.close();
      const map: Record<string, StoredAssetRecord> = {};
      for (const rec of (req.result as StoredAssetRecord[]) || []) {
        map[rec.id] = rec;
      }
      resolve(map);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveAssetRecord(record: StoredAssetRecord): Promise<void> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ASSETS, 'readwrite');
    tx.objectStore(STORE_ASSETS).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function clearAllStudioData(): Promise<void> {
  const db = await openStudioDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_ASSETS, STORE_META], 'readwrite');
    tx.objectStore(STORE_ASSETS).clear();
    tx.objectStore(STORE_META).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
