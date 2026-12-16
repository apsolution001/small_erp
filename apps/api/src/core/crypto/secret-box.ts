/**
 * Encrypts secrets the app must read back later (the SMTP password of the email settings), so a
 * database dump or backup alone does not hand them out. AES-256-GCM from `node:crypto`; the key is
 * `SETTINGS_ENCRYPTION_KEY` (32 random bytes, base64), checked at boot by the config schema.
 *
 *   const box = createSecretBox(config.SETTINGS_ENCRYPTION_KEY);
 *   const sealed = box.seal(password, SMTP_PASSWORD_CONTEXT);   // store this text
 *   const password = box.open(sealed, SMTP_PASSWORD_CONTEXT);  // throws SecretBoxError if wrong
 *
 * Stored text: `v1.<iv>.<tag>.<ciphertext>` (base64url parts). A fresh random 12-byte IV per seal,
 * a 16-byte auth tag, and the `context` as additional authenticated data: a value sealed for one
 * purpose cannot be copied into another column and opened there. `v1` lets a later key rotation
 * tell old values apart.
 *
 * Never log a sealed or opened value, and never put either into an error message.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
export const SECRET_KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A sealed value that cannot be opened: wrong key, wrong context, damaged or not ours. */
export class SecretBoxError extends Error {
  override readonly name = 'SecretBoxError';
}

export interface SecretBox {
  /** Encrypts `plaintext` for `context` (what the value is, e.g. `platform_email_settings.password`). */
  seal(plaintext: string, context: string): string;
  /** Decrypts a value from `seal` with the same `context`; throws `SecretBoxError` otherwise. */
  open(sealed: string, context: string): string;
}

/**
 * The 32 key bytes from their base64 text (standard or URL-safe alphabet, padding optional), or
 * `null` when the text is not base64 of exactly 32 bytes. Used by the config schema.
 */
export function decodeSecretKey(text: string): Buffer | null {
  const value = text.trim();
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return bytes.length === SECRET_KEY_BYTES ? bytes : null;
}

function part(text: string | undefined, bytes?: number): Buffer {
  if (text === undefined || !/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new SecretBoxError('The sealed value is damaged');
  }
  const buffer = Buffer.from(text, 'base64url');
  if (bytes !== undefined && buffer.length !== bytes) {
    throw new SecretBoxError('The sealed value is damaged');
  }
  return buffer;
}

export function createSecretBox(keyText: string): SecretBox {
  const key = decodeSecretKey(keyText);
  if (key === null) {
    throw new SecretBoxError(`The key must be ${String(SECRET_KEY_BYTES)} bytes, base64`);
  }

  return {
    seal(plaintext, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(context, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return [
        VERSION,
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        ciphertext.toString('base64url'),
      ].join('.');
    },

    open(sealed, context) {
      const [version, ivText, tagText, dataText, ...rest] = sealed.split('.');
      if (version !== VERSION || rest.length > 0) {
        throw new SecretBoxError('The sealed value has an unknown format');
      }
      const iv = part(ivText, IV_BYTES);
      const tag = part(tagText, TAG_BYTES);
      const data = part(dataText);
      try {
        const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        // GCM refuses a wrong key, wrong context or any changed byte; the cause says nothing more.
        throw new SecretBoxError('The sealed value cannot be opened with this key');
      }
    },
  };
}
