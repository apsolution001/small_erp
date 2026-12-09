import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './core/config/env.js';

/** In-flight requests get this long to finish on SIGTERM before the process exits anyway. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

/**
 * Graceful shutdown: stop accepting connections, let in-flight requests finish (new ones get 503),
 * then close the database pool and Redis (their `onClose` hooks). A hung close cannot block the
 * container stop forever: after the timeout the process exits with an error code.
 */
function installShutdown(app: FastifyInstance): void {
  let closing = false;
  const shutdown = (reason: string, exitCode: number): void => {
    if (closing) return;
    closing = true;
    app.log.info({ reason }, 'shutting down');
    const timer = setTimeout(() => {
      app.log.error({ timeoutMs: SHUTDOWN_TIMEOUT_MS }, 'shutdown timed out; exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    app.close().then(
      () => process.exit(exitCode),
      (error: unknown) => {
        app.log.error({ err: error }, 'error during shutdown');
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', () => {
    shutdown('SIGINT', 0);
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM', 0);
  });
  process.on('unhandledRejection', (error: unknown) => {
    app.log.fatal({ err: error }, 'unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await buildApp(config);
  installShutdown(app);
  try {
    await app.listen({ host: config.HOST, port: config.PORT });
  } catch (error) {
    await app.close().catch(() => undefined);
    throw error;
  }
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('API failed to start:', error);
  }
  process.exit(1);
});
