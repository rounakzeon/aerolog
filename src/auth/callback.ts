/**
 * oauth-callback.html: the page Google sends the user back to. It does no network calls and keeps
 * nothing: it hands Google's reply to the StubAtlas window that asked for it and gets out of the way
 * (for a redirect sign-in, through this tab's sessionStorage, encrypted).
 * The app window checks the reply (state + token audience) before using it.
 */
import { parseAuthResponse, peekPending } from './oauthCore';
import { createSecretSlot } from './tabSecrets';
import { getDeviceVault } from '../storage/db';

const CHANNEL = 'aerolog-oauth';
const RESULT_KEY = 'aerolog_oauth_result';

const hash = window.location.hash;
const search = window.location.search;
// keep the token out of the address bar and browser history
history.replaceState(null, '', window.location.pathname);

const appUrl = new URL('./', window.location.href).href;
const parsed = parseAuthResponse(hash, search);
let mode: 'popup' | 'redirect' = 'redirect';
try {
  mode = parsed ? peekPending(localStorage, parsed.state)?.mode || 'redirect' : 'redirect';
} catch {
  mode = 'redirect';
}

const statusEl = document.getElementById('status');
const setStatus = (text: string) => {
  if (statusEl) statusEl.textContent = text;
};

if (parsed && mode === 'popup') {
  const message = { type: 'aerolog-oauth', hash, search };
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage(message);
    ch.close();
  } catch {
    // older browser: the opener message below still works
  }
  try {
    window.opener?.postMessage(message, window.location.origin);
  } catch {
    // opener gone
  }
  window.setTimeout(() => window.close(), 60);
  window.setTimeout(() => {
    setStatus('Done. You can close this window and return to StubAtlas.');
  }, 900);
} else {
  void (async () => {
    if (parsed) {
      // sealed with the device vault; finished before leaving so the app finds it
      const storage = {
        getItem: (k: string) => sessionStorage.getItem(k),
        setItem: (k: string, v: string) => sessionStorage.setItem(k, v),
        removeItem: (k: string) => sessionStorage.removeItem(k)
      };
      // storage blocked: nothing is saved and the app shows the sign-in screen again
      await createSecretSlot(storage, RESULT_KEY, getDeviceVault).write({ hash, search });
    }
    window.location.replace(appUrl);
  })();
}
