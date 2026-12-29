#!/usr/bin/env node
/**
 * Starts the local development stack with one command:
 *   1. creates apps/api/.env from .env.example (with a random BETTER_AUTH_SECRET and
 *      SETTINGS_ENCRYPTION_KEY) if missing
 *   2. starts PostgreSQL + Redis with Docker Compose when Docker is available
 *   3. runs the web app (Vite), the API (Fastify) and the background worker together with
 *      prefixed, coloured logs
 *
 * Flags:
 *   --no-docker   skip Docker (database and Redis already running; the worker still starts)
 *   --web         frontend only (no Docker, no API)
 *
 * Used by `corepack pnpm dev`, `corepack pnpm dev:all`, dev.ps1 and dev.sh. Ctrl+C stops everything.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv, styleText } from 'node:util';
import concurrently from 'concurrently';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API_ENV = join(ROOT, 'apps', 'api', '.env');
const API_ENV_EXAMPLE = join(ROOT, 'apps', 'api', '.env.example');
const COMPOSE_FILE = join(ROOT, 'infra', 'docker-compose.dev.yml');
const WEB_PORT = 5174;
const DEFAULT_API_PORT = 3001;

const KNOWN_FLAGS = new Set(['--no-docker', '--web']);

function fail(message) {
  console.error(styleText('red', `Error: ${message}`));
  process.exit(1);
}

function parseFlags(argv) {
  const unknown = argv.filter((arg) => !KNOWN_FLAGS.has(arg));
  if (unknown.length > 0) {
    fail(`unknown option(s): ${unknown.join(', ')}. Allowed: ${[...KNOWN_FLAGS].join(', ')}`);
  }
  const webOnly = argv.includes('--web');
  return { webOnly, useDocker: !webOnly && !argv.includes('--no-docker') };
}

/** Creates apps/api/.env from the example on first run, with a fresh auth secret and settings key. */
function ensureApiEnv() {
  if (existsSync(API_ENV)) return;
  if (!existsSync(API_ENV_EXAMPLE)) fail(`missing ${API_ENV_EXAMPLE}`);

  copyFileSync(API_ENV_EXAMPLE, API_ENV);
  const secret = randomBytes(48).toString('base64url'); // 64 characters
  const content = readFileSync(API_ENV, 'utf8');
  const updated = content.replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`);
  if (updated === content) fail('BETTER_AUTH_SECRET line not found in apps/api/.env.example');
  const key = randomBytes(32).toString('base64'); // AES-256 key for secrets saved in settings
  const withKey = updated.replace(
    /^SETTINGS_ENCRYPTION_KEY=.*$/m,
    `SETTINGS_ENCRYPTION_KEY=${key}`,
  );
  if (withKey === updated) fail('SETTINGS_ENCRYPTION_KEY line not found in apps/api/.env.example');
  writeFileSync(API_ENV, withKey);
  console.log(
    styleText(
      'green',
      'Created apps/api/.env with a random BETTER_AUTH_SECRET and SETTINGS_ENCRYPTION_KEY.',
    ),
  );
}

function readApiPort() {
  const env = parseEnv(readFileSync(API_ENV, 'utf8'));
  const port = Number(env.PORT ?? DEFAULT_API_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    fail(`PORT in apps/api/.env is not a valid port: ${String(env.PORT)}`);
  }
  return port;
}

/** True when the Docker CLI exists and the Docker engine answers. */
function dockerIsRunning() {
  const result = spawnSync('docker', ['info'], { stdio: 'ignore', timeout: 20_000 });
  return result.error === undefined && result.status === 0;
}

function startDockerServices() {
  console.log(
    styleText('cyan', 'Starting PostgreSQL + Redis (Docker) and waiting until healthy...'),
  );
  const result = spawnSync(
    'docker',
    ['compose', '--env-file', API_ENV, '-f', COMPOSE_FILE, 'up', '-d', '--wait'],
    { cwd: ROOT, stdio: 'inherit' },
  );
  if (result.error !== undefined || result.status !== 0) {
    fail('docker compose could not start the database/Redis. See the output above.');
  }
}

function main() {
  const { webOnly, useDocker } = parseFlags(process.argv.slice(2));

  let apiPort = DEFAULT_API_PORT;
  if (!webOnly) {
    ensureApiEnv();
    apiPort = readApiPort();
  }

  // The worker needs the database and Redis: not started when Docker should run them but cannot.
  let startWorker = !webOnly;
  if (useDocker) {
    if (dockerIsRunning()) {
      startDockerServices();
    } else {
      startWorker = false;
      console.log(
        styleText(
          'yellow',
          'Docker not found — database/Redis and the worker skipped. The API health check will report them as down.',
        ),
      );
    }
  }

  const corepackPnpm = 'corepack pnpm';
  const commands = [
    {
      name: 'web',
      prefixColor: 'cyan',
      command: `${corepackPnpm} --filter @erp/web run dev`,
      env: { API_PORT: String(apiPort) },
    },
  ];
  if (!webOnly) {
    commands.push({
      name: 'api',
      prefixColor: 'magenta',
      command: `${corepackPnpm} --filter @erp/api run dev`,
    });
  }
  if (startWorker) {
    commands.push({
      name: 'worker',
      prefixColor: 'green',
      command: `${corepackPnpm} --filter @erp/api run worker`,
    });
  }

  console.log('');
  console.log(styleText('bold', `  Web:  http://localhost:${WEB_PORT}`));
  if (!webOnly) {
    console.log(styleText('bold', `  API:  http://localhost:${apiPort}/api/health`));
    console.log(`        (also via the web dev server: http://localhost:${WEB_PORT}/api/health)`);
  }
  console.log('  Press Ctrl+C to stop.\n');

  const { result } = concurrently(commands, {
    cwd: ROOT,
    killOthersOn: ['failure'],
    prefix: 'name',
    padPrefix: true,
  });

  result.then(
    () => process.exit(0),
    () => process.exit(1),
  );
}

main();
