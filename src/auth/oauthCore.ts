/**
 * Google sign-in for a backend-less web app (static hosting, PWA, any browser).
 *
 * The flow is OAuth 2.0 for client-side web apps (response_type=token): Google sends a short-lived
 * access token back to our own callback page. No client secret exists or is needed, and nothing
 * here touches the DOM, so it can be unit tested in Node.
 *
 * Security measures:
 * - a random `state` per request, kept on this device and matched on the way back (CSRF);
 * - every token is checked with Google's tokeninfo so it was issued to this app's client ID;
 * - tokens live in memory only and are revoked on sign-out.
 */

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKENINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/tokeninfo';
export const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
export const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

export const SCOPES = {
  /** Who the user is: enough to sign up / sign in. Non-sensitive, works for every Google account. */
  identity: ['openid', 'email', 'profile'],
  gmailRead: 'https://www.googleapis.com/auth/gmail.readonly',
  driveAppData: 'https://www.googleapis.com/auth/drive.appdata'
} as const;

/** What the app does once Google sends the user back (needed after a full-page redirect). */
export type AuthIntent = 'signin' | 'gmail-allow' | 'gmail-scan' | 'gmail-scan-other' | 'drive-backup' | 'drive-restore';

export type FlowMode = 'popup' | 'redirect';

export interface PendingRequest {
  intent: AuthIntent;
  mode: FlowMode;
  scopes: string[];
  loginHint?: string;
  /** The OAuth client that asked (the shared one, or the person's own key for Gmail); unset = shared. */
  clientId?: string;
  createdAt: number;
}

export interface TokenResponse {
  kind: 'token';
  accessToken: string;
  expiresIn: number;
  scopes: string[];
  state: string;
}

export interface ErrorResponse {
  kind: 'error';
  error: string;
  errorDescription: string;
  state: string;
}

export type AuthResponse = TokenResponse | ErrorResponse;

/** Pending requests older than this are refused (the user walked away mid-sign-in). */
export const PENDING_TTL_MS = 15 * 60 * 1000;
export const PENDING_PREFIX = 'aerolog_oauth_pending_';

const CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i;

export function isValidClientId(id: string | undefined | null): boolean {
  return CLIENT_ID_RE.test(String(id || '').trim());
}

/** 256 bits of randomness, base64url, for the OAuth `state` parameter. */
export function createState(cryptoImpl: Pick<Crypto, 'getRandomValues'> = globalThis.crypto): string {
  const bytes = new Uint8Array(32);
  cryptoImpl.getRandomValues(bytes);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface AuthUrlParams {
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  state: string;
  loginHint?: string;
  /** '' lets Google skip screens it can; 'select_account' always shows the account chooser. */
  prompt?: '' | 'select_account' | 'consent';
}

export function buildAuthUrl(p: AuthUrlParams): string {
  const q = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: 'token',
    scope: Array.from(new Set(p.scopes)).join(' '),
    state: p.state,
    // incremental authorization: earlier grants (sign-in, Gmail) stay on the new token
    include_granted_scopes: 'true'
  });
  if (p.loginHint) q.set('login_hint', p.loginHint);
  if (p.prompt) q.set('prompt', p.prompt);
  return `${GOOGLE_AUTH_ENDPOINT}?${q.toString()}`;
}

/** Reads Google's reply from the callback URL's fragment (or query, for some error replies). */
export function parseAuthResponse(hash: string, search = ''): AuthResponse | null {
  const fromHash = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const fromQuery = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  const pick = (k: string) => fromHash.get(k) ?? fromQuery.get(k) ?? '';
  const state = pick('state');
  const error = pick('error');
  if (error) {
    return { kind: 'error', error, errorDescription: pick('error_description'), state };
  }
  const accessToken = fromHash.get('access_token') || '';
  if (!accessToken) return null;
  const expiresIn = Number(fromHash.get('expires_in') || '3600');
  return {
    kind: 'token',
    accessToken,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
    scopes: (fromHash.get('scope') || '').split(/\s+/).filter(Boolean),
    state
  };
}

/** Google returns short scope names for the identity scopes; compare them loosely. */
export function hasScope(granted: readonly string[], wanted: string): boolean {
  const norm = (s: string) =>
    s
      .replace(/^https:\/\/www\.googleapis\.com\/auth\/userinfo\./, '')
      .replace(/^https:\/\/www\.googleapis\.com\/auth\//, '')
      .toLowerCase();
  const w = norm(wanted);
  return granted.some((g) => norm(g) === w);
}

export interface FlowEnvironment {
  standalone: boolean;
  userAgent: string;
  maxTouchPoints: number;
  coarsePointer: boolean;
}

/**
 * Browser tabs (desktop, Android, iOS) use a popup: Google's own sign-in window, which opens as a
 * new tab on phones and returns to the app. Installed home-screen apps (iOS and Android PWAs)
 * cannot get a popup's result back, so they use a full-page redirect.
 */
export function chooseFlowMode(env: FlowEnvironment): FlowMode {
  return env.standalone ? 'redirect' : 'popup';
}

/**
 * Google refuses sign-in inside apps' built-in browsers ("disallowed_useragent"). Detect the common
 * ones so the user can be told to open StubAtlas in their normal browser instead.
 */
export function detectInAppBrowser(userAgent: string): string | null {
  const ua = userAgent || '';
  const known: Array<[RegExp, string]> = [
    [/FBAN|FBAV|FB_IAB|FBIOS/i, 'Facebook'],
    [/Instagram/i, 'Instagram'],
    [/\bLine\//i, 'LINE'],
    [/LinkedInApp/i, 'LinkedIn'],
    [/Snapchat/i, 'Snapchat'],
    [/musical_ly|TikTok|Bytedance/i, 'TikTok'],
    [/Twitter/i, 'X'],
    [/MicroMessenger/i, 'WeChat'],
    [/Pinterest/i, 'Pinterest'],
    [/Telegram/i, 'Telegram']
  ];
  for (const [re, name] of known) if (re.test(ua)) return name;
  // Android WebView marks itself with "; wv)"
  if (/Android/i.test(ua) && /;\s*wv\)/i.test(ua)) return 'this app';
  return null;
}

/** Plain-language text for errors Google can return. */
export function describeAuthError(error: string): string {
  switch (error) {
    case 'access_denied':
      return 'Google access was not granted.';
    case 'popup_closed':
      return 'The Google window was closed before finishing.';
    case 'popup_blocked':
      return 'Your browser blocked the Google window.';
    case 'state_mismatch':
      return 'That sign-in response did not match this device, so it was ignored. Please try again.';
    case 'wrong_audience':
      return 'Google returned a token for a different app, so it was ignored.';
    case 'admin_policy_enforced':
      return 'Your Google Workspace admin does not allow this app.';
    case 'org_internal':
      return 'This app is limited to one organization’s accounts.';
    case 'disallowed_useragent':
      return 'Google does not allow sign-in inside this app’s built-in browser. Open StubAtlas in Chrome or Safari.';
    case 'client_user_mismatch':
      return 'That Google key works only for the Google account that made it.';
    case 'deleted_client':
      return 'Google says this app’s sign-in key was deleted.';
    case 'invalid_client':
    case 'unauthorized_client':
    case 'redirect_uri_mismatch':
      return 'Google sign-in is not set up correctly for this copy of StubAtlas.';
    case 'interaction_required':
    case 'login_required':
    case 'consent_required':
      return 'Google needs you to confirm in its window.';
    case 'temporarily_unavailable':
    case 'server_error':
      return 'Google is having trouble right now. Try again in a moment.';
    case 'network':
      return 'Could not reach Google. Check your connection.';
    default:
      return 'Google sign-in did not finish.';
  }
}

/** Minimal storage surface (localStorage in the browser, a Map in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export function savePending(store: KeyValueStore, state: string, req: PendingRequest): void {
  store.setItem(PENDING_PREFIX + state, JSON.stringify(req));
}

/** Returns and deletes the pending request for `state`; null if unknown or expired. */
export function takePending(store: KeyValueStore, state: string, now = Date.now()): PendingRequest | null {
  if (!state || !/^[A-Za-z0-9_-]{16,128}$/.test(state)) return null;
  const key = PENDING_PREFIX + state;
  const raw = store.getItem(key);
  store.removeItem(key);
  if (!raw) return null;
  try {
    const req = JSON.parse(raw) as PendingRequest;
    if (!req || typeof req.createdAt !== 'number' || now - req.createdAt > PENDING_TTL_MS || req.createdAt > now + 60000) {
      return null;
    }
    return req;
  } catch {
    return null;
  }
}

/** Looks without consuming (the popup checks the mode before handing the reply over). */
export function peekPending(store: KeyValueStore, state: string): PendingRequest | null {
  if (!state || !/^[A-Za-z0-9_-]{16,128}$/.test(state)) return null;
  try {
    const raw = store.getItem(PENDING_PREFIX + state);
    return raw ? (JSON.parse(raw) as PendingRequest) : null;
  } catch {
    return null;
  }
}

/** Drops abandoned pending requests so they never pile up. */
export function prunePending(store: KeyValueStore, now = Date.now()): void {
  if (typeof store.length !== 'number' || !store.key) return;
  const stale: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k || !k.startsWith(PENDING_PREFIX)) continue;
    try {
      const req = JSON.parse(store.getItem(k) || 'null') as PendingRequest | null;
      if (!req || now - req.createdAt > PENDING_TTL_MS) stale.push(k);
    } catch {
      stale.push(k);
    }
  }
  stale.forEach((k) => store.removeItem(k));
}

export interface TokenInfo {
  aud?: string;
  azp?: string;
  scope?: string;
  expires_in?: string | number;
  sub?: string;
  email?: string;
}

/** The token must be issued to this app (aud/azp) and still valid. */
export function checkTokenInfo(info: TokenInfo, clientId: string): { ok: true; scopes: string[]; expiresIn: number } | { ok: false; error: string } {
  const issuedTo = info.aud || info.azp || '';
  if (!issuedTo || issuedTo !== clientId) return { ok: false, error: 'wrong_audience' };
  const expiresIn = Number(info.expires_in);
  if (!Number.isFinite(expiresIn) || expiresIn <= 0) return { ok: false, error: 'expired' };
  return { ok: true, scopes: String(info.scope || '').split(/\s+/).filter(Boolean), expiresIn };
}

/** The client a reply must have been issued to: the one recorded with the request, else the shared one. */
export function expectedAudience(pending: Pick<PendingRequest, 'clientId'> | null, fallback: string): string {
  const own = pending?.clientId;
  return own && isValidClientId(own) ? own : fallback;
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  givenName: string;
  picture: string;
}

export function parseUserInfo(raw: unknown): GoogleProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const sub = String(o.sub || '');
  const email = String(o.email || '').trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(sub) || !email.includes('@')) return null;
  if (o.email_verified === false) return null;
  const picture = String(o.picture || '');
  return {
    sub,
    email,
    name: String(o.name || '').trim().slice(0, 120),
    givenName: String(o.given_name || '').trim().slice(0, 60),
    picture: /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(picture) ? picture : ''
  };
}
