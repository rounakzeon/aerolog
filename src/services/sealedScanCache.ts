import type { CachedScan, ScanCache } from './gmailScanCore';
import { isSealedBox, type Vault } from '../storage/vault';

/** The raw IndexedDB store the Gmail scan cache lives in. */
export interface RawScanStore {
  loadAll(prefix: string): Promise<Map<string, unknown>>;
  set(key: string, value: unknown): Promise<void>;
}

const hasFlights = (v: unknown): boolean =>
  !!v && typeof v === 'object' && Array.isArray((v as CachedScan).legs) && (v as CachedScan).legs.length > 0;

/**
 * The scan cache, with the flight details found in emails sealed by the device vault. Entries that
 * only record "read, no flight here" stay plain: they hold no email content, and a large mailbox has
 * lakhs of them, which would make every scan decrypt them all. Plain entries with flights, written
 * by older versions, are sealed when next read. An entry that won't open is left out, so that email
 * is simply read again.
 */
export function sealScanCache(base: RawScanStore, vault: Vault | null): ScanCache {
  return {
    async loadAll(prefix) {
      const raw = await base.loadAll(prefix);
      const out = new Map<string, CachedScan>();
      for (const [key, value] of raw) {
        if (isSealedBox(value)) {
          if (!vault) continue;
          try {
            out.set(key, await vault.open<CachedScan>(value));
          } catch {
            // sealed with a key this browser no longer has
          }
          continue;
        }
        out.set(key, value as CachedScan);
        if (vault && hasFlights(value)) await base.set(key, await vault.seal(value));
      }
      return out;
    },
    async set(key, value) {
      await base.set(key, vault && hasFlights(value) ? await vault.seal(value) : value);
    }
  };
}
