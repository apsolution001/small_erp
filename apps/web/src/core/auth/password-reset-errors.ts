import { isApiError } from '../api/api-error';

/** The message when the server says the reset must be started again, else `null`. */
export function resetExpiredMessage(error: unknown): string | null {
  return isApiError(error) && error.code === 'password_reset_expired' ? error.message : null;
}
