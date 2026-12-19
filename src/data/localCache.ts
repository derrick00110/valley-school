// 本地缓存：打开页面先显示上次数据，后台再拉最新。
// 小集合走 localStorage（可同步读出），课时/排课等大集合走 IndexedDB。

const PREFIX = 'valley_cache_v1:';
const DB_NAME = 'valley-school-cache';
const STORE_NAME = 'kv';
const LOCAL_SOFT_LIMIT = 350_000;

function storageKey(key: string): string {
  return PREFIX + key;
}

export function readLocalCacheSync<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(storageKey(key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: T };
    return parsed && 'v' in parsed ? (parsed.v as T) : null;
  } catch {
    return null;
  }
}

export function writeLocalCacheSync(key: string, value: unknown): boolean {
  try {
    const raw = JSON.stringify({ t: Date.now(), v: value });
    if (raw.length > LOCAL_SOFT_LIMIT) return false;
    localStorage.setItem(storageKey(key), raw);
    return true;
  } catch {
    return false;
  }
}

export function removeLocalCacheSync(key: string): void {
  try { localStorage.removeItem(storageKey(key)); } catch { /* ignore */ }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('indexedDB open failed'));
  });
}

export async function readCache<T>(key: string): Promise<T | null> {
  const sync = readLocalCacheSync<T>(key);
  if (sync != null) return sync;
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(storageKey(key));
      req.onsuccess = () => {
        const row = req.result as { v?: T } | undefined;
        resolve(row && 'v' in row ? (row.v as T) : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function writeCache(key: string, value: unknown): Promise<void> {
  if (writeLocalCacheSync(key, value)) {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(storageKey(key));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch { /* ignore */ }
    return;
  }
  removeLocalCacheSync(key);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ t: Date.now(), v: value }, storageKey(key));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore quota / private mode */ }
}

export async function invalidateCache(keys: string[]): Promise<void> {
  for (const key of keys) removeLocalCacheSync(key);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      for (const key of keys) tx.objectStore(STORE_NAME).delete(storageKey(key));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* ignore */ }
}

export function storeCacheKeys(storeId: string): string[] {
  return [
    `students:${storeId}`,
    `enrollments:${storeId}`,
    `lessons-current:${storeId}`,
    `lessons-full:${storeId}`,
    `schedules-current:${storeId}`,
    `schedules-full:${storeId}`,
    `leaves:${storeId}`,
  ];
}

export async function invalidateStoreCache(storeId: string): Promise<void> {
  await invalidateCache(storeCacheKeys(storeId));
}

export async function invalidatePayrollCache(): Promise<void> {
  await invalidateCache(['adjustments', 'teachers']);
}
