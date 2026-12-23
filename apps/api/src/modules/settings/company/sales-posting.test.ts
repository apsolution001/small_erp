/**
 * The sales posting switches (`PUT /api/settings/company/sales-posting`): on by default, answered
 * by the session of every user of the company, saved with one audit row that holds only the changed
 * switch (none for an unchanged save), full input only, `masters.company.edit` required, and one
 * company's switches never touch another's.
 * What the switches do to documents: quotation-posting.test.ts and sales-order-posting.test.ts.
 */
import {
  DEFAULT_SALES_POSTING,
  salesPostingSchema,
  sessionResponseSchema,
  type SalesPosting,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authUrl, Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { auditLog, companies } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { addRole } from '../../crm/lead/test-support.js';
import { errorOf, expectStatus, fieldsOf } from '../../documents/test-support.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../users/test-support.js';

const URL = '/api/settings/company/sales-posting';
const BOTH_OFF: SalesPosting = {
  quotationPostingRequired: false,
  salesOrderPostingRequired: false,
};

function put(as: Pick<SignedInUser, 'browser'>, payload: object) {
  return as.browser.request({ method: 'PUT', url: URL, payload });
}

async function save(as: SignedInUser, payload: SalesPosting): Promise<SalesPosting> {
  const response = await put(as, payload);
  expectStatus(response, 200);
  return salesPostingSchema.parse(response.json());
}

/** The switches as the next session answer gives them. */
async function sessionPosting(as: SignedInUser) {
  const response = await as.browser.get(authUrl('session'));
  expectStatus(response, 200);
  return sessionResponseSchema.parse(response.json()).company.salesPosting;
}

describe.skipIf(testDatabaseUrl() === null)(
  'sales posting settings (needs the test database)',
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

    async function stored(companyId: string) {
      const [row] = await tdb.db
        .select({
          quotationPostingRequired: companies.quotationPostingRequired,
          salesOrderPostingRequired: companies.salesOrderPostingRequired,
        })
        .from(companies)
        .where(eq(companies.id, companyId));
      return row;
    }

    it('a new company requires posting for both documents', async () => {
      const admin = await signUpAdmin(app, 'Posting Default Co');
      expect(admin.session.company.salesPosting).toEqual({
        quotationPostingRequired: true,
        salesOrderPostingRequired: true,
      });
      expect(await sessionPosting(admin)).toEqual(DEFAULT_SALES_POSTING);
      expect(await stored(admin.session.company.id)).toEqual(DEFAULT_SALES_POSTING);
    });

    it('answers the saved switches; every user of the company gets them in the next session answer', async () => {
      const admin = await signUpAdmin(app, 'Posting Save Co');
      const staff = await signInWithRole(app, admin, 'Staff');
      const quotationOff = { quotationPostingRequired: false, salesOrderPostingRequired: true };
      expect(await save(admin, quotationOff)).toEqual(quotationOff);
      expect(await sessionPosting(admin)).toEqual(quotationOff);
      expect(await sessionPosting(staff)).toEqual(quotationOff);

      expect(await save(admin, BOTH_OFF)).toEqual(BOTH_OFF);
      expect(await sessionPosting(staff)).toEqual(BOTH_OFF);
      expect(await save(admin, DEFAULT_SALES_POSTING)).toEqual(DEFAULT_SALES_POSTING);
      expect(await sessionPosting(staff)).toEqual(DEFAULT_SALES_POSTING);
    });

    it('audits only the changed switch, and writes nothing for an unchanged save', async () => {
      const admin = await signUpAdmin(app, 'Posting Audit Co');
      const companyId = admin.session.company.id;
      expect(await save(admin, DEFAULT_SALES_POSTING)).toEqual(DEFAULT_SALES_POSTING);
      expect(await auditRows(companyId)).toHaveLength(0);

      const orderOff = { quotationPostingRequired: true, salesOrderPostingRequired: false };
      await save(admin, orderOff);
      const rows = await auditRows(companyId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        userId: admin.session.user.id,
        entityType: 'company',
        entityId: companyId,
        outcome: 'success',
      });
      expect(rows[0]?.changes).toEqual({ salesOrderPostingRequired: { from: true, to: false } });

      await save(admin, orderOff);
      expect(await auditRows(companyId)).toHaveLength(1);
    });

    it('needs the full input: a partial or wrong body is 400 and changes nothing', async () => {
      const admin = await signUpAdmin(app, 'Posting Partial Co');
      const partial = await put(admin, { quotationPostingRequired: false });
      expect(partial.statusCode, partial.body).toBe(400);
      expect(fieldsOf(partial).map((field) => field.path)).toEqual(['salesOrderPostingRequired']);

      const empty = await put(admin, {});
      expect(empty.statusCode).toBe(400);
      const text = await put(admin, {
        quotationPostingRequired: 'false',
        salesOrderPostingRequired: null,
      });
      expect(text.statusCode).toBe(400);
      expect(
        fieldsOf(text)
          .map((field) => field.path)
          .sort(),
      ).toEqual(['quotationPostingRequired', 'salesOrderPostingRequired']);

      expect(await stored(admin.session.company.id)).toEqual(DEFAULT_SALES_POSTING);
      expect(await auditRows(admin.session.company.id)).toHaveLength(0);
    });

    it('needs masters.company.edit: 403 with view only, 401 without a session', async () => {
      const admin = await signUpAdmin(app, 'Posting Rights Co');
      await addRole(admin, 'Company Viewer', ['masters.company.view']);
      await addRole(admin, 'Company Editor', ['masters.company.view', 'masters.company.edit']);
      const viewer = await signInWithRole(app, admin, 'Company Viewer');
      const refused = await put(viewer, BOTH_OFF);
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).code).toBe('forbidden');
      expect((await put({ browser: new Browser(app) }, BOTH_OFF)).statusCode).toBe(401);
      expect(await stored(admin.session.company.id)).toEqual(DEFAULT_SALES_POSTING);

      const editor = await signInWithRole(app, admin, 'Company Editor');
      expect(await save(editor, BOTH_OFF)).toEqual(BOTH_OFF);
    });

    it('never touches another company, even when its id is sent in the body', async () => {
      const a = await signUpAdmin(app, 'Posting Company A');
      const b = await signUpAdmin(app, 'Posting Company B');
      await save(a, BOTH_OFF);
      expect(await sessionPosting(b)).toEqual(DEFAULT_SALES_POSTING);

      const orderOff = { quotationPostingRequired: true, salesOrderPostingRequired: false };
      const response = await put(b, {
        ...orderOff,
        id: a.session.company.id,
        companyId: a.session.company.id,
        company_id: a.session.company.id,
      });
      expectStatus(response, 200);
      expect(await stored(a.session.company.id)).toEqual(BOTH_OFF);
      expect(await stored(b.session.company.id)).toEqual(orderOff);
      expect(await auditRows(a.session.company.id)).toHaveLength(1);
      expect((await auditRows(b.session.company.id)).map((row) => row.entityId)).toEqual([
        b.session.company.id,
      ]);
    });
  },
);
