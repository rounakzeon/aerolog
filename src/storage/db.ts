export const STORAGE_KEYS = {
  FLIGHTS: 'aerolog_s24_flights_v1',
  ACCOUNTS: 'aerolog_s24_accounts_v1',
  CLIENT_ID: 'aerolog_s24_google_client_id',
  KEYWORDS: 'aerolog_s24_scan_keywords_v1',
  PASSENGER_FILTER: 'aerolog_s24_passenger_filter_v1',
  SEEDED: 'aerolog_s24_seeded_v1',
  DISMISSED_DUPLICATES: 'aerolog_s24_dismissed_dups_v1',
  AIRPORT_CORRECTIONS: 'aerolog_s24_airport_corrections_v1',
  OURAIRPORTS_CACHE: 'ourairports_v2',
  OPENFLIGHTS_CATALOG_CACHE: 'openflights_catalog_v1'
} as const;

export type StoreName = 'kv' | 'scannedMsgs';

export const AeroDB = {
  dbPromise: null as Promise<IDBDatabase> | null,

  open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
          reject(new Error('IndexedDB unavailable'));
          return;
        }
        const req = indexedDB.open('AeroLogDB', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
          if (!db.objectStoreNames.contains('scannedMsgs')) db.createObjectStore('scannedMsgs');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.dbPromise;
  },

  async get<T = unknown>(store: StoreName, key: string): Promise<T | undefined> {
    try {
      const db = await this.open();
      return await new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return undefined;
    }
  },

  async set(store: StoreName, key: string, val: unknown): Promise<void> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore IndexedDB quota/private-mode errors
    }
  },

  /** Reads every entry whose key starts with `prefix` in a single cursor pass. */
  async getAllWithPrefix<T = unknown>(store: StoreName, prefix: string): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const req = tx.objectStore(store).openCursor(IDBKeyRange.bound(prefix, `${prefix}￿`));
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return resolve();
          out.set(String(cursor.key), cursor.value as T);
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      // unreadable cache: the scan simply downloads everything again
    }
    return out;
  },

  async clearStore(store: StoreName): Promise<void> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }
};

export function readLocalJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeLocalJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

export function readLocalString(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

export function writeLocalString(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}
