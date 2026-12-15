/**
 * Master admin organizations on the test database: the list and the detail show counts and
 * summaries only (owner 2026-12-15: never business records), each organization's detail holds
 * only its own users and counts, suspend / unsuspend write platform audit rows and show on the
 * organization's audit trail, and every platform route needs a platform session.
 */
import {
  apiErrorBodySchema,
  organizationDetailSchema,
  organizationListResponseSchema,
  platformAuditListResponseSchema,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  signInPlatformUser,
  type SignedInPlatformUser,
} from '../../../core/platform/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { platformAuditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';

const ORGS = '/api/platform/organizations';
const SECRET_CUSTOMER = 'Secret Customer Alpha';

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

describe.skipIf(testDatabaseUrl() === null)(
  'platform organizations (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;
    let team: SignedInPlatformUser;
    let a: SignedInUser;
    let aStaff: SignedInUser & { id: string };
    let b: SignedInUser;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({ env: { RATE_LIMIT_MAX: '100000' }, deps: { db: tdb.handle } });
      await app.ready();
      team = await signInPlatformUser(app);
      a = await signUpAdmin(app, 'Org A Steel');
      aStaff = await signInWithRole(app, a, 'Staff', 'Alpha Staff');
      b = await signUpAdmin(app, 'Org B Plastics');
      const customer = await a.browser.post('/api/masters/customers', {
        code: 'SEC-1',
        name: SECRET_CUSTOMER,
        billing: { address: '1 Main Road', city: 'Pune', stateCode: '27', pincode: '411001' },
      });
      if (customer.statusCode !== 201) throw new Error(customer.body);
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    it('lists every organization with status, seats and user counts', async () => {
      const response = await team.browser.get(`${ORGS}?pageSize=100`);
      expect(response.statusCode).toBe(200);
      const list = organizationListResponseSchema.parse(response.json());
      const rowA = list.items.find((row) => row.id === a.session.company.id);
      const rowB = list.items.find((row) => row.id === b.session.company.id);
      expect(rowA).toMatchObject({
        name: 'Org A Steel',
        status: 'trial',
        activeUsers: 2,
        totalUsers: 2,
      });
      expect(rowA?.lastLoginAt).not.toBeNull();
      expect(rowB).toMatchObject({ name: 'Org B Plastics', activeUsers: 1, totalUsers: 1 });
      expect(response.body).not.toContain(SECRET_CUSTOMER);

      const search = organizationListResponseSchema.parse(
        (await team.browser.get(`${ORGS}?q=Plastics`)).json(),
      );
      expect(search.items.map((row) => row.id)).toEqual([b.session.company.id]);
    });

    it('detail: own users and record counts only, never business rows or another organization', async () => {
      const response = await team.browser.get(`${ORGS}/${a.session.company.id}`);
      expect(response.statusCode).toBe(200);
      const detail = organizationDetailSchema.parse(response.json());
      expect(detail.organization).toMatchObject({ id: a.session.company.id, name: 'Org A Steel' });
      expect(detail.users.map((u) => u.email).sort()).toEqual([a.email, aStaff.email].sort());
      expect(detail.users.find((u) => u.email === aStaff.email)).toMatchObject({
        roleName: 'Staff',
        isActive: true,
      });
      expect(detail.subscription.seatsUsed).toBe(2);
      expect(detail.recordCounts.find((c) => c.key === 'customers')?.count).toBe(1);
      // Counts, not records.
      expect(response.body).not.toContain(SECRET_CUSTOMER);
      expect(response.body).not.toContain('SEC-1');
      expect(response.body).not.toContain(b.email);

      const detailB = organizationDetailSchema.parse(
        (await team.browser.get(`${ORGS}/${b.session.company.id}`)).json(),
      );
      expect(detailB.users.map((u) => u.email)).toEqual([b.email]);
      expect(detailB.recordCounts.find((c) => c.key === 'customers')?.count).toBe(0);
      expect(JSON.stringify(detailB)).not.toContain(a.email);
    });

    it('an unknown organization is 404 on every route', async () => {
      const id = randomUUID();
      expect((await team.browser.get(`${ORGS}/${id}`)).statusCode).toBe(404);
      expect((await team.browser.get(`${ORGS}/${id}/audit`)).statusCode).toBe(404);
      expect((await team.browser.get(`${ORGS}/${id}/payments`)).statusCode).toBe(404);
      expect((await team.browser.post(`${ORGS}/${id}/suspend`, { reason: 'x' })).statusCode).toBe(
        404,
      );
      expect((await team.browser.post(`${ORGS}/${id}/unsuspend`)).statusCode).toBe(404);
    });

    it('suspend / unsuspend: refusals, audit rows and the audit trail', async () => {
      const id = b.session.company.id;
      const noReason = await team.browser.post(`${ORGS}/${id}/suspend`, { reason: '  ' });
      expect(noReason.statusCode).toBe(400);
      const notSuspended = await team.browser.post(`${ORGS}/${id}/unsuspend`);
      expect(notSuspended.statusCode).toBe(409);
      expect(errorOf(notSuspended).code).toBe('not_allowed');

      const suspended = await team.browser.post(`${ORGS}/${id}/suspend`, {
        reason: 'Cheque bounced',
      });
      expect(suspended.statusCode).toBe(200);
      expect(suspended.json()).toMatchObject({
        status: 'suspended',
        access: 'none',
        suspendedReason: 'Cheque bounced',
      });
      const twice = await team.browser.post(`${ORGS}/${id}/suspend`, { reason: 'Again' });
      expect(twice.statusCode).toBe(409);

      const listed = organizationListResponseSchema.parse(
        (await team.browser.get(`${ORGS}?status=suspended`)).json(),
      );
      expect(listed.items.map((row) => row.id)).toEqual([id]);

      const unsuspended = await team.browser.post(`${ORGS}/${id}/unsuspend`);
      expect(unsuspended.statusCode).toBe(200);
      expect(unsuspended.json()).toMatchObject({ status: 'trial', suspendedAt: null });

      const rows = await tdb.db
        .select()
        .from(platformAuditLog)
        .where(and(eq(platformAuditLog.companyId, id), eq(platformAuditLog.entityId, id)));
      expect(rows.map((row) => row.action).sort()).toEqual([
        'platform.organization.suspend',
        'platform.organization.unsuspend',
      ]);
      expect(rows.every((row) => row.platformUserId === team.id)).toBe(true);
      expect(rows.find((r) => r.action === 'platform.organization.suspend')?.changes).toEqual({
        reason: { to: 'Cheque bounced' },
        status: { from: 'trial', to: 'suspended' },
      });

      const trail = platformAuditListResponseSchema.parse(
        (await team.browser.get(`${ORGS}/${id}/audit`)).json(),
      );
      expect(trail.items.map((row) => row.summary)).toEqual([
        'Unsuspended',
        'Suspended: Cheque bounced',
      ]);
      expect(trail.items[0]?.actorName).toBe(team.name);
      // Organization A's trail holds nothing of B.
      const trailA = platformAuditListResponseSchema.parse(
        (await team.browser.get(`${ORGS}/${a.session.company.id}/audit`)).json(),
      );
      expect(trailA.total).toBe(0);
    });

    it('needs a platform session: anonymous and organization sessions are 401', async () => {
      const anonymous = await app.inject({ method: 'GET', url: ORGS });
      expect(anonymous.statusCode).toBe(401);
      const orgAdmin = await a.browser.get(`${ORGS}/${a.session.company.id}`);
      expect(orgAdmin.statusCode).toBe(401);
      const orgSuspend = await a.browser.post(`${ORGS}/${b.session.company.id}/suspend`, {
        reason: 'hostile',
      });
      expect(orgSuspend.statusCode).toBe(401);
    });
  },
);
