import { createVault, isSealedBox, type KeyStore, type Vault } from './vault';

/**
 * Each signed-in Google account keeps its own flights, scan settings and history on the device, so
 * signing out (or a second person signing in) never shows someone else's data. Data saved without
 * an account (guest use, or by older versions) lives under the plain key names.
 *
 * The values are encrypted with the device vault (see vault.ts) and stored in IndexedDB under
 * `<key>#sealed`. Older versions kept them in plain text under `<key>` in both localStorage and
 * IndexedDB; the first load seals them and removes the plain copies. Sealed values use their own key
 * names so an older copy of the app still open in another tab never mistakes them for "no data" and
 * writes over them.
 */
const USER_KEYS = {
  FLIGHTS: 'aerolog_s24_flights_v1',
  ACCOUNTS: 'aerolog_s24_accounts_v1',
  KEYWORDS: 'aerolog_s24_scan_keywords_v1',
  PASSENGER_FILTER: 'aerolog_s24_passenger_filter_v1',
  SEEDED: 'aerolog_s24_seeded_v1',
  DISMISSED_DUPLICATES: 'aerolog_s24_dismissed_dups_v1',
  AIRPORT_CORRECTIONS: 'aerolog_s24_airport_corrections_v1',
  GMAIL_CHOICE: 'aerolog_gmail_choice_v1',
  /** The account's own Google key for Gmail (a public OAuth Client ID, never a secret). */
  GMAIL_KEY: 'aerolog_gmail_own_client_id_v1'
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
  /** This account's own Google key for Gmail scanning, if it set one up (see gmailAccess.ts). */
  get GMAIL_KEY() {
    return namespace + USER_KEYS.GMAIL_KEY;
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

  /** True once the value is stored; false if IndexedDB refused it (quota, private mode…). */
  async set(store: StoreName, key: string, val: unknown): Promise<boolean> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  },

  /** Stores the value only if the key is free; an existing value is kept. */
  async add(store: StoreName, key: string, val: unknown): Promise<void> {
    try {
      const db = await this.open();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(store, 'readwrite');
        const req = tx.objectStore(store).add(val, key);
        // the key is taken: keep what's there and let the transaction finish normally
        req.onerror = (ev) => ev.preventDefault();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {
      // IndexedDB unavailable: the vault reads no key back and stays off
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

// ---------------------------------------------------------------- encrypted user data

/** Where the device key is kept: StubAtlas's own IndexedDB, next to the data it protects. */
export const DEVICE_KEY_NAME = 'aerolog_device_key_v1';

const deviceKeyStore: KeyStore = {
  load: () => AeroDB.get('kv', DEVICE_KEY_NAME),
  addIfAbsent: (key) => AeroDB.add('kv', DEVICE_KEY_NAME, key)
};

let vaultPromise: Promise<Vault | null> | null = null;

/** This browser's vault, or null where a key can't be kept (no IndexedDB or Web Crypto). */
export function getDeviceVault(): Promise<Vault | null> {
  if (!vaultPromise) vaultPromise = createVault(deviceKeyStore, globalThis.crypto?.subtle);
  return vaultPromise;
}

/** Tests only: forget the vault so the next call builds it again. */
export function resetDeviceVaultForTests(): void {
  vaultPromise = null;
}

export function sealedStorageKey(key: string): string {
  return `${key}#sealed`;
}

/** Strings read synchronously at sign-in; they hold no personal data and stay in localStorage. */
const PLAIN_FLAG_KEYS: readonly string[] = [USER_KEYS.SEEDED, USER_KEYS.GMAIL_CHOICE];

const writeQueues = new Map<string, Promise<void>>();

function queued(key: string, job: () => Promise<void>): Promise<void> {
  const next = (writeQueues.get(key) || Promise.resolve()).then(job).catch(() => undefined);
  writeQueues.set(key, next);
  return next;
}

async function writeUserValue(key: string, value: unknown): Promise<void> {
  const vault = await getDeviceVault();
  if (!vault) {
    // no encryption on this browser: keep it as older versions did (never over a sealed value,
    // which lives under its own key)
    writeLocalJson(key, value);
    return;
  }
  if (await AeroDB.set('kv', sealedStorageKey(key), await vault.seal(value))) {
    removeLocal(key);
    await AeroDB.delete('kv', key);
  } else {
    // IndexedDB refused the write (e.g. storage full): a plain copy beats losing the change. The
    // older sealed value would win over it on the next load, so it goes (deleting frees space).
    writeLocalJson(key, value);
    await AeroDB.delete('kv', sealedStorageKey(key));
  }
}

/** Saves one per-account value (flights, settings…): sealed where possible. Writes to a key land in call order. */
export function saveUserValue(key: string, value: unknown): Promise<void> {
  return queued(key, () => writeUserValue(key, value));
}

/**
 * A plain copy found beside a sealed value was written after it: by a tab still running a version
 * from before encryption, or by a session that couldn't encrypt (which may have started from an
 * empty log). Letting it replace the sealed value could wipe the log, so the sealed value stays the
 * record; for the flight log, flights that only the plain copy has are added to it, so a flight
 * logged in such a tab isn't lost. Returns the sealed value unchanged when there is nothing to add.
 */
export function mergeStaleCopy(key: string, sealed: unknown, plain: unknown): unknown {
  if (!key.endsWith(USER_KEYS.FLIGHTS) || !Array.isArray(sealed) || !Array.isArray(plain)) return sealed;
  const idOf = (f: unknown) => (f && typeof f === 'object' ? (f as { id?: unknown }).id : undefined);
  const known = new Set(sealed.map(idOf).filter((id) => typeof id === 'string'));
  const added = plain.filter((f) => {
    const id = idOf(f);
    return typeof id === 'string' && !known.has(id);
  });
  return added.length ? [...sealed, ...added] : sealed;
}

/**
 * Reads one per-account value. A sealed value is the record; plain copies beside it (left by an
 * older version, or by a session that couldn't encrypt) are dropped, after any flights only they
 * have are added to the log (mergeStaleCopy). Plain data from older versions
 * is sealed on this first read, then its plain copies are removed.
 */
export async function loadUserValue<T = unknown>(key: string): Promise<T | null> {
  await writeQueues.get(key);
  const vault = await getDeviceVault();
  const local = readLocalJson<unknown>(key);
  if (!vault) {
    if (local !== null) return local as T;
    const plain = await AeroDB.get('kv', key);
    return plain === undefined || plain === null ? null : (plain as T);
  }
  const sealed = await AeroDB.get('kv', sealedStorageKey(key));
  if (isSealedBox(sealed)) {
    const opened = await vault.open<T>(sealed).then(
      (value) => ({ value }),
      () => null // sealed under a key this browser no longer has: fall back to any plain copy below
    );
    if (opened) {
      const stale = local !== null ? local : ((await AeroDB.get('kv', key)) ?? null);
      const merged = stale === null ? opened.value : (mergeStaleCopy(key, opened.value, stale) as T);
      if (merged !== opened.value) await saveUserValue(key, merged);
      removeLocal(key);
      await AeroDB.delete('kv', key);
      return merged;
    }
  }
  const plain = local !== null ? local : ((await AeroDB.get('kv', key)) ?? null);
  if (plain === null) return null;
  await saveUserValue(key, plain);
  return plain as T;
}

/** Removes one per-account value everywhere it may be stored. */
export function deleteUserValue(key: string): Promise<void> {
  return queued(key, async () => {
    removeLocal(key);
    await AeroDB.delete('kv', key);
    await AeroDB.delete('kv', sealedStorageKey(key));
  });
}

/**
 * Sign-up / sign-in on a device that already has data saved without an account (guest use, or an
 * older version of the app): that data becomes the account's, so nothing is lost by signing up.
 * If the account already has data here, the guest flights are added to it and its settings kept.
 */
export async function adoptDeviceDataInto(sub: string): Promise<{ moved: boolean; flights: number }> {
  const target = accountNamespace(sub);
  if (!target) return { moved: false, flights: 0 };
  const guest = new Map<string, unknown>();
  for (const key of PER_ACCOUNT_KEYS) {
    guest.set(key, PLAIN_FLAG_KEYS.includes(key) ? readLocalString(key) || null : await loadUserValue(key));
  }
  const deviceFlights = guest.get(USER_KEYS.FLIGHTS);
  const deviceHasData =
    (Array.isArray(deviceFlights) && deviceFlights.length > 0) ||
    PER_ACCOUNT_KEYS.some((k) => k !== USER_KEYS.FLIGHTS && k !== USER_KEYS.SEEDED && guest.get(k) !== null);
  if (!deviceHasData) return { moved: false, flights: 0 };

  const accountFlights = await loadUserValue(target + USER_KEYS.FLIGHTS);
  const accountHasData = Array.isArray(accountFlights);
  for (const key of PER_ACCOUNT_KEYS) {
    if (PLAIN_FLAG_KEYS.includes(key)) {
      const value = accountHasData ? readLocalString(target + key) : (guest.get(key) as string | null);
      if (value) writeLocalString(target + key, value);
      removeLocal(key);
      await AeroDB.delete('kv', key);
      continue;
    }
    const value =
      key === USER_KEYS.FLIGHTS
        ? mergeFlightLists(
            (Array.isArray(accountFlights) ? accountFlights : []) as Array<{ id: string }>,
            (Array.isArray(deviceFlights) ? deviceFlights : []) as Array<{ id: string }>
          )
        : accountHasData
          ? await loadUserValue(target + key)
          : guest.get(key);
    if (value !== null && value !== undefined) await saveUserValue(target + key, value);
    await deleteUserValue(key);
  }
  return { moved: true, flights: Array.isArray(deviceFlights) ? deviceFlights.length : 0 };
}

/** Deletes everything this device holds for one account (used by "sign out and erase"). */
export async function eraseAccountData(sub: string, scannedEmails: string[] = []): Promise<void> {
  const ns = accountNamespace(sub);
  if (!ns) return;
  for (const key of PER_ACCOUNT_KEYS) await deleteUserValue(ns + key);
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
