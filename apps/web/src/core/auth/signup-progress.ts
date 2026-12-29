/**
 * Where an unfinished sign-up stands, kept in sessionStorage so a refresh on step 2 or 3 goes on
 * from there. It holds the sign-up token (this tab only) and the typed details, NEVER the password.
 * It is cleared when the sign-up is done, expires or the user goes back to change the email.
 */
import { SIGNUP_VALID_HOURS, type SignupStarted } from '@erp/shared';

export interface SignupDetails {
  name: string;
  email: string;
  mobile: string;
}

export interface SignupProgress {
  details: SignupDetails;
  token: string;
  /** The email address the code went to, as the server wrote it. */
  sentTo: string;
  /** When a new code may be asked for (ms since 1970). */
  resendAt: number;
  startedAt: number;
  /** The code was accepted: the organization step is next. */
  verified: boolean;
}

const KEY = 'small-erp:signup';
const VALID_MS = SIGNUP_VALID_HOURS * 60 * 60_000;

export const EMPTY_DETAILS: SignupDetails = { name: '', email: '', mobile: '' };

export function progressFromStart(
  details: SignupDetails,
  started: SignupStarted,
  now: number,
): SignupProgress {
  return {
    details,
    token: started.token,
    sentTo: started.email,
    resendAt: now + started.resendAfterSeconds * 1000,
    startedAt: now,
    verified: false,
  };
}

/** `sessionStorage`, or null where reading it throws (blocked storage). */
function browserStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function isProgress(value: unknown): value is SignupProgress {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Partial<Record<keyof SignupProgress, unknown>>;
  return (
    typeof entry.token === 'string' &&
    typeof entry.sentTo === 'string' &&
    typeof entry.resendAt === 'number' &&
    typeof entry.startedAt === 'number' &&
    typeof entry.verified === 'boolean' &&
    typeof entry.details === 'object' &&
    entry.details !== null
  );
}

export function clearSignupProgress(): void {
  browserStorage()?.removeItem(KEY);
}

export function saveSignupProgress(progress: SignupProgress): void {
  try {
    browserStorage()?.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Storage full or blocked: the sign-up still works, only a refresh starts it again.
  }
}

/** The stored sign-up; `expired` when there was one but its time is over. */
export function loadSignupProgress(now: number): {
  progress: SignupProgress | null;
  expired: boolean;
} {
  const text = browserStorage()?.getItem(KEY) ?? null;
  if (text === null) return { progress: null, expired: false };
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    stored = null;
  }
  if (!isProgress(stored)) {
    clearSignupProgress();
    return { progress: null, expired: false };
  }
  if (now - stored.startedAt >= VALID_MS) {
    clearSignupProgress();
    return { progress: null, expired: true };
  }
  return { progress: stored, expired: false };
}
