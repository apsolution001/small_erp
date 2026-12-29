/**
 * The background worker: its own process (`dist/jobs/worker.js`) running the billing jobs of
 * jobs/queue.ts. It builds the app for its database, email and PDF plugins and never listens on a
 * port. More than one worker may run.
 */
import { buildApp } from '../app.js';
import { ConfigError, loadConfig } from '../core/config/env.js';
import { createJobRunner, type JobRunner } from './queue.js';

/** A running job gets this long to finish on SIGTERM before the process exits anyway. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

interface Closable {
  close(): Promise<unknown>;
  log: { info: (...args: [object, string]) => void; error: (...args: [object, string]) => void };
}

/** Same shutdown rules as server.ts: finish, close, never hang the container stop. */
function installShutdown(app: Closable, runner: JobRunner): void {
  let closing = false;
  const shutdown = (reason: string, exitCode: number): void => {
    if (closing) return;
    closing = true;
    app.log.info({ reason }, 'shutting down the worker');
    const timer = setTimeout(() => {
      app.log.error({ timeoutMs: SHUTDOWN_TIMEOUT_MS }, 'shutdown timed out; exiting');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    runner
      .close()
      .then(() => app.close())
      .then(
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
    app.log.error({ err: error }, 'unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });
}

async function main(): Promise<void> {
  const config = loadConfig();
  // No request-path Redis: the job runner opens its own connections.
  const app = await buildApp(config, { redis: null });
  await app.ready();
  const runner = createJobRunner(config.REDIS_URL, { app, appUrl: config.APP_URL });
  installShutdown(app, runner);
  await runner.start();
  app.log.info('worker started');
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('Worker failed to start:', error);
  }
  process.exit(1);
});
