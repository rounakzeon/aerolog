import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_PREFIX,
  PENDING_TTL_MS,
  SCOPES,
  buildAuthUrl,
  checkTokenInfo,
  chooseFlowMode,
  createState,
  describeAuthError,
  expectedAudience,
  detectInAppBrowser,
  hasScope,
  isValidClientId,
  parseAuthResponse,
  parseUserInfo,
  peekPending,
  prunePending,
  savePending,
  takePending,
  type KeyValueStore
} from './oauthCore';

const CLIENT = '123456789012-abcdefghijklmnop.apps.googleusercontent.com';

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null
  };
}

test('client IDs are recognised only in Google’s web client format', () => {
  assert.equal(isValidClientId(CLIENT), true);
  assert.equal(isValidClientId(''), false);
  assert.equal(isValidClientId(undefined), false);
  assert.equal(isValidClientId('abc.apps.googleusercontent.com'), false);
  assert.equal(isValidClientId(`${CLIENT}.evil.com`), false);
});

test('state values are long, random and URL-safe', () => {
  const a = createState();
  const b = createState();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{43}$/);
});

test('the sign-in URL asks for a token with the right scopes and incremental consent', () => {
  const url = new URL(
    buildAuthUrl({
      clientId: CLIENT,
      redirectUri: 'https://me.github.io/stubatlas/oauth-callback.html',
      scopes: [...SCOPES.identity, SCOPES.gmailRead, 'email'],
      state: 's'.repeat(43),
      loginHint: 'traveller@gmail.com',
      prompt: 'select_account'
    })
  );
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('response_type'), 'token');
  assert.equal(url.searchParams.get('client_id'), CLIENT);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://me.github.io/stubatlas/oauth-callback.html');
  assert.equal(url.searchParams.get('scope'), `openid email profile ${SCOPES.gmailRead}`);
  assert.equal(url.searchParams.get('include_granted_scopes'), 'true');
  assert.equal(url.searchParams.get('login_hint'), 'traveller@gmail.com');
  assert.equal(url.searchParams.get('prompt'), 'select_account');
  assert.equal(url.searchParams.has('client_secret'), false);
});

test('Google’s reply is read from the fragment, including errors', () => {
  const ok = parseAuthResponse(
    '#state=abc&access_token=ya29.tok&token_type=Bearer&expires_in=3599&scope=email%20profile%20https://www.googleapis.com/auth/gmail.readonly%20openid'
  );
  assert.deepEqual(ok, {
    kind: 'token',
    accessToken: 'ya29.tok',
    expiresIn: 3599,
    scopes: ['email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly', 'openid'],
    state: 'abc'
  });
  assert.deepEqual(parseAuthResponse('#error=access_denied&state=xyz'), {
    kind: 'error',
    error: 'access_denied',
    errorDescription: '',
    state: 'xyz'
  });
  assert.equal(parseAuthResponse('?error=access_denied&state=q', '')?.kind, 'error');
  assert.equal(parseAuthResponse('', '?error=access_denied&state=q')?.kind, 'error');
  assert.equal(parseAuthResponse('#foo=bar'), null);
  assert.equal(parseAuthResponse(''), null);
});

test('scope checks accept Google’s short and long names', () => {
  const granted = ['https://www.googleapis.com/auth/userinfo.email', 'openid', 'https://www.googleapis.com/auth/gmail.readonly'];
  assert.equal(hasScope(granted, 'email'), true);
  assert.equal(hasScope(granted, SCOPES.gmailRead), true);
  assert.equal(hasScope(granted, SCOPES.driveAppData), false);
});

test('browser tabs use a popup on every platform; installed home-screen apps use a redirect', () => {
  const env = { standalone: false, maxTouchPoints: 0, coarsePointer: false };
  const uas = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131 Mobile Safari/537.36'
  ];
  for (const userAgent of uas) {
    assert.equal(chooseFlowMode({ ...env, userAgent }), 'popup', userAgent);
    assert.equal(chooseFlowMode({ ...env, userAgent, standalone: true }), 'redirect', userAgent);
  }
});

test('apps’ built-in browsers are detected so the user can switch to a real browser', () => {
  assert.equal(detectInAppBrowser('Mozilla/5.0 (iPhone) Instagram 300.0'), 'Instagram');
  assert.equal(detectInAppBrowser('Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/450.0]'), 'Facebook');
  assert.equal(detectInAppBrowser('Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit Chrome/131 Mobile'), 'this app');
  assert.equal(detectInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131 Mobile Safari'), null);
  assert.equal(detectInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1'), null);
});

test('a reply is accepted once, only for a state this device created, and only while fresh', () => {
  const store = memoryStore();
  const state = createState();
  const now = 1_000_000_000;
  savePending(store, state, { intent: 'signin', mode: 'redirect', scopes: ['openid'], createdAt: now });
  assert.equal(peekPending(store, state)?.intent, 'signin');
  assert.equal(takePending(store, 'forged-state-value-000000', now), null);
  assert.equal(takePending(store, state, now + 1000)?.intent, 'signin');
  assert.equal(takePending(store, state, now + 1000), null, 'cannot be replayed');

  savePending(store, state, { intent: 'signin', mode: 'redirect', scopes: [], createdAt: now });
  assert.equal(takePending(store, state, now + PENDING_TTL_MS + 1), null, 'expired');

  savePending(store, 'a'.repeat(40), { intent: 'signin', mode: 'popup', scopes: [], createdAt: now - PENDING_TTL_MS - 5 });
  savePending(store, 'b'.repeat(40), { intent: 'signin', mode: 'popup', scopes: [], createdAt: now });
  store.setItem('unrelated', '1');
  prunePending(store, now);
  assert.deepEqual(Array.from(store.map.keys()).sort(), [PENDING_PREFIX + 'b'.repeat(40), 'unrelated']);
});

test('tokens issued to another app or already expired are rejected', () => {
  assert.deepEqual(checkTokenInfo({ aud: CLIENT, expires_in: '3500', scope: 'openid email' }, CLIENT), {
    ok: true,
    scopes: ['openid', 'email'],
    expiresIn: 3500
  });
  assert.deepEqual(checkTokenInfo({ aud: 'other.apps.googleusercontent.com', expires_in: 3500 }, CLIENT), {
    ok: false,
    error: 'wrong_audience'
  });
  assert.deepEqual(checkTokenInfo({ azp: CLIENT, expires_in: 0 }, CLIENT), { ok: false, error: 'expired' });
  assert.deepEqual(checkTokenInfo({}, CLIENT), { ok: false, error: 'wrong_audience' });
});

test('profiles need a verified email and keep only Google-hosted pictures', () => {
  assert.deepEqual(
    parseUserInfo({
      sub: '1098765',
      email: 'traveller@gmail.com',
      email_verified: true,
      name: 'Alex Sharma',
      given_name: 'Alex',
      picture: 'https://lh3.googleusercontent.com/a/xyz=s96-c'
    }),
    { sub: '1098765', email: 'traveller@gmail.com', name: 'Alex Sharma', givenName: 'Alex', picture: 'https://lh3.googleusercontent.com/a/xyz=s96-c' }
  );
  assert.equal(parseUserInfo({ sub: '1', email: 'a@b.c', email_verified: false }), null);
  assert.equal(parseUserInfo({ sub: '../x', email: 'a@b.c' }), null);
  assert.equal(parseUserInfo({ sub: '1', email: 'a@b.c', picture: 'https://evil.example/p.png' })?.picture, '');
});

test('a Personal mode key used by another Google account gets its own message', () => {
  const fallback = describeAuthError('something_unknown');
  assert.notEqual(describeAuthError('client_user_mismatch'), fallback);
  assert.match(describeAuthError('client_user_mismatch'), /Google account/);
  assert.notEqual(describeAuthError('deleted_client'), fallback);
});

const OWN_KEY = '222222222222-ownclientxyz.apps.googleusercontent.com';

test('a redirect reply is checked against the client that asked for it', () => {
  assert.equal(expectedAudience({ clientId: OWN_KEY }, CLIENT), OWN_KEY);
  assert.equal(expectedAudience({}, CLIENT), CLIENT);
  assert.equal(expectedAudience(null, CLIENT), CLIENT);
  // a stored value that is not a Client ID never becomes the audience
  assert.equal(expectedAudience({ clientId: 'evil' }, CLIENT), CLIENT);
});

test('the pending request keeps the client ID it was made with', () => {
  const store = memoryStore();
  const state = createState();
  const now = Date.now();
  savePending(store, state, { intent: 'gmail-scan', mode: 'redirect', scopes: [SCOPES.gmailRead], clientId: OWN_KEY, createdAt: now });
  assert.equal(takePending(store, state, now + 1000)?.clientId, OWN_KEY);
});
