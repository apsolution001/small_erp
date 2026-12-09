/**
 * The numbering service against the real database: monthly series, back-dated documents,
 * concurrency, rollback, the 9999 limit, company isolation and prefix changes.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { documentPrefixes, documentSeries } from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { signUpAdmin } from '../../modules/settings/users/test-support.js';
import { isAppError } from '../http/app-error.js';
import { withTenant } from '../tenant/with-tenant.js';
import { buildTestApp } from '../testing.js';
import { DocumentNumberingIntegrityError, nextDocumentNumber } from './numbering.service.js';

describe.skipIf(testDatabaseUrl() === null)('document numbering (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let companyA: string;
  let companyB: string;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    companyA = (await signUpAdmin(app, 'Numbering A')).session.company.id;
    companyB = (await signUpAdmin(app, 'Numbering B')).session.company.id;
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const next = (company: string, type: Parameters<typeof nextDocumentNumber>[1], date: string) =>
    withTenant(tdb.db, company, (t) => nextDocumentNumber(t, type, date));

  it('the first number of a month is 0000, then the series goes up by one', async () => {
    expect(await next(companyA, 'salesInvoice', '2026-12-09')).toBe('INV-1226-0000');
    expect(await next(companyA, 'salesInvoice', '2026-12-31')).toBe('INV-1226-0001');
    expect(await next(companyA, 'salesInvoice', '2026-12-01')).toBe('INV-1226-0002');
  });

  it('the next month restarts at 0000', async () => {
    expect(await next(companyA, 'salesInvoice', '2027-01-01')).toBe('INV-0127-0000');
    expect(await next(companyA, 'salesInvoice', '2026-12-15')).toBe('INV-1226-0003');
  });

  it('a back-dated document takes the next number of its own month', async () => {
    expect(await next(companyA, 'salesInvoice', '2026-11-30')).toBe('INV-1126-0000');
    expect(await next(companyA, 'salesInvoice', '2026-11-02')).toBe('INV-1126-0001');
    // December's series is untouched by November's numbers.
    expect(await next(companyA, 'salesInvoice', '2026-12-20')).toBe('INV-1226-0004');
  });

  it('each document type has its own series and prefix', async () => {
    expect(await next(companyA, 'goodsReceipt', '2026-12-09')).toBe('GRN-1226-0000');
    expect(await next(companyA, 'deliveryChallan', '2026-12-09')).toBe('DCH-1226-0000');
  });

  it('parallel saves get different numbers', async () => {
    const numbers = await Promise.all(
      Array.from({ length: 8 }, () => next(companyA, 'quotation', '2026-12-09')),
    );
    expect(new Set(numbers).size).toBe(8);
    expect([...numbers].sort()).toEqual(
      Array.from({ length: 8 }, (_, n) => `QUO-1226-${String(n).padStart(4, '0')}`),
    );
  });

  it('a save that rolls back uses up no number', async () => {
    expect(await next(companyA, 'receipt', '2026-12-09')).toBe('RCP-1226-0000');
    const failedSave = withTenant(tdb.db, companyA, async (t) => {
      expect(await nextDocumentNumber(t, 'receipt', '2026-12-09')).toBe('RCP-1226-0001');
      throw new Error('document insert failed');
    });
    await expect(failedSave).rejects.toThrow('document insert failed');
    // The first number of a never-committed month also leaves no row behind.
    const failedFirst = withTenant(tdb.db, companyA, async (t) => {
      await nextDocumentNumber(t, 'receipt', '2027-03-10');
      throw new Error('document insert failed');
    });
    await expect(failedFirst).rejects.toThrow('document insert failed');
    expect(await next(companyA, 'receipt', '2026-12-09')).toBe('RCP-1226-0001');
    expect(await next(companyA, 'receipt', '2027-03-10')).toBe('RCP-0327-0000');
  });

  it('the save after 9999 is blocked with document_series_full, other months still work', async () => {
    await withTenant(tdb.db, companyA, async (t) => {
      await t.tx.insert(documentSeries).values({
        companyId: t.companyId,
        documentType: 'payment',
        periodMmyy: '1226',
        lastNo: 9998,
      });
    });
    expect(await next(companyA, 'payment', '2026-12-09')).toBe('PAY-1226-9999');
    const blocked = next(companyA, 'payment', '2026-12-10');
    await expect(blocked).rejects.toSatisfy(
      (error: unknown) =>
        isAppError(error) &&
        error.code === 'document_series_full' &&
        error.statusCode === 422 &&
        error.message.includes('PAY-1226-9999'),
    );
    // Still at 9999: nothing renumbered, no 5-digit series.
    const [row] = await withTenant(tdb.db, companyA, (t) =>
      t.tx
        .select({ lastNo: documentSeries.lastNo })
        .from(documentSeries)
        .where(
          and(
            eq(documentSeries.companyId, t.companyId),
            eq(documentSeries.documentType, 'payment'),
            eq(documentSeries.periodMmyy, '1226'),
          ),
        ),
    );
    expect(row?.lastNo).toBe(9999);
    expect(await next(companyA, 'payment', '2027-01-05')).toBe('PAY-0127-0000');
  });

  it("company A's series does not affect company B", async () => {
    expect(await next(companyB, 'salesInvoice', '2026-12-09')).toBe('INV-1226-0000');
    expect(await next(companyB, 'payment', '2026-12-09')).toBe('PAY-1226-0000');
    const bSees = await withTenant(tdb.db, companyB, (t) =>
      t.tx.execute<{ n: number }>(
        sql`select count(*)::int as n from document_series where company_id <> ${companyB}`,
      ),
    );
    expect(bSees[0]?.n).toBe(0);
  });

  it('a prefix change applies to new numbers only; the series continues', async () => {
    expect(await next(companyB, 'purchaseOrder', '2026-12-09')).toBe('POR-1226-0000');
    await withTenant(tdb.db, companyB, (t) =>
      t.tx
        .update(documentPrefixes)
        .set({ prefix: 'BUY' })
        .where(
          and(
            eq(documentPrefixes.companyId, t.companyId),
            eq(documentPrefixes.documentType, 'purchaseOrder'),
          ),
        ),
    );
    expect(await next(companyB, 'purchaseOrder', '2026-12-09')).toBe('BUY-1226-0001');
    // Company A keeps its own prefix.
    expect(await next(companyA, 'purchaseOrder', '2026-12-09')).toBe('POR-1226-0000');
  });

  it('a missing prefix is an integrity error (500), and uses no number', async () => {
    await withTenant(tdb.db, companyB, (t) =>
      t.tx
        .delete(documentPrefixes)
        .where(
          and(
            eq(documentPrefixes.companyId, t.companyId),
            eq(documentPrefixes.documentType, 'stockTransfer'),
          ),
        ),
    );
    await expect(next(companyB, 'stockTransfer', '2026-12-09')).rejects.toBeInstanceOf(
      DocumentNumberingIntegrityError,
    );
    const rows = await withTenant(tdb.db, companyB, (t) =>
      t.tx
        .select()
        .from(documentSeries)
        .where(
          and(
            eq(documentSeries.companyId, t.companyId),
            eq(documentSeries.documentType, 'stockTransfer'),
          ),
        ),
    );
    expect(rows).toHaveLength(0);
  });

  it('rejects an unknown document type or an invalid date before touching the series', async () => {
    await expect(
      withTenant(tdb.db, companyA, (t) =>
        nextDocumentNumber(t, 'notAType' as Parameters<typeof nextDocumentNumber>[1], '2026-12-09'),
      ),
    ).rejects.toThrow(/Unknown document type/);
    await expect(next(companyA, 'salesInvoice', '2026-02-30')).rejects.toThrow(
      /Invalid document date/,
    );
  });
});
