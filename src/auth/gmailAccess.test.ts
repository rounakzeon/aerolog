import test from 'node:test';
import assert from 'node:assert/strict';
import {
  redirectKeyProblem,
  checkOwnClientId,
  describeOwnKeyProblem,
  ownKeySetupValues,
  parseSharedGmailSetting,
  pickGmailClient
} from './gmailAccess';

const SHARED = '111111111111-sharedclientabc.apps.googleusercontent.com';
const OWN = '222222222222-ownclientxyz.apps.googleusercontent.com';

test('shared Gmail stays on unless the setting says off', () => {
  for (const on of [undefined, '', 'on', 'true', 'yes']) assert.equal(parseSharedGmailSetting(on), true, String(on));
  for (const off of ['off', ' OFF ', 'false', '0', 'no', 'No']) assert.equal(parseSharedGmailSetting(off), false, off);
});

test('a pasted Client ID is cleaned and accepted', () => {
  assert.deepEqual(checkOwnClientId(`  ${OWN}\n`), { ok: true, clientId: OWN });
  assert.deepEqual(checkOwnClientId(`"${OWN}"`), { ok: true, clientId: OWN });
  assert.deepEqual(checkOwnClientId(`'${OWN}'`), { ok: true, clientId: OWN });
  // copied from a narrow screen with a line break in the middle
  assert.deepEqual(checkOwnClientId(OWN.replace('-', '-\n')), { ok: true, clientId: OWN });
});

test('a client secret is refused, and so is anything else that is not a Client ID', () => {
  assert.deepEqual(checkOwnClientId('GOCSPX-abc123DEF456'), { ok: false, error: 'secret' });
  assert.deepEqual(checkOwnClientId(' gocspx-abc123 '), { ok: false, error: 'secret' });
  assert.deepEqual(checkOwnClientId('   '), { ok: false, error: 'empty' });
  assert.deepEqual(checkOwnClientId('hello'), { ok: false, error: 'format' });
  assert.deepEqual(checkOwnClientId('https://console.cloud.google.com/auth/clients'), { ok: false, error: 'format' });
});

test("the account's own key wins for its own Gmail", () => {
  assert.deepEqual(pickGmailClient({ ownKey: OWN, sharedClientId: SHARED, sharedOn: true, otherAccount: false }), {
    clientId: OWN,
    own: true
  });
  assert.deepEqual(pickGmailClient({ ownKey: OWN, sharedClientId: SHARED, sharedOn: false, otherAccount: false }), {
    clientId: OWN,
    own: true
  });
});

test('without an own key the shared client is used only while shared Gmail is on', () => {
  assert.deepEqual(pickGmailClient({ ownKey: null, sharedClientId: SHARED, sharedOn: true, otherAccount: false }), {
    clientId: SHARED,
    own: false
  });
  assert.equal(pickGmailClient({ ownKey: null, sharedClientId: SHARED, sharedOn: false, otherAccount: false }), null);
  assert.equal(pickGmailClient({ ownKey: null, sharedClientId: '', sharedOn: true, otherAccount: false }), null);
  // a stored value that is not a Client ID is never sent to Google
  assert.deepEqual(pickGmailClient({ ownKey: 'garbage', sharedClientId: SHARED, sharedOn: true, otherAccount: false }), {
    clientId: SHARED,
    own: false
  });
});

test("another account never uses this account's key", () => {
  assert.deepEqual(pickGmailClient({ ownKey: OWN, sharedClientId: SHARED, sharedOn: true, otherAccount: true }), {
    clientId: SHARED,
    own: false
  });
  assert.equal(pickGmailClient({ ownKey: OWN, sharedClientId: SHARED, sharedOn: false, otherAccount: true }), null);
});

test('setup values come from where the app is served', () => {
  assert.deepEqual(ownKeySetupValues('https://example.github.io/stubatlas/'), {
    origin: 'https://example.github.io',
    redirectUri: 'https://example.github.io/stubatlas/oauth-callback.html'
  });
  assert.deepEqual(ownKeySetupValues('https://example.github.io/stubatlas/index.html?x=1#map'), {
    origin: 'https://example.github.io',
    redirectUri: 'https://example.github.io/stubatlas/oauth-callback.html'
  });
});

test('own-key problems name what to fix', () => {
  assert.match(describeOwnKeyProblem('client_user_mismatch') || '', /Google account/);
  assert.match(describeOwnKeyProblem('redirect_uri_mismatch') || '', /step 2/);
  assert.match(describeOwnKeyProblem('origin_mismatch') || '', /step 2/);
  assert.match(describeOwnKeyProblem('invalid_client') || '', /Client ID/);
  assert.match(describeOwnKeyProblem('gmail_forbidden') || '', /Gmail API/);
  assert.equal(describeOwnKeyProblem('access_denied'), null);
  assert.equal(describeOwnKeyProblem('popup_closed'), null);
});

test('redirectKeyProblem: an error is blamed on the own key only when the own key asked', () => {
  const own = '111111111111-ownkeyownkeyownkeyownkeyownkey.apps.googleusercontent.com';
  const shared = '543704686126-llk5sn5boek26r8o884vs8enuq3qqvv2.apps.googleusercontent.com';
  // rescanning another account goes through the shared client: not the own key's fault
  assert.equal(redirectKeyProblem({ clientId: shared, code: 'redirect_uri_mismatch' }, own), null);
  assert.equal(redirectKeyProblem({ code: 'redirect_uri_mismatch' }, own), null);
  assert.match(redirectKeyProblem({ clientId: own, code: 'redirect_uri_mismatch' }, own) || '', /redirect URI/);
  // the own key was removed meanwhile, or this error says nothing about keys
  assert.equal(redirectKeyProblem({ clientId: own, code: 'redirect_uri_mismatch' }, null), null);
  assert.equal(redirectKeyProblem({ clientId: own, code: 'access_denied' }, own), null);
});
