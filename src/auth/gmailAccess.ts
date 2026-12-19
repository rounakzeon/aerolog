/**
 * Which Google OAuth client a Gmail request uses.
 *
 * Gmail's read-only permission is a "restricted" scope: for StubAtlas's shared client Google may ask
 * for a yearly paid security assessment. So each signed-in person can instead use their own free
 * key, a Personal mode OAuth client made in their own Google Cloud project. Google needs no
 * verification for it, but it works only for the Google account that created it. The key is the
 * client's public Client ID; the browser flow never needs the client secret.
 *
 * Nothing here touches the DOM, so it can be unit tested in Node.
 */
import { isValidClientId } from './oauthCore';

/** Google's pages, as linked from the in-app guide (read 19 December 2026). */
export const PERSONAL_MODE_URL = 'https://console.cloud.google.com/auth/overview/personal';
export const ENABLE_GMAIL_API_URL = 'https://console.cloud.google.com/apis/enableflow;apiid=gmail.googleapis.com';
export const CLIENTS_PAGE_URL = 'https://console.developers.google.com/auth/clients';

/** The owner's build switch (VITE_SHARED_GMAIL): only an explicit "off" turns shared Gmail off. */
export function parseSharedGmailSetting(raw: string | undefined): boolean {
  return !/^(off|false|0|no)$/i.test(String(raw ?? '').trim());
}

export type OwnKeyError = 'empty' | 'secret' | 'format';
export type OwnKeyCheck = { ok: true; clientId: string } | { ok: false; error: OwnKeyError };

/** Cleans what was pasted (spaces, line breaks, quotes) and accepts only a web Client ID. */
export function checkOwnClientId(input: string): OwnKeyCheck {
  const cleaned = String(input ?? '')
    .replace(/\s+/g, '')
    .replace(/^["'`]+|["'`]+$/g, '');
  if (!cleaned) return { ok: false, error: 'empty' };
  if (/^GOCSPX-/i.test(cleaned)) return { ok: false, error: 'secret' };
  if (!isValidClientId(cleaned)) return { ok: false, error: 'format' };
  return { ok: true, clientId: cleaned };
}

export function ownKeyErrorText(error: OwnKeyError): string {
  switch (error) {
    case 'empty':
      return 'Paste your Client ID first.';
    case 'secret':
      return 'That is the client secret, which StubAtlas never needs. Keep it private and paste the Client ID instead.';
    default:
      return 'That is not a Client ID. It looks like 1234567890-abc123.apps.googleusercontent.com.';
  }
}

export interface GmailClientChoice {
  clientId: string;
  /** true: the account's own key; false: StubAtlas's shared client. */
  own: boolean;
}

/**
 * The account's own key is used for that account's Gmail. Another Gmail account can't use it (a
 * Personal mode key works only for its creator), so it falls back to the shared client, which
 * exists only while the owner keeps shared Gmail on. null: Gmail can't be scanned this way.
 */
export function pickGmailClient(o: {
  ownKey: string | null;
  sharedClientId: string;
  sharedOn: boolean;
  otherAccount: boolean;
}): GmailClientChoice | null {
  if (!o.otherAccount && o.ownKey && isValidClientId(o.ownKey)) return { clientId: o.ownKey, own: true };
  if (o.sharedOn && isValidClientId(o.sharedClientId)) return { clientId: o.sharedClientId, own: false };
  return null;
}

/** What the person enters in Google Cloud for their key, for wherever this copy of StubAtlas is served. */
export function ownKeySetupValues(baseUri: string): { origin: string; redirectUri: string } {
  const base = new URL(baseUri);
  return { origin: base.origin, redirectUri: new URL('oauth-callback.html', base).href };
}

/** Errors that mean the person's own key needs fixing, in words that say how. null: not a key problem. */
export function describeOwnKeyProblem(code: string): string | null {
  switch (code) {
    case 'client_user_mismatch':
      return 'Your key works only for the Google account that made it. Choose that account, or make a key while signed in to Google with this one.';
    case 'redirect_uri_mismatch':
      return 'Google says the redirect URI does not match. Add the exact address from step 2 to your key, save, and try again in a few minutes.';
    case 'origin_mismatch':
      return 'Google says this site is not allowed for your key. Add the JavaScript origin from step 2 to your key, save, and try again in a few minutes.';
    case 'invalid_client':
    case 'unauthorized_client':
    case 'deleted_client':
      return 'Google does not recognise this Client ID. Check that you copied the whole Client ID of a Web application key, or make a new key.';
    case 'gmail_forbidden':
      return 'Gmail refused access for your key. Turn on the Gmail API for its project (step 4), wait a few minutes, and scan again.';
    default:
      return null;
  }
}

/**
 * For an error that came back through a full-page redirect: the own-key wording only when the
 * request was made with the person's own key (`clientId`, from the request's pending record), and
 * that key is still theirs. A rescan of another account goes through the shared client, and its
 * errors keep Google's own wording.
 */
export function redirectKeyProblem(o: { clientId?: string; code: string }, ownKey: string | null): string | null {
  if (!ownKey || !o.clientId || o.clientId !== ownKey) return null;
  return describeOwnKeyProblem(o.code);
}
