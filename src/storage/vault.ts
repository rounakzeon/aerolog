/**
 * Encryption at rest for what StubAtlas keeps on the device (flights, scan results, sign-in tokens).
 *
 * One AES-GCM 256-bit key per browser profile, made with `extractable: false`: the browser keeps the
 * key material, and no script, StubAtlas's included, can read it out. The key is kept in StubAtlas's own
 * IndexedDB, next to the data it protects, so the two are cleared together. Each value is sealed
 * with a fresh random 12-byte IV; GCM's tag makes a changed value fail to open instead of decoding
 * to garbage.
 *
 * What this protects against: casual reading of the storage files. A search of the disk, a file
 * sync or backup tool, or a storage viewer finds sealed text, not tokens or flight details.
 *
 * What it does not protect against: someone who copies the whole browser profile. "Non-extractable"
 * only stops scripts from exporting the key; the browser still writes the key into this profile's
 * IndexedDB files, which browsers keep unencrypted (apart from any disk encryption the system
 * uses), so with effort it can be recovered from a copy.
 * Nor does it protect against code running inside StubAtlas's page (that code can ask the browser to
 * decrypt), so the Content-Security-Policy remains the defence against injected scripts.
 */

export interface SealedBox {
  aerologSealed: 1;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

/** Where the device key lives. `addIfAbsent` must keep an existing key (two tabs may race). */
export interface KeyStore {
  load(): Promise<unknown>;
  addIfAbsent(key: CryptoKey): Promise<void>;
}

export interface Vault {
  seal(value: unknown): Promise<SealedBox>;
  /** Rejects if the box was changed or sealed with another key. */
  open<T = unknown>(box: SealedBox): Promise<T>;
  /** The same, as a string for sessionStorage: `aerolog-sealed:1:<iv base64>:<data base64>`. */
  sealText(value: unknown): Promise<string>;
  openText<T = unknown>(text: string): Promise<T>;
}

const TEXT_PREFIX = 'aerolog-sealed:1:';
const ALGORITHM = { name: 'AES-GCM', length: 256 } as const;

export function isSealedBox(v: unknown): v is SealedBox {
  if (!v || typeof v !== 'object') return false;
  const box = v as Partial<SealedBox>;
  return box.aerologSealed === 1 && box.iv instanceof Uint8Array && box.data instanceof ArrayBuffer;
}

export function isSealedText(v: unknown): boolean {
  return typeof v === 'string' && v.startsWith(TEXT_PREFIX);
}

function looksLikeAesKey(v: unknown): v is CryptoKey {
  if (!v || typeof v !== 'object') return false;
  const key = v as CryptoKey;
  return key.type === 'secret' && (key.algorithm as { name?: string } | undefined)?.name === 'AES-GCM';
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Fills bytes with cryptographically strong random values (crypto.getRandomValues). */
export type RandomSource = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

const defaultRandom: RandomSource = (bytes) => globalThis.crypto.getRandomValues(bytes);

function vaultFor(key: CryptoKey, subtle: SubtleCrypto, random: RandomSource): Vault {
  const seal = async (value: unknown): Promise<SealedBox> => {
    const iv = random(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(value));
    const data = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    return { aerologSealed: 1, iv, data };
  };
  const open = async <T>(box: SealedBox): Promise<T> => {
    if (!isSealedBox(box)) throw new Error('not a sealed value');
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: box.iv }, key, box.data);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  };
  return {
    seal,
    open,
    async sealText(value) {
      const box = await seal(value);
      return `${TEXT_PREFIX}${toBase64(box.iv)}:${toBase64(new Uint8Array(box.data))}`;
    },
    async openText<T>(text: string): Promise<T> {
      if (!isSealedText(text)) throw new Error('not sealed text');
      const [iv, data] = text.slice(TEXT_PREFIX.length).split(':');
      if (!iv || !data) throw new Error('damaged sealed text');
      return open<T>({ aerologSealed: 1, iv: fromBase64(iv), data: fromBase64(data).buffer });
    }
  };
}

/**
 * The device's vault, or null when encryption can't be kept up on this browser: no Web Crypto, or
 * the key doesn't read back from storage (it would be lost on reload, taking the data with it).
 * Callers then store data as before, unencrypted.
 */
export async function createVault(
  keys: KeyStore,
  subtle: SubtleCrypto | undefined,
  random: RandomSource = defaultRandom
): Promise<Vault | null> {
  if (!subtle) return null;
  try {
    let key = await keys.load();
    if (key === undefined || key === null) {
      const fresh = await subtle.generateKey(ALGORITHM, false, ['encrypt', 'decrypt']);
      await keys.addIfAbsent(fresh);
      // another tab may have saved its key first: everyone uses the one that was kept
      key = await keys.load();
    }
    if (!looksLikeAesKey(key)) return null;
    const vault = vaultFor(key, subtle, random);
    const probe = await vault.open<string>(await vault.seal('aerolog'));
    return probe === 'aerolog' ? vault : null;
  } catch {
    return null;
  }
}
