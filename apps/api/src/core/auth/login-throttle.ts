/**
 * Per-email login lockout: after 5 failed password checks for one email within 15 minutes, every
 * login for that email (even with the right password) is refused for 15 minutes with 429
 * `account_locked`. A correct password clears the count.
 *
 * - Counted in Redis when `app.redis` exists (shared by every API instance, survives restarts), in
 *   memory otherwise (tests, Redis not configured).
 * - Redis outage (SEC-001): the memory store cannot see the failures counted in Redis or on the
 *   other API instances, so falling back to the normal budget would hand every instance a fresh
 *   5 guesses. While Redis fails, the fallback store therefore allows only
 *   `LOGIN_MAX_FAILURES_DEGRADED` (2) failures per email per instance before the 15-minute lock.
 *   The outage and the recovery are logged once each. A Redis outage never becomes "no lockout" or
 *   a 500.
 * - An attempt is counted BEFORE its password is checked (`begin`), so parallel guesses cannot all
 *   slip past the limit; `fail` locks once the count reaches the limit (and says so, for the audit
 *   trail); `clear` resets on success.
 * - Keys hold a SHA-256 of the normalised email, whether or not an account exists, so the answers
 *   are the same for registered and unknown emails and Redis holds no plain email addresses.
 */
import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';

const MINUTE_MS = 60_000;

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * MINUTE_MS;
export const LOGIN_LOCK_MS = 15 * MINUTE_MS;
/** Failures allowed per email per API instance while Redis is down (see SEC-001 above). */
export const LOGIN_MAX_FAILURES_DEGRADED = 2;

export type LoginAttempt = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** `lockEngaged`: this failure used up the budget and started the lock. */
export interface LoginFailure {
  lockEngaged: boolean;
}

export interface LoginThrottle {
  /** Counts an attempt for `email`; refused while locked or when the limit is already used up. */
  begin(email: string): Promise<LoginAttempt>;
  /** The attempt's password was wrong; locks the email once the limit is reached. */
  fail(email: string): Promise<LoginFailure>;
  /** The password was right: the count and any lock end. */
  clear(email: string): Promise<void>;
}

function emailKey(email: string): string {
  return createHash('sha256').update(email).digest('hex');
}

function secondsOf(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}

interface MemoryEntry {
  attempts: number;
  windowEndsAt: number;
  lockedUntil: number;
}

/** Entries are swept once the map holds this many (bounded memory under an email flood). */
const MEMORY_SWEEP_AT = 10_000;

export interface MemoryThrottleOptions {
  now?: () => number;
  /** Failures allowed per window before the lock. Default `LOGIN_MAX_FAILURES`. */
  maxFailures?: number;
}

export function createMemoryLoginThrottle(options: MemoryThrottleOptions = {}): LoginThrottle {
  const now = options.now ?? Date.now;
  const maxFailures = options.maxFailures ?? LOGIN_MAX_FAILURES;
  const entries = new Map<string, MemoryEntry>();

  function sweep(at: number): void {
    for (const [key, entry] of entries) {
      if (entry.windowEndsAt <= at && entry.lockedUntil <= at) entries.delete(key);
    }
    // Still full of live entries: drop the oldest; the per-IP route limit bounds how fast
    // anyone can fill it.
    for (const key of entries.keys()) {
      if (entries.size < MEMORY_SWEEP_AT) break;
      entries.delete(key);
    }
  }

  function current(key: string, at: number): MemoryEntry {
    const entry = entries.get(key);
    if (!entry) return { attempts: 0, windowEndsAt: at + LOGIN_WINDOW_MS, lockedUntil: 0 };
    if (entry.windowEndsAt <= at) {
      return { attempts: 0, windowEndsAt: at + LOGIN_WINDOW_MS, lockedUntil: entry.lockedUntil };
    }
    return entry;
  }

  return {
    begin(email) {
      const at = now();
      if (entries.size >= MEMORY_SWEEP_AT) sweep(at);
      const key = emailKey(email);
      const entry = current(key, at);
      if (entry.lockedUntil > at) {
        return Promise.resolve({
          allowed: false,
          retryAfterSeconds: secondsOf(entry.lockedUntil - at),
        });
      }
      const attempts = entry.attempts + 1;
      if (attempts > maxFailures) {
        entries.set(key, { attempts: 0, windowEndsAt: at, lockedUntil: at + LOGIN_LOCK_MS });
        return Promise.resolve({ allowed: false, retryAfterSeconds: secondsOf(LOGIN_LOCK_MS) });
      }
      entries.set(key, { attempts, windowEndsAt: entry.windowEndsAt, lockedUntil: 0 });
      return Promise.resolve({ allowed: true });
    },
    fail(email) {
      const at = now();
      const key = emailKey(email);
      const entry = current(key, at);
      if (entry.attempts >= maxFailures) {
        entries.set(key, { attempts: 0, windowEndsAt: at, lockedUntil: at + LOGIN_LOCK_MS });
        return Promise.resolve({ lockEngaged: true });
      }
      return Promise.resolve({ lockEngaged: false });
    },
    clear(email) {
      entries.delete(emailKey(email));
      return Promise.resolve();
    },
  };
}

/**
 * KEYS[1] = lock key, KEYS[2] = attempts key; ARGV = max, window ms, lock ms.
 * Returns 0 when the attempt is allowed, else the milliseconds left on the lock.
 */
const BEGIN_SCRIPT = `
local lockTtl = redis.call('PTTL', KEYS[1])
if lockTtl > 0 then return lockTtl end
local attempts = redis.call('INCR', KEYS[2])
if attempts == 1 then redis.call('PEXPIRE', KEYS[2], ARGV[2]) end
if attempts > tonumber(ARGV[1]) then
  redis.call('SET', KEYS[1], '1', 'PX', ARGV[3])
  redis.call('DEL', KEYS[2])
  return tonumber(ARGV[3])
end
return 0
`;

/**
 * KEYS as above; ARGV = max, lock ms. Locks when the counted attempts reached the limit.
 * Returns 1 when this call started the lock, else 0.
 */
const FAIL_SCRIPT = `
local attempts = tonumber(redis.call('GET', KEYS[2]) or '0')
if attempts >= tonumber(ARGV[1]) then
  redis.call('SET', KEYS[1], '1', 'PX', ARGV[2])
  redis.call('DEL', KEYS[2])
  return 1
end
return 0
`;

const REDIS_PREFIX = 'erp:login:';

export function createRedisLoginThrottle(redis: Redis): LoginThrottle {
  const keys = (email: string): [string, string] => {
    const hashed = emailKey(email);
    return [`${REDIS_PREFIX}lock:${hashed}`, `${REDIS_PREFIX}attempts:${hashed}`];
  };
  return {
    async begin(email) {
      const [lock, attempts] = keys(email);
      const result = await redis.eval(
        BEGIN_SCRIPT,
        2,
        lock,
        attempts,
        LOGIN_MAX_FAILURES,
        LOGIN_WINDOW_MS,
        LOGIN_LOCK_MS,
      );
      const lockedMs = Number(result);
      return lockedMs > 0
        ? { allowed: false, retryAfterSeconds: secondsOf(lockedMs) }
        : { allowed: true };
    },
    async fail(email) {
      const [lock, attempts] = keys(email);
      const result = await redis.eval(
        FAIL_SCRIPT,
        2,
        lock,
        attempts,
        LOGIN_MAX_FAILURES,
        LOGIN_LOCK_MS,
      );
      return { lockEngaged: Number(result) === 1 };
    },
    async clear(email) {
      const [lock, attempts] = keys(email);
      await redis.del(lock, attempts);
    },
  };
}

/**
 * The app's throttle: Redis when available, memory otherwise. A failing Redis call is logged
 * (once per outage) and answered by the STRICTER degraded memory store instead (SEC-001).
 */
export function createLoginThrottle(options: {
  redis: Redis | null;
  logger: FastifyBaseLogger;
  now?: () => number;
}): LoginThrottle {
  const { redis, logger, now } = options;
  if (!redis) return createMemoryLoginThrottle(now ? { now } : {});
  const primary = createRedisLoginThrottle(redis);
  const memory = createMemoryLoginThrottle({
    maxFailures: LOGIN_MAX_FAILURES_DEGRADED,
    ...(now ? { now } : {}),
  });
  let degraded = false;

  async function run<T>(work: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
    try {
      const result = await work();
      if (degraded) {
        degraded = false;
        logger.info('login lockout is counted in Redis again');
      }
      return result;
    } catch (error) {
      if (!degraded) {
        degraded = true;
        logger.warn(
          { err: error, degradedMaxFailures: LOGIN_MAX_FAILURES_DEGRADED },
          'redis unavailable; login lockout is counted in memory with a stricter limit',
        );
      }
      return fallback();
    }
  }

  return {
    begin: (email) =>
      run(
        () => primary.begin(email),
        () => memory.begin(email),
      ),
    fail: (email) =>
      run(
        () => primary.fail(email),
        () => memory.fail(email),
      ),
    clear: (email) =>
      run(
        () => primary.clear(email),
        () => memory.clear(email),
      ),
  };
}
