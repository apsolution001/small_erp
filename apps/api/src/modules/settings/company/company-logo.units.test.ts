/**
 * Company logo pieces without a database: the magic-byte check and the disk storage (paths stay
 * inside the company folder, writes are atomic, names are generated).
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectLogoImage, LOGO_MAX_BYTES } from './company-logo.image.js';
import {
  deleteLogoFile,
  isLogoFileName,
  readLogoFile,
  requireStorageRoot,
  writeLogoFile,
} from './company-logo.storage.js';
import { GIF, JPEG, PNG, SVG, WEBP } from './company-logo.test-support.js';

const COMPANY_ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';

describe('detectLogoImage', () => {
  it('recognises PNG, JPEG and WebP by their first bytes', () => {
    expect(detectLogoImage(PNG)).toEqual({ extension: 'png', contentType: 'image/png' });
    expect(detectLogoImage(JPEG)).toEqual({ extension: 'jpg', contentType: 'image/jpeg' });
    expect(detectLogoImage(WEBP)).toEqual({ extension: 'webp', contentType: 'image/webp' });
  });

  it('refuses SVG, GIF, text, an empty file and a RIFF file that is not WebP', () => {
    expect(detectLogoImage(SVG)).toBeNull();
    expect(detectLogoImage(GIF)).toBeNull();
    expect(detectLogoImage(Buffer.from('just some text pretending to be a .png'))).toBeNull();
    expect(detectLogoImage(new Uint8Array())).toBeNull();
    const wave = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]);
    expect(detectLogoImage(wave)).toBeNull();
    // A truncated PNG signature is not a PNG.
    expect(detectLogoImage(PNG.subarray(0, 5))).toBeNull();
  });

  it('refuses more than 1 MB even with a valid signature', () => {
    const big = Buffer.concat([PNG, Buffer.alloc(LOGO_MAX_BYTES + 1 - PNG.length)]);
    expect(detectLogoImage(big)).toBeNull();
    const exact = Buffer.concat([PNG, Buffer.alloc(LOGO_MAX_BYTES - PNG.length)]);
    expect(detectLogoImage(exact)?.extension).toBe('png');
  });
});

describe('logo storage', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'erp-logo-units-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('writes under <root>/<companyId>/ with a generated name, reads it back, deletes it', async () => {
    const fileName = await writeLogoFile(root, COMPANY_ID, PNG, 'png');
    expect(isLogoFileName(fileName)).toBe(true);
    expect(await readdir(join(root, COMPANY_ID))).toEqual([fileName]);

    const stored = await readLogoFile(root, COMPANY_ID, fileName);
    expect(stored?.type.contentType).toBe('image/png');
    expect(stored?.bytes.equals(PNG)).toBe(true);

    await deleteLogoFile(root, COMPANY_ID, fileName);
    expect(await readdir(join(root, COMPANY_ID))).toEqual([]);
    expect(await readLogoFile(root, COMPANY_ID, fileName)).toBeNull();
    // Deleting a file that is already gone is fine.
    await expect(deleteLogoFile(root, COMPANY_ID, fileName)).resolves.toBeUndefined();
  });

  it('never builds a path from an unexpected company id or file name', async () => {
    await expect(writeLogoFile(root, '../escape', PNG, 'png')).rejects.toThrow(/company id/);
    await expect(readLogoFile(root, COMPANY_ID, '../../etc/passwd')).rejects.toThrow(/file name/);
    await expect(deleteLogoFile(root, COMPANY_ID, 'logo-abc.svg')).rejects.toThrow(/file name/);
    expect(isLogoFileName(`logo-${'a'.repeat(32)}.png`)).toBe(true);
    expect(isLogoFileName(`logo-${'a'.repeat(32)}.svg`)).toBe(false);
    expect(isLogoFileName(`../logo-${'a'.repeat(32)}.png`)).toBe(false);
  });

  it('requires an absolute storage root', () => {
    expect(() => requireStorageRoot(undefined)).toThrow(/not configured/);
    expect(() => requireStorageRoot('relative/files')).toThrow(/not configured/);
    expect(requireStorageRoot(root)).toBe(root);
  });
});
