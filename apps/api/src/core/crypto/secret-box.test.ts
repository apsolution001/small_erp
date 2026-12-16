/**
 * SecretBox (AES-256-GCM): a round trip, a fresh IV per seal, and every way a sealed value must
 * refuse to open (other key, other context, a changed byte, a foreign format). Also the key check
 * the config schema uses.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSecretBox, decodeSecretKey, SecretBoxError } from './secret-box.js';

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('base64');
const CONTEXT = 'platform_email_settings.password';

describe('decodeSecretKey', () => {
  it('accepts 32 bytes in standard or URL-safe base64, with or without padding', () => {
    const bytes = randomBytes(32);
    expect(decodeSecretKey(bytes.toString('base64'))).toEqual(bytes);
    expect(decodeSecretKey(bytes.toString('base64url'))).toEqual(bytes);
    expect(decodeSecretKey(`  ${bytes.toString('base64')}  `)).toEqual(bytes);
  });

  it.each([
    ['empty', ''],
    ['16 bytes', randomBytes(16).toString('base64')],
    ['48 bytes', randomBytes(48).toString('base64')],
    ['not base64', 'replace-with-32-random-bytes-in-base64!'],
    ['a placeholder', 'replace-with-a-random-key'],
  ])('refuses %s', (_label, text) => {
    expect(decodeSecretKey(text)).toBeNull();
  });
});

describe('createSecretBox', () => {
  it('refuses a key that is not 32 bytes', () => {
    expect(() => createSecretBox('short')).toThrow(SecretBoxError);
  });

  it('opens what it sealed, including non-ASCII text', () => {
    const box = createSecretBox(KEY);
    for (const secret of ['abcd efgh ijkl mnop', 'pässwörd-₹-🔑', 'x']) {
      expect(box.open(box.seal(secret, CONTEXT), CONTEXT)).toBe(secret);
    }
  });

  it('never stores the plain text and uses a fresh IV every time', () => {
    const box = createSecretBox(KEY);
    const first = box.seal('same-password', CONTEXT);
    const second = box.seal('same-password', CONTEXT);
    expect(first).not.toBe(second);
    expect(first).not.toContain('same-password');
    expect(first).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it('refuses another key, another context, a changed byte and foreign formats', () => {
    const box = createSecretBox(KEY);
    const sealed = box.seal('secret', CONTEXT);
    expect(() => createSecretBox(OTHER_KEY).open(sealed, CONTEXT)).toThrow(SecretBoxError);
    expect(() => box.open(sealed, 'some_other.column')).toThrow(SecretBoxError);

    const parts = sealed.split('.');
    const data = Buffer.from(parts[3] ?? '', 'base64url');
    data[0] = (data[0] ?? 0) ^ 0xff;
    const tampered = [parts[0], parts[1], parts[2], data.toString('base64url')].join('.');
    expect(() => box.open(tampered, CONTEXT)).toThrow(SecretBoxError);

    for (const foreign of ['', 'plain-text', `v2.${parts.slice(1).join('.')}`, `${sealed}.x`]) {
      expect(() => box.open(foreign, CONTEXT)).toThrow(SecretBoxError);
    }
  });

  it('error messages never contain the secret', () => {
    const box = createSecretBox(KEY);
    const sealed = box.seal('very-secret-value', CONTEXT);
    try {
      createSecretBox(OTHER_KEY).open(sealed, CONTEXT);
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain('very-secret-value');
      expect(String(error)).not.toContain(sealed);
    }
  });
});
