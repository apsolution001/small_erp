/**
 * Company logo pieces without a database: the magic-byte check and the disk storage (paths stay
 * inside the company folder, writes are atomic, names are generated).
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requireStorageRoot } from '../../../core/files/file-storage.js';
import { detectImage, IMAGE_MAX_BYTES } from '../../../core/files/image-type.js';
import { logoStore } from './company-logo.storage.js';
import { GIF, JPEG, PNG, SVG, WEBP } from './company-logo.test-support.js';

const COMPANY_ID = '7e8f9a0b-1c2d-4e3f-8a5b-6c7d8e9f0a1b';

describe('detectImage', () => {
  it('recognises PNG, JPEG and WebP by their first bytes', () => {
    expect(detectImage(PNG)).toEqual({ extension: 'png', contentType: 'image/png' });
    expect(detectImage(JPEG)).toEqual({ extension: 'jpg', contentType: 'image/jpeg' });
    expect(detectImage(WEBP)).toEqual({ extension: 'webp', contentType: 'image/webp' });
  });

  it('refuses SVG, GIF, text, an empty file and a RIFF file that is not WebP', () => {
    expect(detectImage(SVG)).toBeNull();
    expect(detectImage(GIF)).toBeNull();
    expect(detectImage(Buffer.from('just some text pretending to be a .png'))).toBeNull();
    expect(detectImage(new Uint8Array())).toBeNull();
    const wave = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]);
    expect(detectImage(wave)).toBeNull();
    // A truncated PNG signature is not a PNG.
    expect(detectImage(PNG.subarray(0, 5))).toBeNull();
  });

  it('refuses more than 1 MB even with a valid signature', () => {
    const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES + 1 - PNG.length)]);
    expect(detectImage(big)).toBeNull();
    const exact = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES - PNG.length)]);
    expect(detectImage(exact)?.extension).toBe('png');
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
    const fileName = await logoStore.write(root, COMPANY_ID, PNG, 'png');
    expect(logoStore.isFileName(fileName)).toBe(true);
    expect(await readdir(join(root, COMPANY_ID))).toEqual([fileName]);

    const stored = await logoStore.read(root, COMPANY_ID, fileName);
    expect(stored?.type.contentType).toBe('image/png');
    expect(stored?.bytes.equals(PNG)).toBe(true);

    await logoStore.remove(root, COMPANY_ID, fileName);
    expect(await readdir(join(root, COMPANY_ID))).toEqual([]);
    expect(await logoStore.read(root, COMPANY_ID, fileName)).toBeNull();
    // Deleting a file that is already gone is fine.
    await expect(logoStore.remove(root, COMPANY_ID, fileName)).resolves.toBeUndefined();
  });

  it('never builds a path from an unexpected company id or file name', async () => {
    await expect(logoStore.write(root, '../escape', PNG, 'png')).rejects.toThrow(/company id/);
    await expect(logoStore.read(root, COMPANY_ID, '../../etc/passwd')).rejects.toThrow(/file name/);
    await expect(logoStore.remove(root, COMPANY_ID, 'logo-abc.svg')).rejects.toThrow(/file name/);
    expect(logoStore.isFileName(`logo-${'a'.repeat(32)}.png`)).toBe(true);
    expect(logoStore.isFileName(`logo-${'a'.repeat(32)}.svg`)).toBe(false);
    expect(logoStore.isFileName(`../logo-${'a'.repeat(32)}.png`)).toBe(false);
  });

  it('requires an absolute storage root', () => {
    expect(() => requireStorageRoot(undefined)).toThrow(/not configured/);
    expect(() => requireStorageRoot('relative/files')).toThrow(/not configured/);
    expect(requireStorageRoot(root)).toBe(root);
  });
});
