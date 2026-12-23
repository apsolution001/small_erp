/**
 * The purchase posting switches (`PUT /api/settings/company/purchase-posting`): on by default,
 * answered by the session, saved with one audit row that holds only the changed switch, full input
 * only, `masters.company.edit` required, and one company's switches never touch another's or the
 * sales switches. What they do to documents: purchase-common/purchase-posting.test.ts.
 */
import {
  DEFAULT_PURCHASE_POSTING,
  DEFAULT_SALES_POSTING,
  purchasePostingSchema,
  sessionResponseSchema,
  type PurchasePosting,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authUrl, Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../crm/lead/test-support.js';
import { errorOf, expectStatus, fieldsOf } from '../../documents/test-support.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../users/test-support.js';

const URL = '/api/settings/company/purchase-posting';
const ALL_OFF: PurchasePosting = {
  purchaseOrderPostingRequired: false,
  goodsReceiptPostingRequired: false,
  purchaseBillPostingRequired: false,
  purchaseReturnPostingRequired: false,
};

function put(as: Pick<SignedInUser, 'browser'>, payload: object) {
  return as.browser.request({ method: 'PUT', url: URL, payload });
}

async function save(as: SignedInUser, payload: PurchasePosting): Promise<PurchasePosting> {
  const response = await put(as, payload);
  expectStatus(response, 200);
  return purchasePostingSchema.parse(response.json());
}

async function sessionCompany(as: SignedInUser) {
  const response = await as.browser.get(authUrl('session'));
  expectStatus(response, 200);
  return sessionResponseSchema.parse(response.json()).company;
}

describe.skipIf(testDatabaseUrl() === null)(
  'purchase posting settings (needs the test database)',
  () => {
    let tdb: TestDatabase;
    let app: FastifyInstance;

    beforeAll(async () => {
      tdb = await acquireTestDatabase();
      app = await buildTestApp({
        env: { RATE_LIMIT_MAX: '100000' },
        deps: { db: tdb.handle },
      });
    }, DB_HOOK_TIMEOUT_MS);

    afterAll(async () => {
      await app.close();
      await tdb.release();
    });

    function auditRows(companyId: string) {
      return tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.company.update'), eq(auditLog.companyId, companyId)),
        );
    }

    it('is on for every document by default; a save reaches every user and leaves sales alone', async () => {
      const admin = await signUpAdmin(app, 'Purchase Switch Co');
      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await sessionCompany(admin)).purchasePosting).toEqual(DEFAULT_PURCHASE_POSTING);

      expect(await save(admin, ALL_OFF)).toEqual(ALL_OFF);
      const company = await sessionCompany(staff);
      expect(company.purchasePosting).toEqual(ALL_OFF);
      expect(company.salesPosting).toEqual(DEFAULT_SALES_POSTING);
    });

    it('audits only the changed switch, and writes nothing for an unchanged save', async () => {
      const admin = await signUpAdmin(app, 'Purchase Switch Audit Co');
      const companyId = admin.session.company.id;
      await save(admin, DEFAULT_PURCHASE_POSTING);
      expect(await auditRows(companyId)).toHaveLength(0);

      const receiptOff = { ...DEFAULT_PURCHASE_POSTING, goodsReceiptPostingRequired: false };
      await save(admin, receiptOff);
      await save(admin, receiptOff);
      const rows = await auditRows(companyId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.changes).toEqual({ goodsReceiptPostingRequired: { from: true, to: false } });
    });

    it('needs the full input and masters.company.edit', async () => {
      const admin = await signUpAdmin(app, 'Purchase Switch Rights Co');
      const partial = await put(admin, { goodsReceiptPostingRequired: false });
      expect(partial.statusCode, partial.body).toBe(400);
      expect(
        fieldsOf(partial)
          .map((field) => field.path)
          .sort(),
      ).toEqual([
        'purchaseBillPostingRequired',
        'purchaseOrderPostingRequired',
        'purchaseReturnPostingRequired',
      ]);

      await addRole(admin, 'Company Viewer', ['masters.company.view']);
      const viewer = await signInWithRole(app, admin, 'Company Viewer');
      const refused = await put(viewer, ALL_OFF);
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).code).toBe('forbidden');
      expect((await put({ browser: new Browser(app) }, ALL_OFF)).statusCode).toBe(401);
      expect((await sessionCompany(admin)).purchasePosting).toEqual(DEFAULT_PURCHASE_POSTING);
    });

    it('never touches another company, even when its id is sent in the body', async () => {
      const a = await signUpAdmin(app, 'Purchase Switch A');
      const b = await signUpAdmin(app, 'Purchase Switch B');
      const id = a.session.company.id;
      expectStatus(await put(b, { ...ALL_OFF, id, companyId: id, company_id: id }), 200);
      expect((await sessionCompany(a)).purchasePosting).toEqual(DEFAULT_PURCHASE_POSTING);
      expect((await sessionCompany(b)).purchasePosting).toEqual(ALL_OFF);
    });
  },
);
