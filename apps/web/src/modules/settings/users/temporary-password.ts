import { PASSWORD_MIN_LENGTH } from '@erp/shared';

/**
 * Under every "Temporary password" field (new user, reset password). The field is plain text, not
 * a password input: the admin has to read it back to the user, and the browser must not offer to
 * save another person's password in the admin's password manager.
 */
export const TEMPORARY_PASSWORD_NOTE = `At least ${String(PASSWORD_MIN_LENGTH)} characters. Tell the user this password; they must change it at first login.`;
