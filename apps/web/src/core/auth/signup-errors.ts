import { isApiError } from '../api/api-error';

/** The message when the server says the sign-up must be started again, else `null`. */
export function signupExpiredMessage(error: unknown): string | null {
  return isApiError(error) && error.code === 'signup_expired' ? error.message : null;
}
