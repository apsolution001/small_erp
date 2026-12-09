/**
 * Company settings: read and save details + document prefixes in one transaction, one audit row
 * per real change, duplicate / missing prefixes, a database prefix clash as a field error with a
 * full rollback, the GSTIN / state rule, the session showing the new name, permissions and
 * company isolation (the company always comes from the session).
 */
import {
  apiErrorBodySchema,
  companySettingsSchema,
  DOCUMENT_TYPES,
  sessionResponseSchema,
  type CompanySettings,
  type DocumentType,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, companies, documentPrefixes } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { authUrl, Browser } from '../../../core/auth/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../users/test-support.js';

const URL = '/api/settings/company';
const ACTION = 'masters.company.update';

const DEFAULT_PREFIXES = Object.fromEntries(
  Object.entries(DOCUMENT_TYPES).map(([type, { defaultPrefix }]) => [type, defaultPrefix]),
) as Record<DocumentType, string>;

const BLANK_DETAILS = {
  gstin: null,
  pan: null,
  address: null,
  city: null,
  stateCode: null,
  pincode: null,
  phone: null,
  email: null,
};

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

function fieldPaths(response: LightMyRequestResponse): string[] {
  const fields = (errorOf(response).details?.fields ?? []) as { path: string }[];
  return fields.map((field) => field.path).sort();
}

/** The PATCH body that saves `settings` unchanged. */
function inputOf(settings: CompanySettings): Record<string, unknown> {
  return {
    name: settings.name,
    gstin: settings.gstin ?? '',
    pan: settings.pan ?? '',
    address: settings.address ?? '',
    city: settings.city ?? '',
    stateCode: settings.stateCode,
    pincode: settings.pincode ?? '',
    phone: settings.phone ?? '',
    email: settings.email ?? '',
    documentPrefixes: settings.documentPrefixes,
  };
}

function patch(as: SignedInUser, payload: Record<string, unknown>) {
  return as.browser.request({ method: 'PATCH', url: URL, payload });
}

async function read(as: SignedInUser): Promise<CompanySettings> {
  const response = await as.browser.get(URL);
  expect(response.statusCode, response.body).toBe(200);
  return companySettingsSchema.parse(response.json());
}

describe.skipIf(testDatabaseUrl() === null)('Company settings (needs the test database)', () => {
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

  function auditRows(companyId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, ACTION), eq(auditLog.companyId, companyId)));
  }

  function prefixRows(companyId: string) {
    return tdb.db.select().from(documentPrefixes).where(eq(documentPrefixes.companyId, companyId));
  }

  describe('read and save', () => {
    let admin: SignedInUser;

    beforeAll(async () => {
      admin = await signUpAdmin(app, 'Settings Co');
    }, DB_HOOK_TIMEOUT_MS);

    it('a new company reads its name, empty details and the 15 default prefixes', async () => {
      const settings = await read(admin);
      expect(settings).toMatchObject({
        id: admin.session.company.id,
        name: 'Settings Co',
        ...BLANK_DETAILS,
        documentPrefixes: DEFAULT_PREFIXES,
      });
    });

    it('saves details and prefixes (swaps included) in one go, audited once with before / after', async () => {
      const companyId = admin.session.company.id;
      const idsBefore = new Map(
        (await prefixRows(companyId)).map((row) => [row.documentType, row.id]),
      );
      const response = await patch(admin, {
        name: '  Shree Settings Pvt Ltd ',
        gstin: '24abcde1234f1z5',
        pan: 'abcde1234f',
        address: '12, Ring Road',
        city: 'Surat',
        stateCode: '24',
        pincode: '395002',
        phone: '9876543210',
        email: 'Accounts@Example.com',
        documentPrefixes: {
          ...DEFAULT_PREFIXES,
          quotation: 'SOR',
          salesOrder: 'QUO',
          salesInvoice: ' tin ',
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      const saved = companySettingsSchema.parse(response.json());
      expect(saved).toMatchObject({
        name: 'Shree Settings Pvt Ltd',
        gstin: '24ABCDE1234F1Z5',
        pan: 'ABCDE1234F',
        stateCode: '24',
        email: 'accounts@example.com',
        documentPrefixes: {
          ...DEFAULT_PREFIXES,
          quotation: 'SOR',
          salesOrder: 'QUO',
          salesInvoice: 'TIN',
        },
      });
      expect(await read(admin)).toEqual(saved);

      // A rewritten prefix keeps its row identity.
      const idsAfter = new Map(
        (await prefixRows(companyId)).map((row) => [row.documentType, row.id]),
      );
      expect(idsAfter).toEqual(idsBefore);

      const audits = await auditRows(companyId);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        userId: admin.session.user.id,
        entityType: 'company',
        entityId: companyId,
        outcome: 'success',
      });
      expect(audits[0]?.changes).toEqual({
        name: { from: 'Settings Co', to: 'Shree Settings Pvt Ltd' },
        gstin: { from: null, to: '24ABCDE1234F1Z5' },
        pan: { from: null, to: 'ABCDE1234F' },
        address: { from: null, to: '12, Ring Road' },
        city: { from: null, to: 'Surat' },
        stateCode: { from: null, to: '24' },
        pincode: { from: null, to: '395002' },
        phone: { from: null, to: '9876543210' },
        email: { from: null, to: 'accounts@example.com' },
        documentPrefixes: {
          quotation: { from: 'QUO', to: 'SOR' },
          salesOrder: { from: 'SOR', to: 'QUO' },
          salesInvoice: { from: 'INV', to: 'TIN' },
        },
      });

      // The session reads the name from the company row.
      const me = sessionResponseSchema.parse((await admin.browser.get(authUrl('session'))).json());
      expect(me.company.name).toBe('Shree Settings Pvt Ltd');
    });

    it('saving the same values again changes nothing and writes no audit row', async () => {
      const current = await read(admin);
      const input = inputOf(current);
      const response = await patch(admin, input);
      expect(response.statusCode, response.body).toBe(200);
      expect(companySettingsSchema.parse(response.json())).toEqual(current);
      expect(await auditRows(admin.session.company.id)).toHaveLength(1);
    });

    it('a prefix-only change moves updatedAt and audits only the prefix', async () => {
      const before = await read(admin);
      const input = inputOf(before);
      const response = await patch(admin, {
        ...input,
        documentPrefixes: { ...before.documentPrefixes, payment: 'PMT' },
      });
      expect(response.statusCode, response.body).toBe(200);
      const after = companySettingsSchema.parse(response.json());
      expect(after.documentPrefixes.payment).toBe('PMT');
      expect(Date.parse(after.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
      const audits = await auditRows(admin.session.company.id);
      expect(audits).toHaveLength(2);
      expect(audits.map((row) => row.changes)).toContainEqual({
        documentPrefixes: { payment: { from: 'PAY', to: 'PMT' } },
      });
    });
  });

  describe('validation', () => {
    let admin: SignedInUser;
    const base = { name: 'Rules Co', documentPrefixes: DEFAULT_PREFIXES };

    beforeAll(async () => {
      admin = await signUpAdmin(app, 'Rules Co');
    }, DB_HOOK_TIMEOUT_MS);

    it('two document types with the same prefix: field error on the later type, nothing saved', async () => {
      const response = await patch(admin, {
        ...base,
        name: 'Renamed',
        documentPrefixes: { ...DEFAULT_PREFIXES, quotation: 'INV' },
      });
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('validation_failed');
      expect(errorOf(response).details?.fields).toEqual([
        expect.objectContaining({
          path: 'documentPrefixes.salesInvoice',
          message: 'INV is already used for Quotation.',
        }),
      ]);
      expect((await read(admin)).name).toBe('Rules Co');
    });

    it('a missing or unknown document type and a bad prefix are field errors', async () => {
      const withoutPayment: Partial<Record<DocumentType, string>> = { ...DEFAULT_PREFIXES };
      delete withoutPayment.payment;
      const missing = await patch(admin, { ...base, documentPrefixes: withoutPayment });
      expect(missing.statusCode).toBe(400);
      expect(fieldPaths(missing)).toEqual(['documentPrefixes.payment']);

      const unknown = await patch(admin, {
        ...base,
        documentPrefixes: { ...DEFAULT_PREFIXES, creditNote: 'CRN' },
      });
      expect(unknown.statusCode).toBe(400);
      expect(fieldPaths(unknown)).toEqual(['documentPrefixes']);

      const bad = await patch(admin, {
        ...base,
        documentPrefixes: { ...DEFAULT_PREFIXES, receipt: 'R1', payment: 'PAYM' },
      });
      expect(bad.statusCode).toBe(400);
      expect(fieldPaths(bad)).toEqual(['documentPrefixes.payment', 'documentPrefixes.receipt']);

      const noPrefixes = await patch(admin, { name: 'Rules Co' });
      expect(noPrefixes.statusCode).toBe(400);
      expect(fieldPaths(noPrefixes)).toEqual(['documentPrefixes']);
    });

    it('a prefix clash found by the database is a field error on that type, and rolls back', async () => {
      const companyId = admin.session.company.id;
      // A row of a type no longer in the registry still holds its prefix in the unique index.
      await tdb.db
        .insert(documentPrefixes)
        .values({ companyId, documentType: 'retiredType', prefix: 'ZZZ' });
      const response = await patch(admin, {
        ...base,
        name: 'Should Roll Back',
        documentPrefixes: { ...DEFAULT_PREFIXES, salesInvoice: 'ZZZ' },
      });
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).details?.fields).toEqual([
        {
          path: 'documentPrefixes.salesInvoice',
          code: 'duplicate',
          message: 'ZZZ is already used for another document type. Use a different prefix.',
        },
      ]);
      const after = await read(admin);
      expect(after.name).toBe('Rules Co');
      expect(after.documentPrefixes).toEqual(DEFAULT_PREFIXES);
      expect(await auditRows(companyId)).toHaveLength(0);
    });

    it('GSTIN must start with the chosen state code; either alone is fine', async () => {
      const mismatch = await patch(admin, { ...base, gstin: '27ABCDE1234F1Z5', stateCode: '24' });
      expect(mismatch.statusCode).toBe(400);
      expect(errorOf(mismatch).details?.fields).toEqual([
        {
          path: 'gstin',
          code: 'state_mismatch',
          message:
            'GSTIN 27ABCDE1234F1Z5 starts with 27, but the state Gujarat has code 24. Check the GSTIN or the state.',
        },
      ]);

      const gstinOnly = await patch(admin, { ...base, gstin: '27ABCDE1234F1Z5' });
      expect(gstinOnly.statusCode, gstinOnly.body).toBe(200);
      const stateOnly = await patch(admin, { ...base, stateCode: '24' });
      expect(stateOnly.statusCode, stateOnly.body).toBe(200);
      expect(companySettingsSchema.parse(stateOnly.json())).toMatchObject({
        gstin: null,
        stateCode: '24',
      });
    });

    it('rejects invalid details with per-field errors', async () => {
      const response = await patch(admin, {
        ...base,
        name: ' ',
        gstin: 'NOT-A-GSTIN',
        pan: '123',
        pincode: '012345',
        stateCode: '25',
        email: 'nope',
      });
      expect(response.statusCode).toBe(400);
      expect(fieldPaths(response)).toEqual([
        'email',
        'gstin',
        'name',
        'pan',
        'pincode',
        'stateCode',
      ]);
    });
  });

  describe('permissions and isolation', () => {
    let admin: SignedInUser;

    beforeAll(async () => {
      admin = await signUpAdmin(app, 'Guarded Co');
    }, DB_HOOK_TIMEOUT_MS);

    const input = (name: string) => ({ name, documentPrefixes: DEFAULT_PREFIXES });

    it('anonymous gets 401 on both routes', async () => {
      const anonymous = new Browser(app);
      expect((await anonymous.get(URL)).statusCode).toBe(401);
      const response = await anonymous.request({
        method: 'PATCH',
        url: URL,
        payload: input('X'),
      });
      expect(response.statusCode).toBe(401);
    });

    it('Staff (default role) may view but not edit', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      expect((await staff.browser.get(URL)).statusCode).toBe(200);
      expect((await patch(staff, input('Staff Was Here'))).statusCode).toBe(403);
      expect((await read(admin)).name).toBe('Guarded Co');
    });

    it('a role without masters.company.view gets 403 on both', async () => {
      const role = await admin.browser.post('/api/settings/roles', {
        name: 'UOM Clerk',
        permissions: ['masters.uom.view'],
      });
      expect(role.statusCode, role.body).toBe(201);
      const clerk = await signInWithRole(app, admin, 'UOM Clerk');
      expect((await clerk.browser.get(URL)).statusCode).toBe(403);
      expect((await patch(clerk, input('Clerk Was Here'))).statusCode).toBe(403);
    });

    it('Manager (default role) may view and edit', async () => {
      const manager = await signInWithRole(app, admin, 'Manager');
      expect((await manager.browser.get(URL)).statusCode).toBe(200);
      const response = await patch(manager, input('Guarded Co (Manager)'));
      expect(response.statusCode, response.body).toBe(200);
      const [audit] = await auditRows(admin.session.company.id);
      expect(audit?.userId).toBe(manager.id);
    });

    it('company B only ever reads and changes its own company, whatever ids the body carries', async () => {
      const b = await signUpAdmin(app, 'Other Co');
      const aId = admin.session.company.id;
      const aBefore = await read(admin);

      const bRead = await read(b);
      expect(bRead.id).toBe(b.session.company.id);
      expect(bRead.name).toBe('Other Co');

      const response = await patch(b, {
        ...input('Other Co Renamed'),
        id: aId,
        companyId: aId,
        company_id: aId,
        documentPrefixes: { ...DEFAULT_PREFIXES, quotation: 'OQT' },
      });
      expect(response.statusCode, response.body).toBe(200);
      const bAfter = companySettingsSchema.parse(response.json());
      expect(bAfter.id).toBe(b.session.company.id);
      expect(bAfter.name).toBe('Other Co Renamed');

      expect(await read(admin)).toEqual(aBefore);
      const [aRow] = await tdb.db.select().from(companies).where(eq(companies.id, aId));
      expect(aRow?.name).toBe(aBefore.name);
      const aPrefixes = await prefixRows(aId);
      expect(aPrefixes.find((row) => row.documentType === 'quotation')?.prefix).toBe('QUO');
      // B's audit row belongs to B.
      const bAudits = await auditRows(b.session.company.id);
      expect(bAudits).toHaveLength(1);
      expect(bAudits[0]?.entityId).toBe(b.session.company.id);

      // The same prefix is fine in another company.
      const sameAsB = await patch(admin, {
        ...input(aBefore.name),
        documentPrefixes: { ...DEFAULT_PREFIXES, quotation: 'OQT' },
      });
      expect(sameAsB.statusCode, sameAsB.body).toBe(200);
    });
  });
});
