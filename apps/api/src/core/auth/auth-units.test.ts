/**
 * Unit tests of the auth building blocks that need no database: lockout counting, the access
 * check, password helpers, unique-violation detection, APP_URL config and the routes without a
 * session.
 */
import { PASSWORD_MIN_LENGTH } from '@erp/shared';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../config/env.js';
import { buildTestApp, TEST_ENV } from '../testing.js';
import { isUniqueViolation } from '../../db/pg-errors.js';
import { checkAccess } from '../permissions/access.plugin.js';
import type { AuthContext } from './auth-context.js';
import { USER_EMAIL_UNIQUE } from './auth.repo.js';
import {
  createMemoryLoginThrottle,
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
} from './login-throttle.js';
import { generateTemporaryPassword, hashPassword, passwordMatches } from './password.js';

describe('memory login throttle', () => {
  function setup() {
    let now = 1_000_000;
    const throttle = createMemoryLoginThrottle({ now: () => now });
    return {
      throttle,
      advance: (ms: number) => {
        now += ms;
      },
      failTimes: async (email: string, times: number) => {
        for (let i = 0; i < times; i += 1) {
          expect(await throttle.begin(email)).toEqual({ allowed: true });
          await throttle.fail(email);
        }
      },
    };
  }

  it(`locks after ${String(LOGIN_MAX_FAILURES)} failures for 15 minutes`, async () => {
    const { throttle, advance, failTimes } = setup();
    await failTimes('a@x.co', LOGIN_MAX_FAILURES);
    expect(await throttle.begin('a@x.co')).toEqual({
      allowed: false,
      retryAfterSeconds: LOGIN_LOCK_MS / 1000,
    });
    advance(LOGIN_LOCK_MS - 1000);
    expect(await throttle.begin('a@x.co')).toEqual({ allowed: false, retryAfterSeconds: 1 });
    advance(1000);
    expect(await throttle.begin('a@x.co')).toEqual({ allowed: true });
  });

  it('counts per email', async () => {
    const { throttle, failTimes } = setup();
    await failTimes('a@x.co', LOGIN_MAX_FAILURES);
    expect(await throttle.begin('b@x.co')).toEqual({ allowed: true });
  });

  it('forgets failures older than the window', async () => {
    const { throttle, advance, failTimes } = setup();
    await failTimes('a@x.co', LOGIN_MAX_FAILURES - 1);
    advance(LOGIN_WINDOW_MS);
    await failTimes('a@x.co', LOGIN_MAX_FAILURES - 1);
    expect(await throttle.begin('a@x.co')).toEqual({ allowed: true });
  });

  it('clear() resets the count after a success', async () => {
    const { throttle, failTimes } = setup();
    await failTimes('a@x.co', LOGIN_MAX_FAILURES - 1);
    await throttle.clear('a@x.co');
    await failTimes('a@x.co', LOGIN_MAX_FAILURES - 1);
    expect(await throttle.begin('a@x.co')).toEqual({ allowed: true });
  });

  it('refuses parallel attempts beyond the limit before any password is checked', async () => {
    const { throttle } = setup();
    const results = await Promise.all(
      Array.from({ length: LOGIN_MAX_FAILURES + 3 }, () => throttle.begin('a@x.co')),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(LOGIN_MAX_FAILURES);
  });
});

describe('checkAccess (session, then password-change rule, then permission)', () => {
  const context = (mustChangePassword: boolean, isAdmin = false): AuthContext => ({
    user: {
      id: '7d1f3c39-3c2c-4a0e-9a35-1c1f6c7b0b11',
      name: 'Asha',
      email: 'asha@example.com',
      mobile: null,
      mustChangePassword,
    },
    company: { id: '1b6f6f5e-8a77-4c3e-9c2b-6c0f2f0e9a01', name: 'Acme', logoUpdatedAt: null },
    role: { id: '3c1d7a52-58a4-4f51-8e3a-0d9b7c6a5e42', name: 'Staff', isAdmin },
    permissions: new Set(['masters.uom.view'] as const),
    subscription: {
      status: 'trial',
      access: 'full',
      trialEndsOn: '2026-12-28',
      trialKind: 'TRIAL',
      paidUntil: null,
      graceEndsOn: null,
      billingAnchorDay: null,
      seats: 1,
      seatsUsed: 1,
      monthlyPrice: 200,
      planName: 'Solo',
      suspendedAt: null,
      suspendedReason: null,
    },
    sessionId: '9c1d7a52-58a4-4f51-8e3a-0d9b7c6a5e41',
  });

  it('public: anyone', () => {
    expect(checkAccess('public', null)).toBeNull();
  });

  it('401 without a session on every other level', () => {
    for (const access of [
      'session',
      'authenticated',
      { permission: 'masters.uom.view' },
    ] as const) {
      expect(() => checkAccess(access, null)).toThrow(
        expect.objectContaining({ code: 'unauthorized', statusCode: 401 }),
      );
    }
  });

  it("403 password_change_required unless the route is 'session'", () => {
    expect(checkAccess('session', context(true))).toBeNull();
    expect(() => checkAccess('authenticated', context(true))).toThrow(
      expect.objectContaining({ code: 'password_change_required', statusCode: 403 }),
    );
    expect(() => checkAccess({ permission: 'masters.uom.view' }, context(true))).toThrow(
      expect.objectContaining({ code: 'password_change_required' }),
    );
  });

  it('returns the missing permission; Admin has every permission', () => {
    expect(checkAccess({ permission: 'masters.uom.view' }, context(false))).toBeNull();
    expect(checkAccess({ permission: 'masters.uom.create' }, context(false))).toBe(
      'masters.uom.create',
    );
    expect(checkAccess({ permission: 'settings.users.edit' }, context(false, true))).toBeNull();
  });
});

describe('passwords', () => {
  it('hashes in the Better Auth format and verifies', async () => {
    const hash = await hashPassword('Strong-pass-2026');
    expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(await passwordMatches(hash, 'Strong-pass-2026')).toBe(true);
    expect(await passwordMatches(hash, 'strong-pass-2026')).toBe(false);
  });

  it('never matches a missing or malformed hash', async () => {
    expect(await passwordMatches(null, 'anything')).toBe(false);
    expect(await passwordMatches('garbage', 'anything')).toBe(false);
  });

  it('generates long, unambiguous, different temporary passwords', () => {
    const passwords = new Set(Array.from({ length: 50 }, () => generateTemporaryPassword()));
    expect(passwords.size).toBe(50);
    for (const password of passwords) {
      expect(password.length).toBeGreaterThanOrEqual(PASSWORD_MIN_LENGTH);
      expect(password).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{5}(-[a-km-zA-HJ-NP-Z2-9]{5}){3}$/);
    }
  });
});

describe('isUniqueViolation', () => {
  const pgError = { code: '23505', constraint_name: USER_EMAIL_UNIQUE };

  it('finds the violation directly or in the cause chain', () => {
    expect(isUniqueViolation(pgError, USER_EMAIL_UNIQUE)).toBe(true);
    expect(isUniqueViolation(new Error('wrapped', { cause: pgError }), USER_EMAIL_UNIQUE)).toBe(
      true,
    );
  });

  it('ignores other constraints and other errors', () => {
    expect(isUniqueViolation({ ...pgError, constraint_name: 'other' }, USER_EMAIL_UNIQUE)).toBe(
      false,
    );
    expect(isUniqueViolation(new Error('boom'), USER_EMAIL_UNIQUE)).toBe(false);
    expect(isUniqueViolation(null, USER_EMAIL_UNIQUE)).toBe(false);
  });
});

describe('APP_URL config', () => {
  it('normalises an origin', () => {
    expect(loadConfig({ ...TEST_ENV, APP_URL: 'HTTPS://ERP.Example.com/' }).APP_URL).toBe(
      'https://erp.example.com',
    );
  });

  it.each(['', 'erp.example.com', 'https://erp.example.com/app', 'ftp://erp.example.com'])(
    'rejects %j',
    (value) => {
      expect(() => loadConfig({ ...TEST_ENV, APP_URL: value })).toThrow(ConfigError);
    },
  );

  it('is required', () => {
    const withoutAppUrl: Record<string, string> = { ...TEST_ENV };
    delete withoutAppUrl.APP_URL;
    expect(() => loadConfig(withoutAppUrl)).toThrow(/APP_URL/);
  });
});

describe('auth routes without a database', () => {
  it('session without a cookie: 401, without touching the database', async () => {
    const app = await buildTestApp();
    try {
      const response = await app.inject({ method: 'GET', url: '/api/auth/session' });
      expect(response.statusCode).toBe(401);
      expect(response.json<{ error: { code: string } }>().error.code).toBe('unauthorized');
    } finally {
      await app.close();
    }
  });

  it('health answers 200 to a session cookie it cannot check (no database)', async () => {
    const app = await buildTestApp();
    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { cookie: 'small-erp.session_token=abc.def' },
      });
      expect(response.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
