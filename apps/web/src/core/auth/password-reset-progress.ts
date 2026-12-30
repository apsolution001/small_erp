import type { PasswordResetStarted } from '@erp/shared';

/** Where the reset stands. Kept in memory only: a refresh starts it again. */
export interface PasswordResetProgress {
  token: string;
  /** The email address as the server wrote it. */
  email: string;
  /** When a new code may be asked for (ms since 1970). */
  resendAt: number;
  /** The code was accepted: the new password is next. */
  verified: boolean;
}

export function resetProgressOf(started: PasswordResetStarted, now: number): PasswordResetProgress {
  return {
    token: started.token,
    email: started.email,
    resendAt: now + started.resendAfterSeconds * 1000,
    verified: false,
  };
}
