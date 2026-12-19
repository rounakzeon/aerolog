// StubAtlas (formerly AeroLog) lived at rounakzeon.github.io/aerolog until 19 December 2026. People who
// used it before then are told once about the new name and address; new visitors never are.
// Data saved before the rename still uses "aerolog_" keys (kept so nothing is lost), which is how a
// returning user is recognised on their first visit after this notice shipped.

export const RENAME_NOTICE_KEY = 'stubatlas_rename_notice_v1';

export type KeyStore = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>;

/** True once, on the first call, for someone with data from before the rename; false otherwise. */
export function takeRenameNotice(storage: KeyStore): boolean {
  try {
    if (storage.getItem(RENAME_NOTICE_KEY) !== null) return false;
    let returning = false;
    for (let i = 0; i < storage.length; i++) {
      if (storage.key(i)?.startsWith('aerolog_')) {
        returning = true;
        break;
      }
    }
    storage.setItem(RENAME_NOTICE_KEY, returning ? 'shown' : 'new');
    return returning;
  } catch {
    return false;
  }
}
