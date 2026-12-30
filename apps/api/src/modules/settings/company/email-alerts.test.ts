/**
 * The email alert switch (`PUT /api/settings/company/email-alerts`): on by default, in the session,
 * audited once, `masters.company.edit` required, and only for the own company.
 */
import { DEFAULT_EMAIL_ALERTS, emailAlertsSchema, sessionResponseSchema } from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authUrl } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { expectStatus } from '../../documents/test-support.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../users/test-support.js';

const URL = '/api/settings/company/email-alerts';

describe.skipIf(testDatabaseUrl() === null)(
  'email alert settings (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    const put = (as: SignedInUser, payload: object) =>
      as.browser.request({ method: 'PUT', url: URL, payload });

    async function alertsOf(as: SignedInUser) {
      const response = await as.browser.get(authUrl('session'));
      expectStatus(response, 200);
      return sessionResponseSchema.parse(response.json()).company.emailAlerts;
    }

    it('is on by default; a save is audited once and leaves another company alone', async () => {
      const admin = await signUpAdmin(app, 'Alert Switch Co');
      const other = await signUpAdmin(app, 'Alert Switch Other Co');
      expect(await alertsOf(admin)).toEqual(DEFAULT_EMAIL_ALERTS);

      for (let n = 0; n < 2; n += 1) {
        const response = await put(admin, { lowStockEmail: false });
        expectStatus(response, 200);
        expect(emailAlertsSchema.parse(response.json())).toEqual({ lowStockEmail: false });
      }
      expect(await alertsOf(admin)).toEqual({ lowStockEmail: false });
      expect(await alertsOf(other)).toEqual(DEFAULT_EMAIL_ALERTS);
      const audits = await tdb.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'masters.company.update'),
            eq(auditLog.companyId, admin.session.company.id),
          ),
        );
      expect(audits).toEqual([{ changes: { lowStockEmail: { from: true, to: false } } }]);
    });

    it('needs the value and masters.company.edit', async () => {
      const admin = await signUpAdmin(app, 'Alert Switch Rights Co');
      const staff = await signInWithRole(app, admin, 'Staff');
      expectStatus(await put(admin, {}), 400);
      expectStatus(await put(staff, { lowStockEmail: false }), 403);
      expect(await alertsOf(admin)).toEqual(DEFAULT_EMAIL_ALERTS);
    });
  },
);
