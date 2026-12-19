/**
 * Browser side of Google sign-in: opens Google (Google's own popup in browsers, a full-page
 * redirect in installed home-screen apps), receives the reply, and checks it.
 *
 * Access tokens are short-lived (1 hour) and kept for this browser tab only (sessionStorage), never
 * in localStorage: they survive the page reloads of a redirect sign-in, so sign-out can revoke
 * them, and they are gone when the tab closes. They are stored encrypted with the device vault
 * (see tabSecrets.ts and ../storage/vault.ts).
 *
 * The OAuth client ID belongs to the app, not to the user: it is set once by whoever deploys
 * StubAtlas (VITE_GOOGLE_CLIENT_ID at build time, a GitHub repository variable in CI). Users only
 * ever see "Continue with Google". For Gmail, a person may instead use their own key (see
 * gmailAccess.ts): each request names its client, and every token is checked against that client.
 */
import {
  GOOGLE_REVOKE_ENDPOINT,
  GOOGLE_TOKENINFO_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
  buildAuthUrl,
  checkTokenInfo,
  chooseFlowMode,
  createState,
  describeAuthError,
  detectInAppBrowser,
  expectedAudience,
  hasScope,
  isValidClientId,
  parseAuthResponse,
  parseUserInfo,
  prunePending,
  savePending,
  takePending,
  type AuthIntent,
  type FlowMode,
  type GoogleProfile,
  type TokenInfo
} from './oauthCore';
import { parseSharedGmailSetting } from './gmailAccess';
import { createSecretSlot } from './tabSecrets';
import { getDeviceVault } from '../storage/db';

export const GOOGLE_CLIENT_ID: string = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();
const SHARED_GMAIL_ON = parseSharedGmailSetting(import.meta.env.VITE_SHARED_GMAIL);

export const OAUTH_CHANNEL = 'aerolog-oauth';
export const OAUTH_RESULT_KEY = 'aerolog_oauth_result';

export class AuthError extends Error {
  constructor(public readonly code: string) {
    super(describeAuthError(code));
    this.name = 'AuthError';
  }
}

export interface GrantedToken {
  accessToken: string;
  scopes: string[];
  expiresAt: number;
  loginHint: string;
  /** The client the token was issued to (unset on tokens saved by older versions: the shared one). */
  clientId?: string;
}

export interface AccessRequest {
  intent: AuthIntent;
  scopes: readonly string[];
  loginHint?: string;
  prompt?: '' | 'select_account' | 'consent';
  /** Ask as this client (a person's own Gmail key); default: the app's shared client. */
  clientId?: string;
}

export interface RedirectOutcome {
  intent: AuthIntent;
  loginHint: string;
  /** The client that asked (the person's own key, or unset/the shared client). */
  clientId?: string;
  token?: GrantedToken;
  error?: AuthError;
}

export function isGoogleSignInConfigured(): boolean {
  return isValidClientId(GOOGLE_CLIENT_ID);
}

/** Whether Gmail access is offered through the shared client (the owner can switch it off). */
export function isSharedGmailEnabled(): boolean {
  return SHARED_GMAIL_ON && isGoogleSignInConfigured();
}

export function oauthRedirectUri(): string {
  return new URL('oauth-callback.html', document.baseURI).href;
}

export function isStandaloneApp(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function preferredFlowMode(): FlowMode {
  return chooseFlowMode({
    standalone: isStandaloneApp(),
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    coarsePointer: Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  });
}

export function inAppBrowserName(): string | null {
  return detectInAppBrowser(navigator.userAgent);
}

// ---------------------------------------------------------------- tokens (this tab only)

const TOKENS_KEY = 'aerolog_tab_tokens_v1';
const MIN_LIFETIME_MS = 3 * 60 * 1000;

/** sessionStorage, looked up on use: some browsers throw just for touching it when storage is blocked. */
const tabStorage = {
  getItem: (k: string) => sessionStorage.getItem(k),
  setItem: (k: string, v: string) => sessionStorage.setItem(k, v),
  removeItem: (k: string) => sessionStorage.removeItem(k)
};

const tokenSlot = createSecretSlot(tabStorage, TOKENS_KEY, getDeviceVault);
const tokens: GrantedToken[] = [];
let tokensRestored: Promise<void> | null = null;
let tokensReady = false;

function persistTokens(): void {
  // until the stored tokens are read back, writing would erase them
  if (tokensReady) void tokenSlot.write(tokens.length ? tokens.slice() : null);
}

/**
 * Reads back the tokens this tab already had (e.g. before a redirect sign-in reloaded the page).
 * Call once at start-up, before anything needs a token.
 */
export function restoreTabTokens(): Promise<void> {
  if (!tokensRestored) {
    tokensRestored = (async () => {
      const saved = await tokenSlot.read<GrantedToken[]>();
      const valid = Array.isArray(saved)
        ? saved.filter((t) => t && typeof t.accessToken === 'string' && Array.isArray(t.scopes) && t.expiresAt > Date.now())
        : [];
      tokens.unshift(...valid.filter((t) => !tokens.some((x) => x.accessToken === t.accessToken)));
      tokensReady = true;
      // drops expired tokens, and seals tokens an older version left in plain text
      persistTokens();
    })();
  }
  return tokensRestored;
}

/**
 * A token still good for a few minutes that carries `scope` (and belongs to `loginHint`, and was
 * issued to `clientId`, if given).
 */
export function cachedToken(scope: string, loginHint = '', clientId = ''): GrantedToken | null {
  const now = Date.now();
  const hint = loginHint.toLowerCase();
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i];
    if (t.expiresAt - now < MIN_LIFETIME_MS) {
      tokens.splice(i, 1);
      persistTokens();
      continue;
    }
    if (clientId && (t.clientId || GOOGLE_CLIENT_ID) !== clientId) continue;
    if (hasScope(t.scopes, scope) && (!hint || t.loginHint === hint)) return t;
  }
  return null;
}

function remember(t: GrantedToken): void {
  tokens.push(t);
  persistTokens();
}

export function hasLiveTokens(): boolean {
  return tokens.some((t) => t.expiresAt > Date.now());
}

/** Forgets a token Google rejected (e.g. revoked from the Google Account page). */
export function forgetToken(accessToken: string): void {
  for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i].accessToken === accessToken) tokens.splice(i, 1);
  persistTokens();
}

/** Removes this tab's tokens issued to `clientId` (e.g. a key the person removed) and returns them. */
export function forgetTokensFor(clientId: string): GrantedToken[] {
  const removed: GrantedToken[] = [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    if ((tokens[i].clientId || GOOGLE_CLIENT_ID) === clientId) removed.push(...tokens.splice(i, 1));
  }
  if (removed.length) persistTokens();
  return removed;
}

/** Revokes every token this page holds; Google then drops the app's access for that account. */
export async function revokeAllTokens(): Promise<void> {
  const all = tokens.splice(0, tokens.length);
  persistTokens();
  await revokeTokens(all);
}

/** Asks Google to revoke these tokens, which also withdraws the grant behind each. */
export async function revokeTokens(list: readonly GrantedToken[]): Promise<void> {
  await Promise.all(
    list.map((t) =>
      fetch(GOOGLE_REVOKE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: t.accessToken }).toString()
      }).catch(() => undefined)
    )
  );
}

// ---------------------------------------------------------------- checking tokens

async function verifyToken(accessToken: string, loginHint: string, clientId: string): Promise<GrantedToken> {
  let res: Response;
  try {
    res = await fetch(`${GOOGLE_TOKENINFO_ENDPOINT}?access_token=${encodeURIComponent(accessToken)}`);
  } catch {
    throw new AuthError('network');
  }
  if (!res.ok) throw new AuthError('invalid_token');
  const info = (await res.json().catch(() => ({}))) as TokenInfo;
  const checked = checkTokenInfo(info, clientId);
  if (!checked.ok) throw new AuthError(checked.error);
  return {
    accessToken,
    scopes: checked.scopes,
    expiresAt: Date.now() + checked.expiresIn * 1000,
    loginHint: (info.email || loginHint || '').toLowerCase(),
    clientId
  };
}

export async function fetchGoogleProfile(accessToken: string): Promise<GoogleProfile> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_USERINFO_ENDPOINT, { headers: { Authorization: `Bearer ${accessToken}` } });
  } catch {
    throw new AuthError('network');
  }
  if (!res.ok) throw new AuthError('invalid_token');
  const profile = parseUserInfo(await res.json().catch(() => null));
  if (!profile) throw new AuthError('unverified_email');
  return profile;
}

async function finishResponse(
  hash: string,
  search: string,
  expected?: string
): Promise<{ intent: AuthIntent; loginHint: string; clientId?: string; token: GrantedToken }> {
  const parsed = parseAuthResponse(hash, search);
  if (!parsed) throw new AuthError('no_response');
  if (expected && parsed.state !== expected) throw new AuthError('state_mismatch');
  const pending = takePending(localStorage, parsed.state);
  if (!pending) throw new AuthError('state_mismatch');
  const about = { intent: pending.intent, clientId: pending.clientId };
  if (parsed.kind === 'error') throw Object.assign(new AuthError(parsed.error), about);
  let token: GrantedToken;
  try {
    token = await verifyToken(parsed.accessToken, pending.loginHint || '', expectedAudience(pending, GOOGLE_CLIENT_ID));
  } catch (err) {
    throw Object.assign(err instanceof AuthError ? err : new AuthError('unknown'), about);
  }
  remember(token);
  return { intent: pending.intent, loginHint: pending.loginHint || '', clientId: pending.clientId, token };
}

// ---------------------------------------------------------------- Google's sign-in library

/**
 * Google Identity Services (accounts.google.com/gsi/client) runs Google's own popup in every
 * browser, desktop and mobile. It needs only the site's address under "Authorized JavaScript
 * origins" on the OAuth client, so it works with the simplest client setup. Installed home-screen
 * apps, where popups cannot hand a result back, use the full-page redirect instead.
 */
interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  state?: string;
  error?: string;
}

interface GisTokenClient {
  requestAccessToken(): void;
}

interface GisOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    include_granted_scopes?: boolean;
    prompt?: string;
    login_hint?: string;
    state?: string;
    callback: (resp: GisTokenResponse) => void;
    error_callback?: (err: { type?: string }) => void;
  }): GisTokenClient;
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GisOAuth2 } };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
let gisLoading = false;

/** Loads Google's library ahead of time: the popup must open inside the user's tap. */
export function preloadGoogleSignIn(): void {
  if (gisLoading || !isGoogleSignInConfigured() || window.google?.accounts?.oauth2) return;
  gisLoading = true;
  const script = document.createElement('script');
  script.src = GIS_SRC;
  script.async = true;
  script.defer = true;
  script.onerror = () => {
    // blocked or offline: the app's own popup/redirect flow is used instead
    gisLoading = false;
  };
  document.head.appendChild(script);
}

function gisOAuth2(): GisOAuth2 | null {
  return window.google?.accounts?.oauth2 || null;
}

// ---------------------------------------------------------------- asking Google

function openCenteredPopup(url: string): Window | null {
  const w = 500;
  const h = 640;
  const left = Math.max(0, Math.round((window.screenX || 0) + ((window.outerWidth || w) - w) / 2));
  const top = Math.max(0, Math.round((window.screenY || 0) + ((window.outerHeight || h) - h) / 2));
  try {
    return window.open(url, 'aerolog_google_signin', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  } catch {
    return null;
  }
}

/**
 * Asks Google for access. Call it straight from a tap/click handler (before any `await`) so the
 * popup is allowed. On phones and installed apps the page navigates to Google instead and this
 * promise never settles; the result arrives through `consumeRedirectResult()` after the reload.
 */
export function requestGoogleAccess(req: AccessRequest): Promise<GrantedToken> {
  const clientId = req.clientId || GOOGLE_CLIENT_ID;
  if (!isValidClientId(clientId)) return Promise.reject(new AuthError('not_configured'));
  prunePending(localStorage);
  const state = createState();
  const url = buildAuthUrl({
    clientId,
    redirectUri: oauthRedirectUri(),
    scopes: req.scopes,
    state,
    loginHint: req.loginHint,
    prompt: req.prompt
  });

  const pendingFor = (mode: FlowMode) =>
    savePending(localStorage, state, {
      intent: req.intent,
      mode,
      scopes: [...req.scopes],
      loginHint: req.loginHint ? req.loginHint.toLowerCase() : undefined,
      clientId,
      createdAt: Date.now()
    });
  const goRedirect = () => {
    pendingFor('redirect');
    window.location.assign(url);
    return new Promise<GrantedToken>(() => undefined);
  };

  let mode = preferredFlowMode();
  const gis = mode === 'popup' ? gisOAuth2() : null;
  if (gis) {
    return new Promise<GrantedToken>((resolve, reject) => {
      let settled = false;
      const client = gis.initTokenClient({
        client_id: clientId,
        scope: Array.from(new Set(req.scopes)).join(' '),
        include_granted_scopes: true,
        prompt: req.prompt ?? '',
        login_hint: req.loginHint || undefined,
        state,
        callback: (resp) => {
          if (settled) return;
          settled = true;
          if (resp.error || !resp.access_token) {
            reject(new AuthError(resp.error || 'access_denied'));
            return;
          }
          if (resp.state && resp.state !== state) {
            reject(new AuthError('state_mismatch'));
            return;
          }
          verifyToken(resp.access_token, (req.loginHint || '').toLowerCase(), clientId).then((t) => {
            remember(t);
            resolve(t);
          }, reject);
        },
        error_callback: (err) => {
          if (settled) return;
          settled = true;
          if (err?.type === 'popup_failed_to_open') {
            // popup blocked: continue with a full-page redirect instead
            void goRedirect();
            return;
          }
          reject(new AuthError(err?.type === 'popup_closed' ? 'popup_closed' : 'unknown'));
        }
      });
      client.requestAccessToken();
    });
  }

  let popup: Window | null = null;
  if (mode === 'popup') {
    popup = openCenteredPopup(url);
    if (!popup) mode = 'redirect';
  }
  if (mode === 'redirect') return goRedirect();
  pendingFor('popup');

  return new Promise<GrantedToken>((resolve, reject) => {
    let settled = false;
    let channel: BroadcastChannel | null = null;
    let closedTimer = 0;
    let closedSince = 0;

    const cleanup = () => {
      settled = true;
      window.clearInterval(closedTimer);
      window.removeEventListener('message', onWindowMessage);
      channel?.close();
    };
    const handle = (data: unknown) => {
      if (settled || !data || typeof data !== 'object') return;
      const msg = data as { type?: string; hash?: string; search?: string };
      if (msg.type !== 'aerolog-oauth') return;
      const parsed = parseAuthResponse(String(msg.hash || ''), String(msg.search || ''));
      if (!parsed || parsed.state !== state) return;
      cleanup();
      finishResponse(String(msg.hash || ''), String(msg.search || ''), state).then((r) => resolve(r.token), reject);
    };
    const onWindowMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      handle(e.data);
    };
    try {
      channel = new BroadcastChannel(OAUTH_CHANNEL);
      channel.onmessage = (e) => handle(e.data);
    } catch {
      channel = null;
    }
    window.addEventListener('message', onWindowMessage);
    closedTimer = window.setInterval(() => {
      let closed = false;
      try {
        closed = Boolean(popup?.closed);
      } catch {
        closed = false;
      }
      if (!closed) {
        closedSince = 0;
        return;
      }
      // give the reply a moment to arrive after the popup closes itself
      if (!closedSince) closedSince = Date.now();
      else if (Date.now() - closedSince > 1500 && !settled) {
        cleanup();
        takePending(localStorage, state);
        reject(new AuthError('popup_closed'));
      }
    }, 400);
  });
}

/**
 * After a full-page redirect, finishes what was started: reads Google's reply that the callback
 * page left for this tab, checks it, and says what the user was doing (sign in, allow Gmail…).
 */
export async function consumeRedirectResult(): Promise<RedirectOutcome | null> {
  let hash = '';
  let search = '';
  const resultSlot = createSecretSlot(tabStorage, OAUTH_RESULT_KEY, getDeviceVault);
  const r = await resultSlot.read<{ hash?: string; search?: string }>();
  await resultSlot.write(null);
  if (r && typeof r === 'object') {
    hash = String(r.hash || '');
    search = String(r.search || '');
  }
  // the reply can also land on the app page itself (e.g. an offline fallback served it)
  if (!hash && !search && /(^#|&)(access_token|error)=/.test(window.location.hash)) {
    hash = window.location.hash;
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  if (!hash && !search) return null;
  const parsed = parseAuthResponse(hash, search);
  if (!parsed) return null;
  try {
    const r = await finishResponse(hash, search);
    return { intent: r.intent, loginHint: r.loginHint, clientId: r.clientId, token: r.token };
  } catch (err) {
    const e = err instanceof AuthError ? err : new AuthError('unknown');
    const { intent, clientId } = err as { intent?: AuthIntent; clientId?: string };
    return { intent: intent || 'signin', loginHint: '', clientId, error: e };
  }
}
