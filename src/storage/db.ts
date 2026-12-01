/**
 * Each signed-in Google account keeps its own flights, scan settings and history on the device, so
 * signing out (or a second person signing in) never shows someone else's data. Data saved without
 * an account (guest use, or by older versions) lives under the plain key names.
 */
const USER_KEYS = {
  FLIGHTS: 'aerolog_s24_flights_v1',
  ACCOUNTS: 'aerolog_s24_accounts_v1',
  KEYWORDS: 'aerolog_s24_scan_keywords_v1',
  PASSENGER_FILTER: 'aerolog_s24_passenger_filter_v1',
  SEEDED: 'aerolog_s24_seeded_v1',
  DISMISSED_DUPLICATES: 'aerolog_s24_dismissed_dups_v1',
  AIRPORT_CORRECTIONS: 'aerolog_s24_airport_corrections_v1',
  GMAIL_CHOICE: 'aerolog_gmail_choice_v1'
} as const;

/** Signed-in profile (no tokens) and the "use without an account" choice. Device-wide. */
export const SESSION_KEY = 'aerolog_session_v1';
export const GUEST_KEY = 'aerolog_guest_v1';
/** Older versions asked every user for their own OAuth client ID; it is no longer used. */
export const LEGACY_CLIENT_ID_KEY = 'aerolog_s24_google_client_id';

const SUB_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function accountNamespace(sub: string | null | undefined): string {
  return sub && SUB_RE.test(sub) ? `u_${sub}:` : '';
}

function readSessionSub(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as { sub?: unknown } | null;
    return s && typeof s.sub === 'string' ? s.sub : '';
  } catch {
    return '';
  }
}

let namespace = accountNamespace(readSessionSub());

/** Switches every per-account key to the given account (null = guest / no account). */
export function setStorageAccount(sub: string | null): void {
  namespace = accountNamespace(sub);
}

export function currentStorageNamespace(): string {
  return namespace;
}

export const STORAGE_KEYS = {
  get FLIGHTS() {
    return namespace + USER_KEYS.FLIGHTS;
  },
  get ACCOUNTS() {
    return namespace + USER_KEYS.ACCOUNTS;
  },
  get KEYWORDS() {
    return namespace + USER_KEYS.KEYWORDS;
  },
  get PASSENGER_FILTER() {
    return namespace + USER_KEYS.PASSENGER_FILTER;
  },
  get SEEDED() {
    return namespace + USER_KEYS.SEEDED;
  },
  get DISMISSED_DUPLICATES() {
    return namespace + USER_KEYS.DISMISSED_DUPLICATES;
  },
  get AIRPORT_CORRECTIONS() {
    return namespace + USER_KEYS.AIRPORT_CORRECTIONS;
  },
  /** This account's answer to "scan Gmail for flights?" on this device. */
  get GMAIL_CHOICE() {
    return namespace + USER_KEYS.GMAIL_CHOICE;
  },
  OURAIRPORTS_CACHE: 'ourairports_v2',
  OPENFLIGHTS_CATALOG_CACHE: 'openflights_catalog_v1'
};

export const PER_ACCOUNT_KEYS: readonly string[] = Object.values(USER_KEYS);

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

  async delete(store: StoreName, key: string): Promise<void> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  },

  /** Deletes every entry whose key matches, in one cursor pass. */
  async deleteWhere(store: StoreName, match: (key: string) => boolean): Promise<void> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        const req = tx.objectStore(store).openKeyCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          if (match(String(cursor.key))) tx.objectStore(store).delete(cursor.key);
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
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

function removeLocal(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** Flights from both lists, the account's own copy winning when the same flight is in both. */
export function mergeFlightLists<T extends { id: string }>(accountFlights: T[], deviceFlights: T[]): T[] {
  const ids = new Set(accountFlights.map((f) => f.id));
  return [...accountFlights, ...deviceFlights.filter((f) => f && typeof f.id === 'string' && !ids.has(f.id))];
}

async function readBoth(key: string): Promise<unknown> {
  const local = readLocalJson<unknown>(key);
  if (local !== null) return local;
  return AeroDB.get('kv', key);
}

/**
 * Sign-up / sign-in on a device that already has data saved without an account (guest use, or an
 * older version of the app): that data becomes the account's, so nothing is lost by signing up.
 * If the account already has data here, the guest flights are added to it and its settings kept.
 */
export async function adoptDeviceDataInto(sub: string): Promise<{ moved: boolean; flights: number }> {
  const target = accountNamespace(sub);
  if (!target) return { moved: false, flights: 0 };
  const deviceFlights = await readBoth(USER_KEYS.FLIGHTS);
  const deviceHasData =
    (Array.isArray(deviceFlights) && deviceFlights.length > 0) ||
    PER_ACCOUNT_KEYS.some((k) => k !== USER_KEYS.FLIGHTS && k !== USER_KEYS.SEEDED && readLocalString(k) !== '');
  if (!deviceHasData) return { moved: false, flights: 0 };

  const accountFlights = await readBoth(target + USER_KEYS.FLIGHTS);
  const accountHasData = Array.isArray(accountFlights);
  for (const key of PER_ACCOUNT_KEYS) {
    const value =
      key === USER_KEYS.FLIGHTS
        ? mergeFlightLists(
            (Array.isArray(accountFlights) ? accountFlights : []) as Array<{ id: string }>,
            (Array.isArray(deviceFlights) ? deviceFlights : []) as Array<{ id: string }>
          )
        : accountHasData
          ? await readBoth(target + key)
          : await readBoth(key);
    if (value !== null && value !== undefined) {
      if (typeof value === 'string') writeLocalString(target + key, value);
      else writeLocalJson(target + key, value);
      await AeroDB.set('kv', target + key, value);
    }
    removeLocal(key);
    await AeroDB.delete('kv', key);
  }
  return { moved: true, flights: Array.isArray(deviceFlights) ? deviceFlights.length : 0 };
}

/** Deletes everything this device holds for one account (used by "sign out and erase"). */
export async function eraseAccountData(sub: string, scannedEmails: string[] = []): Promise<void> {
  const ns = accountNamespace(sub);
  if (!ns) return;
  for (const key of PER_ACCOUNT_KEYS) {
    removeLocal(ns + key);
    await AeroDB.delete('kv', ns + key);
  }
  const emails = scannedEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean);
  if (emails.length) {
    // scan cache keys look like "v12:pdf:someone@gmail.com:<message id>"
    await AeroDB.deleteWhere('scannedMsgs', (key) => emails.some((e) => key.includes(`:${e}:`)));
  }
}

/** Removes the per-user OAuth client ID older versions asked for. */
export function removeLegacyClientId(): void {
  removeLocal(LEGACY_CLIENT_ID_KEY);
  void AeroDB.delete('kv', LEGACY_CLIENT_ID_KEY);
}
