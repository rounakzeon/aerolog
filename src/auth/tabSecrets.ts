import { isSealedText, type Vault } from '../storage/vault';

type SlotStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SecretSlot {
  /** The stored value, or null if there is none or it can't be read. */
  read<T = unknown>(): Promise<T | null>;
  /** Stores the value (sealed where the vault works); null removes it. Writes land in call order. */
  write(value: unknown | null): Promise<void>;
}

/**
 * One sessionStorage entry holding a secret for this tab: the Google access tokens, or Google's
 * sign-in reply handed from the callback page to the app. Sealed with the device vault, so the
 * token isn't readable in the browser's session files; plain JSON where the vault can't work (as
 * older versions stored it, which also still reads).
 */
export function createSecretSlot(storage: SlotStorage, key: string, getVault: () => Promise<Vault | null>): SecretSlot {
  let queue: Promise<void> = Promise.resolve();
  return {
    async read<T>(): Promise<T | null> {
      await queue;
      try {
        const raw = storage.getItem(key);
        if (!raw) return null;
        if (!isSealedText(raw)) return JSON.parse(raw) as T;
        const vault = await getVault();
        return vault ? await vault.openText<T>(raw) : null;
      } catch {
        return null;
      }
    },
    write(value) {
      queue = queue
        .then(async () => {
          if (value === null || value === undefined) {
            storage.removeItem(key);
            return;
          }
          const vault = await getVault();
          storage.setItem(key, vault ? await vault.sealText(value) : JSON.stringify(value));
        })
        .catch(() => undefined); // storage blocked: the value stays in memory only
      return queue;
    }
  };
}
