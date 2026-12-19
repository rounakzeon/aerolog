import type { GoogleProfile } from './oauthCore';
import { GUEST_KEY, SESSION_KEY } from '../storage/db';

/** The signed-in account as remembered on this device. Never holds a token. */
export interface Session extends GoogleProfile {
  signedInAt: string;
  /** The answer to "Allow StubAtlas to scan Gmail for flights?"; unset until asked. */
  gmail?: 'allowed' | 'declined';
}

export function getSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') as Session | null;
    if (!s || typeof s.sub !== 'string' || typeof s.email !== 'string') return null;
    return s;
  } catch {
    return null;
  }
}

export function saveSession(s: Session): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    localStorage.removeItem(GUEST_KEY);
  } catch {
    // storage full or blocked: the user stays signed in until the page is closed
  }
}

export function updateSession(patch: Partial<Session>): Session | null {
  const s = getSession();
  if (!s) return null;
  const next = { ...s, ...patch };
  saveSession(next);
  return next;
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

export function isGuest(): boolean {
  try {
    return localStorage.getItem(GUEST_KEY) === '1';
  } catch {
    return false;
  }
}

export function setGuest(on: boolean): void {
  try {
    if (on) localStorage.setItem(GUEST_KEY, '1');
    else localStorage.removeItem(GUEST_KEY);
  } catch {
    // ignore
  }
}
