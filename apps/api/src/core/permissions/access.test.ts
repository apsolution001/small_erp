/**
 * Default-deny access control, permission denials with their audit row, and the request-level
 * security fixes: SEC-002 (cross-site writes refused) and SEC-003 (health details for signed-in
 * users only).
 */
import { apiErrorBodySchema, healthResponseSchema } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { signInWithRole, signUpAdmin } from '../../modules/settings/users/test-support.js';
import { authUrl, Browser } from '../auth/test-support.js';
import { isCrossSiteWrite } from '../http/origin-check.js';
import { buildTestApp } from '../testing.js';
import type { AuthContext } from '../auth/auth-context.js';
import { assertRouteDeclaresAccess, checkAccess, checkSubscriptionWrite } from './access.plugin.js';

describe('default deny at startup', () => {
  // Builds the whole app (every module's routes): far over the 5 s default on a busy machine.
  it('refuses to start when a route has no config.access', { timeout: 60_000 }, async () => {
    const app = await buildTestApp();
    try {
      expect(() => app.get('/api/test/forgotten', () => ({ ok: true }))).toThrow(
        /GET \/api\/test\/forgotten must declare config\.access/,
      );
    } finally {
      await app.close();
    }
  });

  it('refuses an unknown permission key', () => {
    expect(() => {
      assertRouteDeclaresAccess({
        method: 'GET',
        url: '/api/x',
        handler: () => undefined,
        config: { access: { permission: 'masters.nothing.view' } },
      } as never);
    }).toThrow(/registered permission key/);
  });

  it('covers routes in child plugins too', async () => {
    const app = await buildTestApp();
    try {
      await expect(
        app
          .register(async (child) => {
            await Promise.resolve();
            child.post('/api/child/open', () => ({}));
          })
          .ready(),
      ).rejects.toThrow(/POST \/api\/child\/open must declare config\.access/);
    } finally {
      await app.close();
    }
  });
});

describe('allowWhenReadOnly at startup', () => {
  function declare(config: Record<string, unknown>, url = '/api/x'): void {
    assertRouteDeclaresAccess({
      method: 'POST',
      url,
      handler: () => undefined,
      config,
    });
  }

  it("is accepted on an 'authenticated' or { permission } route", () => {
    expect(() => {
      declare({ access: 'authenticated', allowWhenReadOnly: true });
    }).not.toThrow();
    expect(() => {
      declare({ access: { permission: 'settings.users.edit' }, allowWhenReadOnly: true });
    }).not.toThrow();
  });

  it('is refused on every other access and when not exactly true', () => {
    const refused =
      /allowWhenReadOnly must be true and only on an 'authenticated' or \{ permission \} route/;
    expect(() => {
      declare({ access: 'public', allowWhenReadOnly: true });
    }).toThrow(refused);
    expect(() => {
      declare({ access: 'session', allowWhenReadOnly: true });
    }).toThrow(refused);
    expect(() => {
      declare({ access: 'platform', allowWhenReadOnly: true }, '/api/platform/x');
    }).toThrow(refused);
    expect(() => {
      declare({ access: 'platform-session', allowWhenReadOnly: true }, '/api/platform/x');
    }).toThrow(refused);
    expect(() => {
      declare({ allowWhenReadOnly: true });
    }).toThrow(refused);
    expect(() => {
      declare({ access: 'authenticated', allowWhenReadOnly: false });
    }).toThrow(refused);
    expect(() => {
      declare({ access: 'authenticated', allowWhenReadOnly: 'yes' });
    }).toThrow(refused);
  });
});

describe('expired (read-only) and suspended organizations', () => {
  /** Only the fields the two checks read; the rest of the session does not matter here. */
  function authWith(access: 'full' | 'read_only' | 'none'): AuthContext {
    return {
      sessionId: 'session',
      user: { mustChangePassword: false },
      role: { isAdmin: true },
      permissions: new Set(),
      subscription: { access },
    } as unknown as AuthContext;
  }

  it('read-only: refuses writes on authenticated and permission routes, allows reads', () => {
    const auth = authWith('read_only');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(() => {
        checkSubscriptionWrite('authenticated', auth, method);
      }).toThrow(expect.objectContaining({ code: 'subscription_read_only' }));
      expect(() => {
        checkSubscriptionWrite({ permission: 'masters.uom.create' }, auth, method);
      }).toThrow(expect.objectContaining({ code: 'subscription_read_only' }));
    }
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
      expect(() => {
        checkSubscriptionWrite('authenticated', auth, method);
      }).not.toThrow();
    }
  });

  it('read-only: a flagged route (banner close, deactivate) may write', () => {
    const auth = authWith('read_only');
    expect(() => {
      checkSubscriptionWrite('authenticated', auth, 'POST', true);
    }).not.toThrow();
    expect(() => {
      checkSubscriptionWrite({ permission: 'settings.users.deactivate' }, auth, 'POST', true);
    }).not.toThrow();
  });

  it("read-only: 'public' and 'session' routes are never refused", () => {
    const auth = authWith('read_only');
    expect(() => {
      checkSubscriptionWrite('public', auth, 'POST');
    }).not.toThrow();
    expect(() => {
      checkSubscriptionWrite('session', auth, 'POST');
    }).not.toThrow();
  });

  it('full access: writes pass', () => {
    expect(() => {
      checkSubscriptionWrite('authenticated', authWith('full'), 'POST');
    }).not.toThrow();
  });

  it('suspended: refused before the read-only rule, so the flag never helps', () => {
    const auth = authWith('none');
    expect(() => checkAccess('authenticated', auth)).toThrow(
      expect.objectContaining({ code: 'organization_suspended' }),
    );
    expect(() => checkAccess('session', auth)).toThrow(
      expect.objectContaining({ code: 'organization_suspended' }),
    );
    expect(() => checkAccess({ permission: 'settings.users.deactivate' }, auth)).toThrow(
      expect.objectContaining({ code: 'organization_suspended' }),
    );
  });
});

describe('SEC-002 cross-site writes', () => {
  const allowed = new Set(['http://localhost:5174']);

  it('refuses cross-site fetch metadata and foreign origins on state-changing methods', () => {
    expect(isCrossSiteWrite('POST', { 'sec-fetch-site': 'cross-site' }, allowed)).toBe(true);
    expect(isCrossSiteWrite('PATCH', { origin: 'https://evil.example' }, allowed)).toBe(true);
    expect(isCrossSiteWrite('DELETE', { origin: 'null' }, allowed)).toBe(true);
  });

  it('lets same-origin, header-less and read requests through', () => {
    expect(isCrossSiteWrite('POST', { origin: 'http://localhost:5174' }, allowed)).toBe(false);
    expect(isCrossSiteWrite('POST', { 'sec-fetch-site': 'same-origin' }, allowed)).toBe(false);
    expect(isCrossSiteWrite('POST', {}, allowed)).toBe(false);
    expect(isCrossSiteWrite('GET', { 'sec-fetch-site': 'cross-site' }, allowed)).toBe(false);
  });

  it('answers 403 forbidden before the route runs', async () => {
    const app = await buildTestApp();
    try {
      const response = await app.inject({
        method: 'POST',
        url: authUrl('login'),
        headers: { origin: 'https://evil.example' },
        payload: { email: 'a@example.com', password: 'whatever-1' },
      });
      expect(response.statusCode).toBe(403);
      expect(apiErrorBodySchema.parse(response.json()).error.code).toBe('forbidden');
    } finally {
      await app.close();
    }
  });
});

describe.skipIf(testDatabaseUrl() === null)('permissions (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  it('a Staff user is refused a permission it lacks: 403 + one denied audit row', async () => {
    const admin = await signUpAdmin(app);
    const staff = await signInWithRole(app, admin, 'Staff');
    expect(staff.session.role?.name).toBe('Staff');
    expect(staff.session.permissions).toContain('masters.uom.view');
    expect(staff.session.permissions).not.toContain('masters.uom.edit');

    expect((await staff.browser.get('/api/masters/uoms')).statusCode).toBe(200);
    const denied = await staff.browser.get('/api/masters/uoms/export');
    expect(denied.statusCode).toBe(403);
    expect(apiErrorBodySchema.parse(denied.json()).error.code).toBe('forbidden');

    const rows = await tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.userId, staff.id), eq(auditLog.outcome, 'denied')));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      companyId: admin.session.company.id,
      action: 'masters.uom.export',
      changes: { method: 'GET', route: '/api/masters/uoms/export' },
    });
  });

  it('a denied request never reads its body (anonymous 401 before JSON parsing)', async () => {
    const response = await new Browser(app).request({
      method: 'POST',
      url: '/api/masters/uoms',
      payload: '{broken',
      headers: { 'content-type': 'application/json' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('Admin has every permission, including settings', async () => {
    const admin = await signUpAdmin(app);
    expect(admin.session.role).toMatchObject({ name: 'Admin', isAdmin: true });
    expect((await admin.browser.get('/api/settings/users')).statusCode).toBe(200);
    expect((await admin.browser.get('/api/masters/uoms/export')).statusCode).toBe(200);
  });

  it('SEC-003: health shows database and Redis state to signed-in users only', async () => {
    const anonymous = healthResponseSchema.parse(
      (await new Browser(app).get('/api/health')).json(),
    );
    expect(anonymous.database).toBeUndefined();
    const admin = await signUpAdmin(app);
    const signedIn = healthResponseSchema.parse((await admin.browser.get('/api/health')).json());
    expect(signedIn).toMatchObject({ database: 'up', redis: 'not_configured' });
  });
});
