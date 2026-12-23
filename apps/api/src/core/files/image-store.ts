/**
 * One kind of company picture on disk (multi-tenant-rules skill "Files"):
 *
 *   <FILE_STORAGE_DIR>/<companyId>/<prefix>-<32 random hex>.<png|jpg|webp>
 *
 *   const photos = imageStore({ prefix: 'item-photo', what: 'item photo' });
 *
 * - The company folder comes from the session's company id only; the file name is generated here,
 *   never taken from the upload. Both are checked against strict patterns before any path is built,
 *   so nothing (not even a tampered database value) can point outside the company's folder.
 * - A new file is written to a temporary name in the same folder and then renamed, so a reader
 *   never sees half a file and a failed write leaves nothing behind.
 * - `replace` holds the safe order of a change: write the file, save the row, delete the old file.
 * - Users never get a direct link: a route reads the file and sends it (`sendImage`).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requireStorageRoot, type FileStorage } from './file-storage.js';
import { IMAGE_TYPES, type ImageExtension, type ImageType } from './image-type.js';

const COMPANY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GENERATED_NAME = /^([a-z]+(?:-[a-z]+)*)-[0-9a-f]{32}\.(png|jpg|webp)$/;
/** Owner read/write, group read; nobody else. */
const FILE_MODE = 0o640;

/** A stored image: its bytes and how to send them. */
export interface StoredImage {
  bytes: Buffer;
  type: ImageType;
}

/** An uploaded image whose type was read from its bytes (`readImageUpload`). */
export interface UploadedImage {
  bytes: Uint8Array;
  type: ImageType;
}

/** What saving the row answers: the caller's result and the file name it replaced. */
export interface SavedImage<T> {
  result: T;
  previous: string | null;
}

export interface ImageStore {
  /** True for a file name this store generated (`<prefix>-<hex>.<ext>`). */
  isFileName: (fileName: string) => boolean;
  /** Writes `bytes` as a new file of the company; returns its file name. */
  write: (
    root: string,
    companyId: string,
    bytes: Uint8Array,
    extension: ImageExtension,
  ) => Promise<string>;
  /** The company's file, or null when it is not on disk. */
  read: (root: string, companyId: string, fileName: string) => Promise<StoredImage | null>;
  /** Deletes one file of the company; a file already gone is fine. */
  remove: (root: string, companyId: string, fileName: string) => Promise<void>;
  /** Deletes a file no row points at any more; failures are logged, never thrown. */
  discard: (files: FileStorage, companyId: string, fileName: string) => Promise<void>;
  /** The file a row points at, or null; a file that is gone from disk is logged. */
  load: (files: FileStorage, companyId: string, fileName: string) => Promise<StoredImage | null>;
  /**
   * Stores `image` and lets `save` point the row at the new file name in one transaction. Only
   * after that commit is the previous file deleted, so the database never points at a missing
   * file. If `save` fails, the new file is deleted again.
   */
  replace: <T>(
    files: FileStorage,
    companyId: string,
    image: UploadedImage,
    save: (fileName: string) => Promise<SavedImage<T>>,
  ) => Promise<T>;
}

export interface ImageStoreOptions {
  /** Start of every file name: lower-case words joined by `-` (`logo`, `item-photo`). */
  prefix: string;
  /** What the picture is, for log and error messages (`company logo`). */
  what: string;
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function randomHex(): string {
  return randomBytes(16).toString('hex');
}

function companyFolder(root: string, companyId: string): string {
  if (!COMPANY_ID.test(companyId)) throw new Error('Refusing a non-uuid company id for file paths');
  return join(requireStorageRoot(root), companyId.toLowerCase());
}

/** Writes to a temporary name in `folder`, then renames to `fileName`. */
async function writeAtomically(folder: string, fileName: string, bytes: Uint8Array): Promise<void> {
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
}

async function readImage(path: string): Promise<StoredImage | null> {
  const extension = path.slice(path.lastIndexOf('.') + 1) as ImageExtension;
  try {
    return { bytes: await readFile(path), type: IMAGE_TYPES[extension] };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

type FileAccess = Pick<ImageStore, 'isFileName' | 'write' | 'read' | 'remove'>;

/** The disk side: every path is built from a checked company id and a checked file name. */
function fileAccess({ prefix, what }: ImageStoreOptions): FileAccess {
  const isFileName = (fileName: string) => GENERATED_NAME.exec(fileName)?.[1] === prefix;
  const pathOf = (root: string, companyId: string, fileName: string) => {
    if (!isFileName(fileName)) throw new Error(`Refusing an unexpected ${what} file name`);
    return join(companyFolder(root, companyId), fileName);
  };
  return {
    isFileName,
    write: async (root, companyId, bytes, extension) => {
      const fileName = `${prefix}-${randomHex()}.${extension}`;
      await writeAtomically(companyFolder(root, companyId), fileName, bytes);
      return fileName;
    },
    read: async (root, companyId, fileName) => readImage(pathOf(root, companyId, fileName)),
    remove: async (root, companyId, fileName) => {
      await rm(pathOf(root, companyId, fileName), { force: true });
    },
  };
}

export function imageStore(options: ImageStoreOptions): ImageStore {
  const { what } = options;
  const access = fileAccess(options);

  const discard: ImageStore['discard'] = async (files, companyId, fileName) => {
    try {
      await access.remove(files.root, companyId, fileName);
    } catch (error) {
      files.log.error({ err: error, companyId, fileName }, `${what}: could not delete a file`);
    }
  };

  return {
    ...access,
    discard,
    load: async (files, companyId, fileName) => {
      const stored = await access.read(files.root, companyId, fileName);
      if (stored === null) {
        // The row points at a file that is gone (restored database without the files folder).
        files.log.warn({ companyId, fileName }, `${what}: file missing on disk`);
      }
      return stored;
    },
    replace: async (files, companyId, image, save) => {
      const { bytes, type } = image;
      const fileName = await access.write(files.root, companyId, bytes, type.extension);
      let saved;
      try {
        saved = await save(fileName);
      } catch (error) {
        await discard(files, companyId, fileName);
        throw error;
      }
      if (saved.previous !== null) await discard(files, companyId, saved.previous);
      return saved.result;
    },
  };
}
