/**
 * The Redis login throttle against a real Redis (logical database 15 of the local dev Redis, never
 * the one the app uses), plus the memory fallback when Redis fails. The Redis cases are skipped
 * when no Redis answers on this machine.
 */
import { Redis } from 'ioredis';
import type { FastifyBaseLogger } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createLoginThrottle,
  createRedisLoginThrottle,
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
  LOGIN_MAX_FAILURES_DEGRADED,
  type LoginThrottle,
} from './login-throttle.js';

const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380/15';

async function connect(): Promise<Redis | null> {
  const redis = new Redis(TEST_REDIS_URL, {
    lazyConnect: true,
    connectTimeout: 1_000,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    await redis.ping();
    return redis;
  } catch {
    redis.disconnect();
    return null;
  }
}

let counter = 0;
const uniqueEmail = () => {
  counter += 1;
  return `redis.${String(counter)}.${String(Date.now())}@example.com`;
};

async function failTimes(throttle: LoginThrottle, email: string, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    expect(await throttle.begin(email)).toEqual({ allowed: true });
    await throttle.fail(email);
  }
}

describe('redis login throttle', () => {
  let redis: Redis | null = null;

  beforeAll(async () => {
    redis = await connect();
  });

  afterAll(async () => {
    if (redis) {
      const keys = await redis.keys('erp:login:*');
      if (keys.length > 0) await redis.del(...keys);
      await redis.quit();
    }
  });

  it('locks after the limit with a 15-minute TTL, per email', async (ctx) => {
    if (!redis) {
      ctx.skip();
      return;
    }
    const throttle = createRedisLoginThrottle(redis);
    const email = uniqueEmail();
    await failTimes(throttle, email, LOGIN_MAX_FAILURES);
    const locked = await throttle.begin(email);
    expect(locked.allowed).toBe(false);
    if (!locked.allowed) {
      expect(locked.retryAfterSeconds).toBeGreaterThan(LOGIN_LOCK_MS / 1000 - 5);
      expect(locked.retryAfterSeconds).toBeLessThanOrEqual(LOGIN_LOCK_MS / 1000);
    }
    expect(await throttle.begin(uniqueEmail())).toEqual({ allowed: true });
    // No plain email in the keys.
    const keys = await redis.keys('erp:login:*');
    expect(keys.some((key) => key.includes('@'))).toBe(false);
  });

  it('clear() resets the count; parallel attempts cannot pass the limit', async (ctx) => {
    if (!redis) {
      ctx.skip();
      return;
    }
    const throttle = createRedisLoginThrottle(redis);
    const email = uniqueEmail();
    await failTimes(throttle, email, LOGIN_MAX_FAILURES - 1);
    await throttle.clear(email);
    await failTimes(throttle, email, LOGIN_MAX_FAILURES - 1);
    expect(await throttle.begin(email)).toEqual({ allowed: true });

    const parallel = uniqueEmail();
    const results = await Promise.all(
      Array.from({ length: LOGIN_MAX_FAILURES + 5 }, () => throttle.begin(parallel)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(LOGIN_MAX_FAILURES);
  });
});

describe('login throttle fallback (SEC-001)', () => {
  it('while Redis fails: a stricter memory budget, and the outage is logged once', async () => {
    const broken = {
      eval: () => Promise.reject(new Error('Connection is closed.')),
      del: () => Promise.reject(new Error('Connection is closed.')),
    } as unknown as Redis;
    const warnings: unknown[] = [];
    const logger = {
      warn: (...args: unknown[]) => warnings.push(args),
      info: () => undefined,
    } as unknown as FastifyBaseLogger;
    const throttle = createLoginThrottle({ redis: broken, logger });
    const email = uniqueEmail();
    expect(LOGIN_MAX_FAILURES_DEGRADED).toBeLessThan(LOGIN_MAX_FAILURES);
    for (let i = 0; i < LOGIN_MAX_FAILURES_DEGRADED; i += 1) {
      expect(await throttle.begin(email)).toEqual({ allowed: true });
      const failure = await throttle.fail(email);
      expect(failure.lockEngaged).toBe(i === LOGIN_MAX_FAILURES_DEGRADED - 1);
    }
    const locked = await throttle.begin(email);
    expect(locked.allowed).toBe(false);
    if (!locked.allowed) expect(locked.retryAfterSeconds).toBe(LOGIN_LOCK_MS / 1000);
    expect(warnings).toHaveLength(1);
  });
});
