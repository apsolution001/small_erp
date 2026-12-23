/**
 * The root of uploaded files on our own server disk (TECH-STACK "File storage"): `FILE_STORAGE_DIR`,
 * resolved once at startup and decorated as `app.fileStorageDir`. What goes under it, per company,
 * is `image-store.ts`.
 */
import { isAbsolute, resolve } from 'node:path';
import type { FastifyBaseLogger, FastifyPluginCallback, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Absolute root of uploaded files (`FILE_STORAGE_DIR` resolved at startup), decorated by
     * `fileStoragePlugin` below. Routes read it per request (`fileStorageOf`) and refuse to work
     * (500, logged) while it is missing.
     */
    readonly fileStorageDir: string;
  }
}

/** Where files live and where to report one that could not be read or cleaned up. */
export interface FileStorage {
  /** Absolute file storage root (`app.fileStorageDir`). */
  root: string;
  log: FastifyBaseLogger;
}

/** The file storage root, checked: it must be configured and absolute. */
export function requireStorageRoot(root: string | undefined): string {
  if (root === undefined || root === '' || !isAbsolute(root)) {
    throw new Error('File storage is not configured: app.fileStorageDir must be an absolute path');
  }
  return root;
}

/** The storage a route hands to its service: the root and the request's logger. */
export function fileStorageOf(request: FastifyRequest): FileStorage {
  return { root: requireStorageRoot(request.server.fileStorageDir), log: request.log };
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
