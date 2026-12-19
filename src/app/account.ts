// Accounts: the welcome screen, Google sign-in and sign-out, Gmail access and scanning, Drive
// backup, and the person's own Google key. Split out of main.ts.

import { createIcons } from 'lucide';
import {
  STORAGE_KEYS,
  adoptDeviceDataInto,
  deleteUserValue,
  eraseAccountData,
  loadUserValue,
  readLocalString,
  removeLegacyClientId,
  saveUserValue,
  setStorageAccount,
  writeLocalString
} from '../storage/db';
import { escapeHtml } from '../utils/flightMath';
import { executeLiveGmailScan, runDriveAppDataSync } from '../services/gmailSync';
import { createChangeSignal, type ChangeSignal } from '../storage/changeSignal';
import {
  AuthError,
  GOOGLE_CLIENT_ID,
  cachedToken,
  consumeRedirectResult,
  fetchGoogleProfile,
  forgetToken,
  forgetTokensFor,
  hasLiveTokens,
  restoreTabTokens,
  inAppBrowserName,
  isGoogleSignInConfigured,
  isSharedGmailEnabled,
  preloadGoogleSignIn,
  requestGoogleAccess,
  revokeAllTokens,
  revokeTokens,
  type GrantedToken
} from '../auth/googleAuth';
import {
  checkOwnClientId,
  describeOwnKeyProblem,
  ownKeyErrorText,
  ownKeySetupValues,
  pickGmailClient,
  redirectKeyProblem,
  type GmailClientChoice
} from '../auth/gmailAccess';
import { GmailForbiddenError } from '../services/gmailScanCore';
import { SCOPES, hasScope } from '../auth/oauthCore';
import {
  clearSession,
  getSession,
  isGuest,
  saveSession,
  setGuest,
  updateSession,
  type Session
} from '../auth/session';
import { AIRLINES, AIRPORTS, scanStatus, showToast, state, waitForCatalogs } from './appState';
import {
  APP_ICONS,
  closeSettingsModal,
  commitAutoScannedResults,
  fallbackCopy,
  goToTab,
  openSettingsModal,
  refreshAll,
  reloadUserState,
  renderScanKeywords,
  savePassengerFilter,
  saveScanKeywords,
  setScanProgress,
  syncPassengerFilterInputs
} from '../main';

// ======================================================================= account & Google sign-in

const GMAIL_SCOPE = SCOPES.gmailRead;

/**
 * The OAuth client for a Gmail request: the signed-in account's own key for its own Gmail, else
 * StubAtlas's shared client while the owner keeps shared Gmail on (see auth/gmailAccess.ts).
 */
function gmailClientFor(otherAccount: boolean): GmailClientChoice | null {
  return pickGmailClient({
    ownKey: getSession() ? state.ownGmailKey : null,
    sharedClientId: GOOGLE_CLIENT_ID,
    sharedOn: isSharedGmailEnabled(),
    otherAccount
  });
}

/** An error from a request made with the person's own key, in words that say what to fix; null otherwise. */
function ownKeyProblemText(err: unknown, client: GmailClientChoice | null): string | null {
  if (!client?.own) return null;
  if (err instanceof GmailForbiddenError) return describeOwnKeyProblem('gmail_forbidden');
  return err instanceof AuthError ? describeOwnKeyProblem(err.code) : null;
}

/** Google often shows a key's setup errors in its own window; closing it is all the app hears. */
function ownKeyPopupClosedHint(client: GmailClientChoice | null): void {
  if (client?.own) showToast('Google’s window closed. If it showed an error, see “Something went wrong?” under Use your own Google key.');
}



function initialOf(s: { name?: string; email: string }): string {
  return escapeHtml((s.name || s.email || '?').trim().charAt(0).toUpperCase() || '?');
}

function avatarHtml(s: Session, sizeClass: string): string {
  const fallback = `<span class="flex ${sizeClass} shrink-0 items-center justify-center rounded-full bg-sky-500/20 text-sm font-bold text-sky-200">${initialOf(s)}</span>`;
  if (!s.picture) return fallback;
  return `<img src="${escapeHtml(s.picture)}" alt="" referrerpolicy="no-referrer" data-avatar-fallback="${initialOf(s)}" class="${sizeClass} shrink-0 rounded-full object-cover" />`;
}

/** Google profile photos occasionally fail to load; show the initial instead. */
function wireAvatarFallbacks(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>('img[data-avatar-fallback]').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        const span = document.createElement('span');
        span.className = `${img.className} flex items-center justify-center bg-sky-500/20 text-sm font-bold text-sky-200`;
        span.textContent = img.getAttribute('data-avatar-fallback') || '?';
        img.replaceWith(span);
      },
      { once: true }
    );
  });
}

function renderHeaderAccountButton(): void {
  const btn = document.getElementById('accountBtn');
  if (!btn) return;
  const s = getSession();
  if (s) {
    btn.setAttribute('aria-label', `Account: ${s.email}`);
    btn.className =
      'inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-slate-700/80 bg-slate-900/90 transition hover:border-sky-500/60 active:scale-95';
    btn.innerHTML = avatarHtml(s, 'h-8 w-8');
    wireAvatarFallbacks(btn);
  } else {
    btn.setAttribute('aria-label', 'Sign in');
    btn.className =
      'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/90 px-2.5 text-xs font-semibold text-slate-200 transition hover:border-sky-500/50 hover:text-white active:scale-95';
    btn.innerHTML = '<i data-lucide="log-in" class="h-4 w-4"></i><span class="hidden sm:inline">Sign in</span>';
    createIcons({ icons: APP_ICONS });
  }
}

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2.5 text-xs font-bold text-slate-950 shadow-md shadow-sky-500/20 transition hover:bg-sky-400 active:scale-95';
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-sky-500/50 hover:text-white active:scale-95';

function renderAccountSection(): void {
  const el = document.getElementById('accountSection');
  if (!el) return;
  const s = getSession();
  if (!s) {
    el.innerHTML = isGoogleSignInConfigured()
      ? `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
          <p class="text-xs text-slate-300">You're using StubAtlas without an account. Sign in to find flights in Gmail automatically and keep your flights separate from anyone else using this device.</p>
          <button type="button" data-account-action="signin" class="${BTN_PRIMARY} w-full"><i data-lucide="log-in" class="h-4 w-4"></i><span>Continue with Google</span></button>
        </div>`
      : `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs text-slate-400">Sign-up with Google isn't switched on for this site yet, so your flights are saved on this device only.</div>`;
    createIcons({ icons: APP_ICONS });
    return;
  }
  const client = gmailClientFor(false);
  const gmailOn = Boolean(client) && s.gmail === 'allowed';
  const gmailStatus = !client ? 'Needs your own Google key' : gmailOn ? `On · read-only${client.own ? ' · your key' : ''}` : 'Off';
  const gmailAction = !client ? 'own-key' : gmailOn ? 'scan' : 'allow-gmail';
  const gmailLabel = !client ? 'Set up' : gmailOn ? 'Scan now' : 'Turn on';
  el.innerHTML = `
    <div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
      <div class="flex items-center gap-3 min-w-0">
        ${avatarHtml(s, 'h-10 w-10')}
        <div class="min-w-0">
          <div class="truncate text-sm font-semibold text-white">${escapeHtml(s.name || s.email)}</div>
          <div class="truncate text-xs text-slate-400">${escapeHtml(s.email)}</div>
        </div>
      </div>
      <div class="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2.5">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-white">Find flights in Gmail</div>
          <div class="text-[11px] ${gmailOn ? 'text-emerald-300' : 'text-slate-400'}">${gmailStatus}</div>
        </div>
        <button type="button" data-account-action="${gmailAction}" class="${gmailOn ? BTN_SECONDARY : BTN_PRIMARY} shrink-0 !py-2">${gmailLabel}</button>
      </div>
      <div class="flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-[11px] text-slate-400">
        ${gmailOn ? '<button type="button" data-account-action="gmail-off" class="underline decoration-slate-700 underline-offset-2 hover:text-white">Turn off Gmail access</button>' : ''}
        <button type="button" data-account-action="own-key" class="inline-flex items-center gap-1 underline decoration-slate-700 underline-offset-2 hover:text-white"><i data-lucide="key-round" class="h-3 w-3"></i>${state.ownGmailKey ? 'Your own Google key: on' : 'Use my own Google key'}</button>
        <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer" class="underline decoration-slate-700 underline-offset-2 hover:text-white">Manage access in your Google Account</a>
      </div>
      <button type="button" data-account-action="signout" class="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 active:scale-95"><i data-lucide="log-out" class="h-4 w-4"></i><span>Sign out</span></button>
    </div>`;
  createIcons({ icons: APP_ICONS });
  wireAvatarFallbacks(el);
}

function renderGmailConnectPanel(): void {
  const el = document.getElementById('gmailConnectPanel');
  if (!el) return;
  if (!isGoogleSignInConfigured()) {
    el.innerHTML =
      '<div class="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">Gmail scanning needs Google sign-in, which isn\'t switched on for this site yet. Upload .eml or PDF files below instead.</div>';
    return;
  }
  const s = getSession();
  const client = s ? gmailClientFor(false) : null;
  const otherButton = (label: string) =>
    gmailClientFor(true)
      ? `<button type="button" data-account-action="scan-other" class="${BTN_SECONDARY}"><i data-lucide="user-plus" class="h-4 w-4"></i><span>${label}</span></button>`
      : '';
  const ownKeyLine = client?.own
    ? '<p class="flex items-center gap-1.5 text-[11px] text-slate-400"><i data-lucide="key-round" class="h-3.5 w-3.5 text-sky-400"></i><span>Using your own Google key. <button type="button" data-account-action="own-key" class="underline underline-offset-2 hover:text-white">Manage</button></span></p>'
    : '';
  let html: string;
  if (s && !client) {
    html = `<div class="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-3">
        <p class="text-xs text-slate-200">To read <strong class="font-semibold text-white">${escapeHtml(s.email)}</strong>, StubAtlas uses your own free Google key. Making one takes about 10 minutes, once.</p>
        <div class="flex flex-col gap-2 sm:flex-row">
          <button type="button" data-account-action="own-key" class="${BTN_PRIMARY} flex-1"><i data-lucide="key-round" class="h-4 w-4"></i><span>Set up my Google key</span></button>
          <button type="button" data-account-action="import-export" class="${BTN_SECONDARY}"><i data-lucide="upload" class="h-4 w-4"></i><span>Import a Gmail export</span></button>
        </div>
      </div>`;
  } else if (!s) {
    html = `<div class="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-3">
        <p class="text-xs text-slate-200">Sign in with Google and StubAtlas finds every flight booking in your Gmail.</p>
        <button type="button" data-account-action="signin" class="${BTN_PRIMARY} w-full sm:w-auto"><i data-lucide="log-in" class="h-4 w-4"></i><span>Continue with Google</span></button>
      </div>`;
  } else if (s.gmail === 'allowed') {
    html = `<div class="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
        <div class="flex items-center gap-2 text-xs text-slate-300 min-w-0"><i data-lucide="circle-check" class="h-4 w-4 shrink-0 text-emerald-400"></i><span class="truncate">Read-only access to <strong class="font-semibold text-white">${escapeHtml(s.email)}</strong></span></div>
        <div class="flex flex-col gap-2 sm:flex-row">
          <button type="button" data-account-action="scan" class="${BTN_PRIMARY} flex-1"><i data-lucide="mail-search" class="h-4 w-4"></i><span>Scan Gmail now</span></button>
          ${otherButton('Scan another Gmail account')}
        </div>
        ${ownKeyLine}
      </div>`;
  } else {
    html = `<div class="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-3">
        <p class="text-xs text-slate-200">Let StubAtlas read flight emails in <strong class="font-semibold text-white">${escapeHtml(s.email)}</strong>. Read-only, on this device.</p>
        <div class="flex flex-col gap-2 sm:flex-row">
          <button type="button" data-account-action="allow-gmail" class="${BTN_PRIMARY} flex-1"><i data-lucide="mail-check" class="h-4 w-4"></i><span>Allow &amp; find my flights</span></button>
          ${otherButton('Use another Gmail account')}
        </div>
        ${ownKeyLine}
      </div>`;
  }
  el.innerHTML = html;
  createIcons({ icons: APP_ICONS });
}

function renderAccountUi(): void {
  renderHeaderAccountButton();
  renderAccountSection();
  renderGmailConnectPanel();
}

// ---------------------------------------------------------------- welcome screen

type GateStep = 'welcome' | 'gmail' | 'busy';

function setNote(id: string, html: string | null): void {
  const el = document.getElementById(id);
  if (!el) return;
  if (html) {
    el.innerHTML = html;
    el.classList.remove('hidden');
  } else {
    el.innerHTML = '';
    el.classList.add('hidden');
  }
}

function showGate(step: GateStep, busyText = 'Signing you in…'): void {
  const gate = document.getElementById('authGate');
  if (!gate) return;
  const wasHidden = gate.classList.contains('hidden');
  gate.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  (['welcome', 'gmail', 'busy'] as GateStep[]).forEach((st) => {
    const id = st === 'welcome' ? 'authStepWelcome' : st === 'gmail' ? 'authStepGmail' : 'authStepBusy';
    document.getElementById(id)?.classList.toggle('hidden', st !== step);
  });
  if (step === 'busy') {
    const t = document.getElementById('authBusyText');
    if (t) t.textContent = busyText;
    return;
  }
  if (step === 'welcome') {
    resetButton('googleSignInBtn');
    const configured = isGoogleSignInConfigured();
    // the sign-up button is always shown; it is only greyed out while Google sign-in is off
    const googleBtn = document.getElementById('googleSignInBtn') as HTMLButtonElement | null;
    if (googleBtn) {
      googleBtn.disabled = !configured;
      googleBtn.classList.toggle('!cursor-not-allowed', !configured);
    }
    const inApp = inAppBrowserName();
    if (!configured) {
      setNote(
        'authGateNote',
        'Sign-up with Google isn\'t switched on for this site yet (the site owner still needs to add a Google Client ID). Until then you can use StubAtlas without an account; your flights are saved on this device.'
      );
    } else if (inApp) {
      setNote(
        'authGateNote',
        `Google doesn't allow sign-in inside ${escapeHtml(inApp)}'s built-in browser. Open this page in Safari or Chrome (use the menu and choose <strong>Open in browser</strong>), or <button type="button" data-copy-link class="font-semibold underline">copy the link</button>.`
      );
    } else if (wasHidden) {
      setNote('authGateNote', null);
    }
  }
  if (step === 'gmail') {
    resetButton('allowGmailBtn');
    const s = getSession();
    const hello = document.getElementById('authGmailHello');
    const email = document.getElementById('authGmailEmail');
    const avatar = document.getElementById('authGmailAvatar');
    if (s) {
      if (hello) hello.textContent = `Welcome${s.givenName ? `, ${s.givenName}` : ''}`;
      if (email) email.textContent = s.email;
      if (avatar) {
        avatar.innerHTML = avatarHtml(s, 'h-11 w-11');
        wireAvatarFallbacks(avatar);
      }
    }
    if (wasHidden) setNote('authGmailNote', null);
  }
  // screen readers start at the step's heading; no focus ring appears on a button nobody pressed
  const titleId = step === 'welcome' ? 'authGateTitle' : 'authGmailTitle';
  gate.setAttribute('aria-labelledby', titleId);
  window.setTimeout(() => document.getElementById(titleId)?.focus({ preventScroll: true }), 30);
}

function hideGate(): void {
  document.getElementById('authGate')?.classList.add('hidden');
  document.body.classList.remove('overflow-hidden');
}

/** First visit: welcome screen. Signed in but never asked about Gmail: the permission step. */
function showGateIfNeeded(): void {
  const s = getSession();
  if (!s) {
    if (!isGuest()) showGate('welcome');
    else hideGate();
  } else if (!s.gmail && gmailClientFor(false)) {
    showGate('gmail');
  } else {
    hideGate();
  }
}

const buttonLabels = new Map<string, string>();

function setButtonWaiting(id: string, text: string): void {
  const btn = document.getElementById(id) as HTMLButtonElement | null;
  if (!btn) return;
  const label = btn.querySelector('span:last-child');
  if (label && !buttonLabels.has(id)) buttonLabels.set(id, label.textContent || '');
  if (label) label.textContent = text;
  btn.disabled = true;
}

function resetButton(id: string): void {
  const btn = document.getElementById(id) as HTMLButtonElement | null;
  if (!btn) return;
  const label = btn.querySelector('span:last-child');
  if (label && buttonLabels.has(id)) label.textContent = buttonLabels.get(id) || '';
  btn.disabled = false;
}

function authErrorText(err: unknown): string {
  return err instanceof AuthError ? err.message : 'Google sign-in did not finish.';
}

// ---------------------------------------------------------------- sign up / sign in

/** Tap on "Continue with Google". Must stay synchronous up to requestGoogleAccess (popup rules). */
function startSignIn(): void {
  if (!isGoogleSignInConfigured()) {
    showGate('welcome');
    return;
  }
  showGate('welcome');
  setNote('authGateNote', null);
  setButtonWaiting('googleSignInBtn', 'Waiting for Google…');
  requestGoogleAccess({ intent: 'signin', scopes: SCOPES.identity, prompt: 'select_account' })
    .then((token) => completeSignIn(token))
    .catch((err) => {
      showGate('welcome');
      resetButton('googleSignInBtn');
      if (!(err instanceof AuthError && err.code === 'popup_closed')) setNote('authGateNote', escapeHtml(authErrorText(err)));
    });
}

async function completeSignIn(token: GrantedToken): Promise<void> {
  showGate('busy', 'Signing you in…');
  let profile;
  try {
    profile = await fetchGoogleProfile(token.accessToken);
  } catch (err) {
    showGate('welcome');
    setNote('authGateNote', escapeHtml(authErrorText(err)));
    return;
  }
  token.loginHint = profile.email.toLowerCase();

  // anything saved on this device without an account becomes this account's (sign-up keeps it)
  await adoptDeviceDataInto(profile.sub);
  setStorageAccount(profile.sub);
  const priorChoice = readLocalString(STORAGE_KEYS.GMAIL_CHOICE);
  const gmailGranted = hasScope(token.scopes, GMAIL_SCOPE);
  const session: Session = {
    ...profile,
    signedInAt: new Date().toISOString(),
    gmail: gmailGranted ? 'allowed' : priorChoice === 'declined' ? 'declined' : undefined
  };
  saveSession(session);
  setGuest(false);
  await reloadUserState();
  if (!state.passengerFilter.keyword.trim() && profile.name) {
    // used to tell the user's own tickets from ones booked for others; the filter stays off
    state.passengerFilter.keyword = profile.name;
    savePassengerFilter();
    syncPassengerFilterInputs();
  }
  renderAccountUi();
  if (!session.gmail && gmailClientFor(false)) {
    showGate('gmail');
  } else {
    hideGate();
    showToast(`Signed in as ${profile.email}`);
  }
}

/** Tap on "Allow & find my flights". */
function startGmailAllow(): void {
  const s = getSession();
  if (!s) {
    startSignIn();
    return;
  }
  const client = gmailClientFor(false);
  if (!client) {
    hideGate();
    openOwnKeyModal();
    return;
  }
  const inGate = !document.getElementById('authGate')?.classList.contains('hidden');
  if (inGate) {
    setNote('authGmailNote', null);
    setButtonWaiting('allowGmailBtn', 'Waiting for Google…');
  }
  requestGoogleAccess({ intent: 'gmail-allow', scopes: [GMAIL_SCOPE], loginHint: s.email, clientId: client.clientId })
    .then((token) => afterGmailGranted(token))
    .catch((err) => {
      const closed = err instanceof AuthError && err.code === 'popup_closed';
      if (closed) ownKeyPopupClosedHint(client);
      const keyProblem = ownKeyProblemText(err, client);
      if (inGate) {
        resetButton('allowGmailBtn');
        if (!closed) setNote('authGmailNote', importInsteadNoteHtml(keyProblem || authErrorText(err)));
      } else if (keyProblem) {
        openOwnKeyModal(keyProblem);
      } else if (!closed) {
        openFileImport(withImportHint(authErrorText(err)));
      }
    });
}

function afterGmailGranted(token: GrantedToken): void {
  if (!hasScope(token.scopes, GMAIL_SCOPE)) {
    const msg = 'Gmail access was not granted. Tick the Gmail box on Google’s screen to let StubAtlas find your flights.';
    if (!document.getElementById('authGate')?.classList.contains('hidden')) {
      showGate('gmail');
      setNote('authGmailNote', importInsteadNoteHtml(msg));
    } else {
      openFileImport(withImportHint(msg));
    }
    return;
  }
  updateSession({ gmail: 'allowed' });
  writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'allowed');
  hideGate();
  renderAccountUi();
  goToTab('scanner');
  void runGmailScanWithToken(token);
}

function skipGmail(): void {
  updateSession({ gmail: 'declined' });
  writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'declined');
  hideGate();
  renderAccountUi();
  showToast('You can find flights in Gmail any time from Scan Email');
}

const IMPORT_INSTEAD_HINT = 'You can also import a Gmail export instead.';

/** An error message followed by the hint that a Gmail export can be imported without Gmail access. */
function withImportHint(msg: string): string {
  const text = msg.trim();
  return `${text}${/[.!?]$/.test(text) ? '' : '.'} ${IMPORT_INSTEAD_HINT}`;
}

/** The same, for the permission step's note: the hint is a button that opens the import card. */
function importInsteadNoteHtml(msg: string): string {
  const text = msg.trim();
  return `${escapeHtml(`${text}${/[.!?]$/.test(text) ? '' : '.'}`)} <button type="button" data-import-instead class="font-semibold underline">${IMPORT_INSTEAD_HINT}</button>`;
}

/** Shows the Scan tab's import card (Gmail export, saved emails, PDFs), opened and in view. */
function openFileImport(note?: string): void {
  goToTab('scanner');
  document.getElementById('manualFallbackBody')?.classList.remove('hidden');
  document.getElementById('toggleManualFallbackBtn')?.setAttribute('aria-expanded', 'true');
  window.setTimeout(() => {
    document.getElementById('fileImportCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 60);
  if (note) showToast(note);
}

/** Leaves the permission step without Gmail access and opens the import card. */
function importInsteadOfGmail(): void {
  skipGmail();
  openFileImport();
}

/** Withdraws Gmail permission: stops scanning and removes StubAtlas's access at Google when this tab can. */
async function turnOffGmail(): Promise<void> {
  const removedAtGoogle = hasLiveTokens();
  await revokeAllTokens();
  updateSession({ gmail: 'declined' });
  writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'declined');
  renderAccountUi();
  showToast(
    removedAtGoogle
      ? 'Gmail access turned off and removed from your Google account'
      : 'Gmail access turned off. To remove it at Google too, use “Manage access in your Google Account”.'
  );
}

function continueAsGuest(): void {
  setGuest(true);
  hideGate();
  renderAccountUi();
}

// ---------------------------------------------------------------- Gmail scan

/** Scans the signed-in Gmail (or `loginHint`'s); `other` lets the user pick any account. */
export function scanGmail(loginHint = '', other = false): void {
  const s = getSession();
  const hint = (other ? '' : loginHint || s?.email || '').toLowerCase();
  const otherAccount = other || Boolean(s && hint && hint !== s.email.toLowerCase());
  const client = gmailClientFor(otherAccount);
  if (!client) {
    if (otherAccount) openFileImport('Scanning another Gmail account needs a key made with that account. You can import its Gmail export instead.');
    else openOwnKeyModal();
    return;
  }
  const cached = hint ? cachedToken(GMAIL_SCOPE, hint, client.clientId) : null;
  if (cached) {
    void runGmailScanWithToken(cached);
    return;
  }
  requestGoogleAccess({
    intent: other ? 'gmail-scan-other' : 'gmail-scan',
    scopes: [GMAIL_SCOPE],
    loginHint: hint || undefined,
    prompt: other ? 'select_account' : undefined,
    clientId: client.clientId
  })
    .then((token) => {
      if (!hasScope(token.scopes, GMAIL_SCOPE)) {
        openFileImport(withImportHint('Gmail access was not granted'));
        return;
      }
      if (!other && s && token.loginHint === s.email.toLowerCase() && s.gmail !== 'allowed') {
        updateSession({ gmail: 'allowed' });
        writeLocalString(STORAGE_KEYS.GMAIL_CHOICE, 'allowed');
        renderAccountUi();
      }
      void runGmailScanWithToken(token);
    })
    .catch((err) => {
      const keyProblem = ownKeyProblemText(err, client);
      if (keyProblem) openOwnKeyModal(keyProblem);
      else if (err instanceof AuthError && err.code === 'popup_closed') ownKeyPopupClosedHint(client);
      else openFileImport(withImportHint(authErrorText(err)));
    });
}

/** One Gmail scan or file import at a time. */

async function runGmailScanWithToken(token: GrantedToken): Promise<void> {
  if (scanStatus.running) {
    showToast('A scan is already running. Wait for it to finish.');
    return;
  }
  scanStatus.running = true;
  try {
    const rangeSel = document.getElementById('scanRangeSelect') as HTMLSelectElement | null;
    const scanPdfToggle = document.getElementById('scanPdfToggle') as HTMLInputElement | null;
    const incToggle = document.getElementById('incrementalScanToggle') as HTMLInputElement | null;

    setScanProgress(true, 'Loading worldwide airport & airline catalog...', 5);
    await waitForCatalogs();
    const { email, candidates, stats } = await executeLiveGmailScan({
      accessToken: token.accessToken,
      scanRange: (rangeSel?.value as 'all' | '3y' | '1y') || 'all',
      scanPdfs: scanPdfToggle ? scanPdfToggle.checked : true,
      incremental: incToggle ? incToggle.checked : true,
      keywords: state.scanKeywords,
      passengerFilter: state.passengerFilter,
      existingFlights: state.flights,
      airports: AIRPORTS,
      airlines: AIRLINES,
      onProgress: setScanProgress
    });
    window.setTimeout(() => setScanProgress(false), 1200);
    commitAutoScannedResults(email, candidates, 'Gmail');
    if (stats.authExpired) {
      forgetToken(token.accessToken);
      window.setTimeout(() => {
        showToast(
          `Google access expired after ${stats.scanned.toLocaleString()} emails. Progress is saved — tap Scan again to continue where it stopped.`
        );
      }, 2600);
    } else if (stats.failed > 0) {
      window.setTimeout(() => {
        showToast(`${stats.matched.toLocaleString()} emails checked · ${stats.failed} could not be read (will retry next scan)`);
      }, 2600);
    }
  } catch (err) {
    setScanProgress(false);
    forgetToken(token.accessToken);
    const own = Boolean(token.clientId && token.clientId !== GOOGLE_CLIENT_ID);
    const keyProblem = ownKeyProblemText(err, own ? { clientId: token.clientId as string, own } : null);
    if (keyProblem) {
      openOwnKeyModal(keyProblem);
      return;
    }
    const msg = err instanceof Error ? err.message : 'Gmail could not be read';
    openFileImport(withImportHint(`Gmail scan error: ${msg}`));
  } finally {
    scanStatus.running = false;
  }
}

// ---------------------------------------------------------------- Google Drive backup

export function driveSync(mode: 'backup' | 'restore'): void {
  const s = getSession();
  const hint = (s?.email || '').toLowerCase();
  const cached = hint ? cachedToken(SCOPES.driveAppData, hint) : null;
  if (cached) {
    void runDriveSync(mode, cached);
    return;
  }
  if (!isGoogleSignInConfigured()) {
    showToast('Sign-in with Google isn’t switched on for this site yet');
    return;
  }
  requestGoogleAccess({
    intent: mode === 'backup' ? 'drive-backup' : 'drive-restore',
    scopes: [SCOPES.driveAppData],
    loginHint: hint || undefined
  })
    .then((token) => runDriveSync(mode, token))
    .catch((err) => {
      if (!(err instanceof AuthError && err.code === 'popup_closed')) showToast(authErrorText(err));
    });
}

async function runDriveSync(mode: 'backup' | 'restore', token: GrantedToken): Promise<void> {
  if (!hasScope(token.scopes, SCOPES.driveAppData)) {
    showToast('Google Drive access was not granted');
    return;
  }
  try {
    const result = await runDriveAppDataSync(mode, token.accessToken, state.flights, state.scanKeywords);
    if (mode === 'restore' && result.restoredFlights) {
      state.flights = result.restoredFlights;
      if (result.restoredKeywords) {
        state.scanKeywords = result.restoredKeywords;
        saveScanKeywords();
        renderScanKeywords();
      }
      refreshAll();
      closeSettingsModal();
      showToast(`Restored ${result.count} flights from Google Drive!`);
    } else {
      showToast(`Backed up ${result.count} flights privately to Google Drive!`);
    }
  } catch (err) {
    forgetToken(token.accessToken);
    const msg = err instanceof Error ? err.message : 'Drive sync error';
    showToast(`Drive sync error: ${msg}`);
  }
}

// ---------------------------------------------------------------- sign out

function openSignOutModal(): void {
  const s = getSession();
  if (!s) return;
  const body = document.getElementById('signOutBody');
  if (body) {
    body.textContent = `Your flights stay saved on this device for ${s.email} and come back when you sign in again. ${
      hasLiveTokens()
        ? 'StubAtlas’s access to your Google account is removed.'
        : 'To also remove the Gmail permission you gave StubAtlas, use the Google Account link below.'
    }`;
  }
  const erase = document.getElementById('signOutEraseToggle') as HTMLInputElement | null;
  if (erase) erase.checked = false;
  const modal = document.getElementById('signOutModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
  window.setTimeout(() => document.getElementById('cancelSignOutBtn')?.focus(), 30);
}

function closeSignOutModal(): void {
  const modal = document.getElementById('signOutModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
}

async function confirmSignOut(): Promise<void> {
  const s = getSession();
  const erase = (document.getElementById('signOutEraseToggle') as HTMLInputElement | null)?.checked === true;
  const btn = document.getElementById('confirmSignOutBtn') as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  try {
    await revokeAllTokens();
    if (erase && s) await eraseAccountData(s.sub, state.connectedAccounts.map((a) => a.email));
  } finally {
    if (btn) btn.disabled = false;
  }
  clearSession();
  setGuest(false);
  setStorageAccount(null);
  closeSignOutModal();
  closeSettingsModal();
  setScanProgress(false);
  await reloadUserState();
  renderAccountUi();
  showGate('welcome');
  showToast(erase ? 'Signed out · this account’s data was removed from this device' : 'Signed out');
}

function handleAccountAction(action: string | null): void {
  switch (action) {
    case 'signin':
      closeSettingsModal();
      startSignIn();
      break;
    case 'allow-gmail':
      startGmailAllow();
      break;
    case 'scan':
      closeSettingsModal();
      goToTab('scanner');
      scanGmail();
      break;
    case 'scan-other':
      scanGmail('', true);
      break;
    case 'gmail-off':
      void turnOffGmail();
      break;
    case 'own-key':
      openOwnKeyModal();
      break;
    case 'import-export':
      closeSettingsModal();
      openFileImport();
      break;
    case 'signout':
      openSignOutModal();
      break;
  }
}

// ---------------------------------------------------------------- your own Google key for Gmail

function setOwnKeyNote(text: string | null): void {
  const el = document.getElementById('ownKeyNote');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('hidden', !text);
}

/** Shows the guide to making a Personal mode key, the key in use (if any) and, optionally, what went wrong. */
function openOwnKeyModal(note?: string): void {
  const s = getSession();
  if (!s) {
    startSignIn();
    return;
  }
  const { origin, redirectUri } = ownKeySetupValues(document.baseURI);
  const setText = (id: string, text: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText('ownKeyAccount', s.email);
  setText('ownKeyOrigin', origin);
  setText('ownKeyRedirect', redirectUri);
  setText('ownKeySavedId', state.ownGmailKey || '');
  document.getElementById('ownKeySaved')?.classList.toggle('hidden', !state.ownGmailKey);
  const save = document.getElementById('saveOwnKeyBtn');
  if (save) save.textContent = state.ownGmailKey ? 'Use this key instead and find my flights' : 'Save and find my flights';
  setOwnKeyNote(note || null);
  const modal = document.getElementById('ownKeyModal');
  modal?.classList.remove('hidden');
  modal?.classList.add('flex');
  window.setTimeout(() => document.getElementById('ownKeyTitle')?.focus({ preventScroll: true }), 30);
}

function closeOwnKeyModal(): void {
  const modal = document.getElementById('ownKeyModal');
  modal?.classList.add('hidden');
  modal?.classList.remove('flex');
}

/** Saves the pasted Client ID for this account and starts a scan inside the same tap (popup rules). */
function saveOwnKey(e: Event): void {
  e.preventDefault();
  const input = document.getElementById('ownKeyInput') as HTMLInputElement | null;
  const check = checkOwnClientId(input?.value || '');
  if (!check.ok) {
    setOwnKeyNote(ownKeyErrorText(check.error));
    input?.focus();
    return;
  }
  if (!getSession()) return;
  const previous = state.ownGmailKey;
  if (previous && previous !== check.clientId) void revokeTokens(forgetTokensFor(previous));
  state.ownGmailKey = check.clientId;
  const keyName = STORAGE_KEYS.GMAIL_KEY;
  void saveUserValue(keyName, check.clientId).then(() => settingsSignal?.announce(keyName));
  if (input) input.value = '';
  closeOwnKeyModal();
  closeSettingsModal();
  renderAccountUi();
  goToTab('scanner');
  scanGmail();
}

/** Stops using the key: its tokens in this tab are dropped and revoked, and it is deleted from the device. */
function removeOwnKey(): void {
  const key = state.ownGmailKey;
  if (!key) return;
  state.ownGmailKey = null;
  void revokeTokens(forgetTokensFor(key));
  const keyName = STORAGE_KEYS.GMAIL_KEY;
  void deleteUserValue(keyName).then(() => settingsSignal?.announce(keyName));
  closeOwnKeyModal();
  renderAccountUi();
  showToast('Your Google key was removed from StubAtlas. To delete it at Google, delete its project in Google Cloud.');
}

/** Tells other open tabs when this one saves or removes the account's own Google key. */
let settingsSignal: ChangeSignal | null = null;

/** Another tab saved or removed this account's own Google key: use what's stored now. */
async function reloadOwnKey(): Promise<void> {
  const stored = await loadUserValue<unknown>(STORAGE_KEYS.GMAIL_KEY);
  const check = typeof stored === 'string' ? checkOwnClientId(stored) : null;
  const next = check?.ok ? check.clientId : null;
  const previous = state.ownGmailKey;
  if (next === previous) return;
  // the other tab already revoked the old key's access at Google; just stop using its tokens here
  if (previous) forgetTokensFor(previous);
  state.ownGmailKey = next;
  renderAccountUi();
}

function bindOwnKeyEvents(): void {
  settingsSignal = createChangeSignal('stubatlas-settings', (key) => {
    if (key === STORAGE_KEYS.GMAIL_KEY) void reloadOwnKey();
  });
  const modal = document.getElementById('ownKeyModal');
  document.getElementById('ownKeyForm')?.addEventListener('submit', saveOwnKey);
  document.getElementById('removeOwnKeyBtn')?.addEventListener('click', removeOwnKey);
  document.getElementById('closeOwnKeyBtn')?.addEventListener('click', closeOwnKeyModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      closeOwnKeyModal();
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('[data-own-key-import]')) {
      closeOwnKeyModal();
      closeSettingsModal();
      openFileImport();
      return;
    }
    const copy = target.closest('[data-copy-from]');
    if (!copy) return;
    const text = document.getElementById(copy.getAttribute('data-copy-from') || '')?.textContent || '';
    if (!text) return;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => showToast('Copied'), () => fallbackCopy(text));
    else fallbackCopy(text);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal?.classList.contains('hidden')) closeOwnKeyModal();
  });
}

export function bindAccountEvents(): void {
  bindOwnKeyEvents();
  document.getElementById('googleSignInBtn')?.addEventListener('click', startSignIn);
  document.getElementById('continueGuestBtn')?.addEventListener('click', continueAsGuest);
  document.getElementById('allowGmailBtn')?.addEventListener('click', startGmailAllow);
  document.getElementById('skipGmailBtn')?.addEventListener('click', skipGmail);
  document.getElementById('importInsteadBtn')?.addEventListener('click', importInsteadOfGmail);
  document.getElementById('authGmailNote')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-import-instead]')) importInsteadOfGmail();
  });
  document.getElementById('authGateNote')?.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('[data-copy-link]')) return;
    const link = window.location.href.split('#')[0];
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(link).then(() => showToast('Link copied'), () => fallbackCopy(link));
    } else {
      fallbackCopy(link);
    }
  });
  document.getElementById('accountBtn')?.addEventListener('click', () => {
    if (getSession()) openSettingsModal();
    else startSignIn();
  });
  ['accountSection', 'gmailConnectPanel'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-account-action]');
      if (btn) handleAccountAction(btn.getAttribute('data-account-action'));
    });
  });
  document.getElementById('confirmSignOutBtn')?.addEventListener('click', () => void confirmSignOut());
  document.getElementById('cancelSignOutBtn')?.addEventListener('click', closeSignOutModal);
  document.getElementById('signOutModal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeSignOutModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('signOutModal')?.classList.contains('hidden')) closeSignOutModal();
  });
  // another tab signed in or out: follow it so two tabs never write to different accounts
  window.addEventListener('storage', (e) => {
    if (e.key === 'aerolog_session_v1') window.location.reload();
  });
}

/** Startup: finish a sign-in that came back through a full-page redirect, else show what's needed. */
export async function initAccount(): Promise<void> {
  await restoreTabTokens();
  removeLegacyClientId();
  preloadGoogleSignIn();
  renderAccountUi();
  let pendingReply = false;
  try {
    pendingReply = Boolean(sessionStorage.getItem('aerolog_oauth_result')) || /(^#|&)(access_token|error)=/.test(window.location.hash);
  } catch {
    pendingReply = false;
  }
  if (!pendingReply) {
    showGateIfNeeded();
    return;
  }
  showGate('busy', 'Finishing sign-in…');
  const outcome = await consumeRedirectResult();
  if (!outcome) {
    showGateIfNeeded();
    return;
  }
  if (outcome.error) {
    const msg = escapeHtml(outcome.error.message);
    if (outcome.intent === 'signin' || !getSession()) {
      showGate('welcome');
      if (outcome.error.code !== 'access_denied' || outcome.intent !== 'signin') setNote('authGateNote', msg);
    } else if (outcome.intent === 'gmail-allow') {
      showGate('gmail');
      const keyProblem = redirectKeyProblem({ clientId: outcome.clientId, code: outcome.error.code }, state.ownGmailKey);
      setNote('authGmailNote', importInsteadNoteHtml(keyProblem || outcome.error.message));
    } else {
      showGateIfNeeded();
      const keyProblem =
        outcome.intent === 'gmail-scan' ? redirectKeyProblem({ clientId: outcome.clientId, code: outcome.error.code }, state.ownGmailKey) : null;
      if (keyProblem) openOwnKeyModal(keyProblem);
      else showToast(outcome.error.message);
    }
    return;
  }
  const token = outcome.token as GrantedToken;
  switch (outcome.intent) {
    case 'signin':
      await completeSignIn(token);
      return;
    case 'gmail-allow':
      afterGmailGranted(token);
      return;
    case 'gmail-scan':
    case 'gmail-scan-other':
      showGateIfNeeded();
      goToTab('scanner');
      if (hasScope(token.scopes, GMAIL_SCOPE)) void runGmailScanWithToken(token);
      else showToast('Gmail access was not granted');
      return;
    case 'drive-backup':
    case 'drive-restore':
      showGateIfNeeded();
      void runDriveSync(outcome.intent === 'drive-backup' ? 'backup' : 'restore', token);
      return;
  }
}

