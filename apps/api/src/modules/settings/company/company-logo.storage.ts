/**
 * Company logo files on our own server disk (TECH-STACK "File storage", multi-tenant-rules skill):
 *
 *   <FILE_STORAGE_DIR>/<companyId>/logo-<32 random hex>.<png|jpg|webp>
 *
 * - The company folder comes from the session's company id only; the file name is generated here,
 *   never taken from the upload. Both are checked against strict patterns before any path is built,
 *   so nothing (not even a tampered database value) can point outside the company's folder.
 * - A new file is written to a temporary name in the same folder and then renamed, so a reader
 *   never sees half a file and a failed write leaves no logo behind.
 * - Users never get a direct link: `GET /api/settings/company/logo` reads the file and sends it.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import { LOGO_IMAGE_TYPES, type LogoExtension, type LogoImageType } from './company-logo.image.js';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Absolute root of uploaded files (`FILE_STORAGE_DIR` resolved at startup), decorated by
     * `fileStoragePlugin` below. The logo routes read it per request and refuse to work (500,
     * logged) while it is missing.
     */
    readonly fileStorageDir: string;
  }
}

const COMPANY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOGO_FILE_NAME = /^logo-[0-9a-f]{32}\.(png|jpg|webp)$/;
/** Owner read/write, group read; nobody else. */
const FILE_MODE = 0o640;

/** A stored logo: its bytes and how to send them. */
export interface StoredLogo {
  bytes: Buffer;
  type: LogoImageType;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function randomHex(): string {
  return randomBytes(16).toString('hex');
}

/** True for a file name this module generated (`logo-<hex>.<ext>`). */
export function isLogoFileName(fileName: string): boolean {
  return LOGO_FILE_NAME.test(fileName);
}

/** The file storage root, checked: it must be configured and absolute. */
export function requireStorageRoot(root: string | undefined): string {
  if (root === undefined || root === '' || !isAbsolute(root)) {
    throw new Error('File storage is not configured: app.fileStorageDir must be an absolute path');
  }
  return root;
}

function companyFolder(root: string, companyId: string): string {
  if (!COMPANY_ID.test(companyId)) throw new Error(`Refusing a non-uuid company id for file paths`);
  return join(requireStorageRoot(root), companyId.toLowerCase());
}

function logoPath(root: string, companyId: string, fileName: string): string {
  if (!isLogoFileName(fileName)) throw new Error(`Refusing an unexpected logo file name`);
  return join(companyFolder(root, companyId), fileName);
}

/** Writes `bytes` as a new logo file of the company; returns its file name. */
export async function writeLogoFile(
  root: string,
  companyId: string,
  bytes: Uint8Array,
  extension: LogoExtension,
): Promise<string> {
  const folder = companyFolder(root, companyId);
  const fileName = `logo-${randomHex()}.${extension}`;
  const temporary = join(folder, `.upload-${randomHex()}.tmp`);
  await mkdir(folder, { recursive: true });
  try {
    // `wx`: fail rather than overwrite, even with a random name.
    await writeFile(temporary, bytes, { flag: 'wx', mode: FILE_MODE });
    await rename(temporary, join(folder, fileName));
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return fileName;
}

/** The company's logo file, or null when it is not on disk. */
export async function readLogoFile(
  root: string,
  companyId: string,
  fileName: string,
): Promise<StoredLogo | null> {
  const path = logoPath(root, companyId, fileName);
  const extension = fileName.slice(fileName.lastIndexOf('.') + 1) as LogoExtension;
  try {
    return { bytes: await readFile(path), type: LOGO_IMAGE_TYPES[extension] };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** Deletes one logo file of the company; a file already gone is fine. */
export async function deleteLogoFile(
  root: string,
  companyId: string,
  fileName: string,
): Promise<void> {
  await rm(logoPath(root, companyId, fileName), { force: true });
}

export interface FileStoragePluginOptions {
  /** `FILE_STORAGE_DIR` from the config; resolved to an absolute path once, here. */
  root: string;
}

/**
 * Decorates `app.fileStorageDir`. Registered once by `buildApp`:
 *
 *   await app.register(fileStoragePlugin, { root: config.FILE_STORAGE_DIR });
 */
const fileStorage: FastifyPluginCallback<FileStoragePluginOptions> = (app, options, done) => {
  app.decorate('fileStorageDir', resolve(options.root));
  done();
};

export const fileStoragePlugin = fp(fileStorage, { name: 'erp-file-storage', fastify: '5.x' });
