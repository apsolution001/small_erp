import Fastify, { type FastifyInstance } from 'fastify';
import type { Redis } from 'ioredis';
import authPlugin from './core/auth/auth.plugin.js';
import { authRoutes } from './core/auth/auth.routes.js';
import type { EmailSender } from './core/email/email.js';
import emailPlugin from './core/email/email.plugin.js';
import type { AppConfig } from './core/config/env.js';
import { fileStoragePlugin } from './core/files/file-storage.js';
import { healthRoutes } from './core/health/health.routes.js';
import errorsPlugin from './core/http/errors.js';
import originCheckPlugin from './core/http/origin-check.js';
import rateLimitPlugin from './core/http/rate-limit.js';
import requestContextPlugin, {
  genReqId,
  loggerOptions,
  type LogStream,
} from './core/http/request-context.js';
import securityPlugin from './core/http/security.js';
import validationPlugin from './core/http/validation.js';
import pdfPlugin from './core/pdf/pdf.plugin.js';
import platformAuthPlugin from './core/platform/platform-auth.plugin.js';
import { platformAuthRoutes } from './core/platform/platform-auth.routes.js';
import type { PdfRenderer } from './core/pdf/pdf-renderer.js';
import accessPlugin from './core/permissions/access.plugin.js';
import type { RazorpayClient } from './core/razorpay/razorpay-client.js';
import razorpayPlugin from './core/razorpay/razorpay.plugin.js';
import redisPlugin, { createRedisClient } from './core/redis.js';
import dbPlugin, { openDatabase, type DatabaseHandle } from './db/plugin.js';
import { moduleRoutes } from './modules/routes.js';
import { platformAdminRoutes } from './modules/platform/platform.routes.js';

/** JSON bodies up to 1 MiB (Fastify's default): ERP documents are small. */
const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

/**
 * Fastify's types accept no hop count, so a count becomes the same rule proxy-addr applies to a
 * number: trust the nearest `hops` proxies, never the client-supplied rest of the chain.
 */
function trustProxySetting(
  value: AppConfig['TRUST_PROXY'],
): boolean | ((address: string, hop: number) => boolean) {
  if (typeof value === 'boolean') return value;
  return (_address, hop) => hop < value;
}

/**
 * Outside resources the app can be given instead of creating them from the config. For each one:
 * `undefined` = create it from the config (and close it on shutdown); a value = use it as is (the
 * caller closes it); `null` = run without it (tests: memory rate-limit store, no database).
 */
export interface AppDependencies {
  db?: DatabaseHandle | null;
  redis?: Redis | null;
  /** Log destination (tests collect lines); defaults to stdout. */
  logStream?: LogStream;
  /** Document PDF renderer; defaults to headless Chromium (launched on the first print). */
  pdf?: PdfRenderer;
  /** Email sender; defaults to SMTP with the settings saved in the Cipherverse panel. */
  email?: EmailSender;
  /** Razorpay client; defaults to one with the RAZORPAY_* keys, or null (payments off) without. */
  razorpay?: RazorpayClient | null;
}

/** Builds the Fastify app without starting it, so tests can use `app.inject()`. */
export async function buildApp(
  config: Readonly<AppConfig>,
  deps: AppDependencies = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(config, deps.logStream),
    genReqId,
    requestIdHeader: false,
    trustProxy: trustProxySetting(config.TRUST_PROXY),
    bodyLimit: JSON_BODY_LIMIT_BYTES,
  });

  try {
    await app.register(requestContextPlugin);
    await app.register(redisPlugin, {
      client: deps.redis === undefined ? createRedisClient(config.REDIS_URL) : deps.redis,
      owned: deps.redis === undefined,
    });
    await app.register(dbPlugin, {
      handle: deps.db === undefined ? openDatabase(config.DATABASE_URL) : deps.db,
      owned: deps.db === undefined,
    });
    await app.register(validationPlugin);
    await app.register(securityPlugin, { webOrigins: config.WEB_ORIGIN });
    await app.register(originCheckPlugin, {
      allowedOrigins: [config.APP_URL, ...config.WEB_ORIGIN],
    });
    await app.register(rateLimitPlugin, {
      max: config.RATE_LIMIT_MAX,
      timeWindowMs: config.RATE_LIMIT_WINDOW_MS,
    });
    await app.register(errorsPlugin, { exposeDebugDetails: config.NODE_ENV === 'development' });
    await app.register(authPlugin, { config });
    // Cipherverse team login, apart from organization users (`request.platformAuth`).
    await app.register(platformAuthPlugin, { secureCookies: config.NODE_ENV === 'production' });
    // Before any route: every route registered after it must declare `config.access`.
    await app.register(accessPlugin);

    await app.register(healthRoutes);
    await app.register(authRoutes);
    await app.register(platformAuthRoutes);
    // Where uploaded files live (FILE_STORAGE_DIR, absolute); the upload and print routes read it.
    await app.register(fileStoragePlugin, { root: config.FILE_STORAGE_DIR });
    // Document PDFs (`app.pdf`); the print routes render through it.
    await app.register(pdfPlugin, { renderer: deps.pdf, maxConcurrent: config.PDF_CONCURRENCY });
    // Email (`app.email`): SMTP via the saved platform email settings.
    await app.register(emailPlugin, { sender: deps.email, config });
    // Online subscription payment (`app.razorpay`, null while the keys are not set).
    await app.register(razorpayPlugin, { client: deps.razorpay, config });
    await app.register(moduleRoutes);
    // Cipherverse master admin (platform session only, never withTenant).
    await app.register(platformAdminRoutes);
  } catch (error) {
    // Release whatever was opened (Redis, database pool) before reporting the failure.
    await app.close().catch(() => undefined);
    throw error;
  }

  return app;
}
