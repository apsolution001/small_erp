/**
 * Sales returns: drafts (customer and warehouse from the challan, no stock), post (SRT number,
 * stock IN ledger rows, challan returned qty up), the returnable limit (on save, at post, two posts
 * at the same time), cancel (stock back OUT, returned qty down, refused when that would make stock
 * negative), unposted / cancelled / other-company challans refused, list / export, company
 * isolation, permissions per action, and ledger = balance after every test.
 *
 * Challans are seeded straight into the tables (`./test-support.ts`), not through the challan API.
 */
import { randomUUID } from 'node:crypto';
import {
  salesReturnListResponseSchema,
  salesReturnSchema,
  type Item,
  type SalesReturn,
  type SalesReturnInput,
} from '@erp/shared';
import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { postStock } from '../../../core/stock/stock.service.js';
import { balanceDrift } from '../../../core/stock/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { addRole } from '../../crm/lead/test-support.js';
import { signInWithRole, type SignedInUser } from '../../settings/users/test-support.js';
import {
  addSalesItem,
  addSalesWarehouse,
  errorOf,
  fieldsOf,
  onHand,
  seedStock,
  setUpSalesCompany,
  type SalesCompany,
} from '../sales-common/test-support.js';
import {
  cancelDeliveryChallan,
  challanLineReturnedQty,
  seedDeliveryChallan,
  type SeededChallan,
} from './test-support.js';

const BASE = '/api/sales/returns';

describe.skipIf(testDatabaseUrl() === null)('sales returns (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let a: SalesCompany;
  let b: SalesCompany;
  let itemNo = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({
      env: { RATE_LIMIT_MAX: '100000' },
      deps: { db: tdb.handle },
    });
    a = await setUpSalesCompany(app, tdb.db, 'Sales Return Company A');
    b = await setUpSalesCompany(app, tdb.db, 'Sales Return Company B');
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
    expect(await balanceDrift(tdb.db, b.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  /** A fresh item (KG unless `uomOf` says otherwise), so stock of one test never meets another's. */
  const newItem = (co: SalesCompany = a, uomOf: Item = co.steel) => {
    itemNo += 1;
    return addSalesItem(co, `SR-${String(itemNo).padStart(4, '0')}`, uomOf);
  };

  /**
   * A posted challan of `delivered` out of a warehouse that held `stocked` of the item
   * (default: exactly what was delivered, so the warehouse ends at 0).
   */
  async function deliveredChallan(
    item: Item,
    delivered: string,
    options: { co?: SalesCompany; warehouseId?: string; stocked?: string } = {},
  ): Promise<SeededChallan> {
    const co = options.co ?? a;
    const warehouseId = options.warehouseId ?? co.warehouse.id;
    await seedStock(tdb.db, co, item.id, warehouseId, options.stocked ?? delivered);
    return seedDeliveryChallan(tdb.db, co, {
      warehouseId,
      lines: [{ itemId: item.id, qty: delivered }],
    });
  }

  function body(
    challan: SeededChallan,
    qty: string,
    overrides: Partial<SalesReturnInput> = {},
  ): SalesReturnInput {
    return {
      deliveryChallanId: challan.id,
      documentDate: '2026-12-08',
      lines: [{ deliveryChallanLineId: challan.lineIds[0] ?? '', qty }],
      ...overrides,
    };
  }

  async function create(input: SalesReturnInput, as: SignedInUser = a.admin) {
    const response = await as.browser.post(BASE, input);
    expect(response.statusCode, response.body).toBe(201);
    return salesReturnSchema.parse(response.json());
  }

  const postReturn = (id: string, as: SignedInUser = a.admin) =>
    as.browser.post(`${BASE}/${id}/post`);
  const cancelReturn = (id: string, as: SignedInUser = a.admin) =>
    as.browser.post(`${BASE}/${id}/cancel`);
  const patch = (id: string, input: SalesReturnInput, as: SignedInUser = a.admin) =>
    as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: input });
  const remove = (id: string, as: SignedInUser = a.admin) =>
    as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

  async function posted(input: SalesReturnInput): Promise<SalesReturn> {
    const draft = await create(input);
    const response = await postReturn(draft.id);
    expect(response.statusCode, response.body).toBe(200);
    return salesReturnSchema.parse(response.json());
  }

  const stock = (item: Item, warehouseId = a.warehouse.id) =>
    onHand(tdb.db, a, item.id, warehouseId);
  const returned = (challan: SeededChallan, index = 0) =>
    challanLineReturnedQty(tdb.db, challan.lineIds[index] ?? '');

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  function ledgerOf(documentId: string) {
    return tdb.db
      .select({
        qtyIn: stockLedger.qtyIn,
        qtyOut: stockLedger.qtyOut,
        documentType: stockLedger.documentType,
        documentLineId: stockLedger.documentLineId,
        itemId: stockLedger.itemId,
        warehouseId: stockLedger.warehouseId,
        postingDate: stockLedger.postingDate,
      })
      .from(stockLedger)
      .where(eq(stockLedger.documentId, documentId))
      .orderBy(asc(stockLedger.createdAt), asc(stockLedger.qtyOut));
  }

  describe('drafts', () => {
    it('takes customer, warehouse and items from the challan and moves no stock', async () => {
      const item = await newItem();
      const yard = await addSalesWarehouse(a, `YRD${String(itemNo)}`);
      const challan = await deliveredChallan(item, '10', { warehouseId: yard.id });
      const draft = await create(body(challan, '3', { reason: ' Damaged ', notes: ' re-pack ' }));
      expect(draft).toMatchObject({
        status: 'DRAFT',
        number: null,
        customer: { id: a.customerMh.id, code: 'CUS-MH', stateCode: '27' },
        deliveryChallan: { id: challan.id, number: challan.number },
        warehouse: { id: yard.id, code: yard.code, name: yard.name },
        reason: 'Damaged',
        notes: 're-pack',
        lines: [
          {
            id: expect.any(String) as string,
            lineNo: 1,
            item: expect.objectContaining({ id: item.id, uomCode: 'KG' }) as object,
            qty: '3.000',
            deliveryChallanLineId: challan.lineIds[0],
          },
        ],
      });
      expect(await stock(item, yard.id)).toBe('0.000');
      expect(await ledgerOf(draft.id)).toEqual([]);
      expect(await returned(challan)).toBe('0.000');
      expect(await audits('sales.return.create', draft.id)).toHaveLength(1);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).json()).toEqual(draft);
    });

    it('ignores a customer or warehouse sent by the browser', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '5');
      const other = await addSalesWarehouse(a, `OTH${String(itemNo)}`);
      const draft = await create({
        ...body(challan, '1'),
        customerId: a.customerGj.id,
        warehouseId: other.id,
        companyId: b.companyId,
      } as SalesReturnInput);
      expect(draft.customer.id).toBe(a.customerMh.id);
      expect(draft.warehouse.id).toBe(a.warehouse.id);
    });

    it('refuses a draft, cancelled or unknown challan, a line of another challan and extra decimals', async () => {
      const item = await newItem();
      const draftChallan = await seedDeliveryChallan(tdb.db, a, {
        lines: [{ itemId: item.id, qty: '5' }],
        status: 'DRAFT',
      });
      const cancelled = await deliveredChallan(item, '5');
      await cancelDeliveryChallan(tdb.db, a, cancelled.id);
      for (const [challan, code] of [
        [draftChallan, 'not_posted'],
        [cancelled, 'reference_cancelled'],
        [{ ...cancelled, id: randomUUID() }, 'reference_not_found'],
      ] as const) {
        const response = await a.admin.browser.post(BASE, body(challan, '1'));
        expect(response.statusCode).toBe(400);
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'deliveryChallanId', code }),
        ]);
      }

      const challan = await deliveredChallan(item, '5');
      const other = await deliveredChallan(item, '5');
      const wrongLine = await a.admin.browser.post(BASE, {
        ...body(challan, '1'),
        lines: [{ deliveryChallanLineId: other.lineIds[0] ?? '', qty: '1' }],
      });
      expect(fieldsOf(wrongLine)).toEqual([
        expect.objectContaining({
          path: 'lines.0.deliveryChallanLineId',
          code: 'reference_not_found',
        }),
      ]);

      const box = await newItem(a, a.bolt);
      const boxes = await deliveredChallan(box, '5');
      const decimals = await a.admin.browser.post(BASE, body(boxes, '1.5'));
      expect(fieldsOf(decimals)).toEqual([
        { path: 'lines.0.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
      ]);
    });

    it('edits (audited) and deletes a draft; a no-op edit writes nothing', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      const draft = await create(body(challan, '2'));
      const edited = await patch(draft.id, body(challan, '4', { reason: 'Wrong size' }));
      expect(edited.statusCode, edited.body).toBe(200);
      expect(salesReturnSchema.parse(edited.json())).toMatchObject({
        reason: 'Wrong size',
        lines: [expect.objectContaining({ qty: '4.000' })],
      });
      expect((await patch(draft.id, body(challan, '4', { reason: 'Wrong size' }))).statusCode).toBe(
        200,
      );
      const updates = await audits('sales.return.update', draft.id);
      expect(updates).toHaveLength(1);
      expect(updates[0]?.changes).toMatchObject({
        reason: { from: null, to: 'Wrong size' },
        lines: { from: [expect.objectContaining({ qty: '2.000' })] },
      });
      expect((await remove(draft.id)).statusCode).toBe(204);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('sales.return.delete', draft.id)).toHaveLength(1);
    });
  });

  describe('post and cancel', () => {
    it('posts: SRT number, stock IN ledger rows into the challan warehouse, returned qty up', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      expect(await stock(item)).toBe('0.000');
      const draft = await create(body(challan, '3'));
      const response = await postReturn(draft.id);
      expect(response.statusCode, response.body).toBe(200);
      const done = salesReturnSchema.parse(response.json());
      expect(done).toMatchObject({ status: 'POSTED', number: 'SRT-1226-0000' });
      expect(done.postedAt).not.toBeNull();
      expect(await stock(item)).toBe('3.000');
      expect(await returned(challan)).toBe('3.000');
      expect(await ledgerOf(draft.id)).toEqual([
        {
          qtyIn: '3.000',
          qtyOut: '0.000',
          documentType: 'salesReturn',
          documentLineId: done.lines[0]?.id,
          itemId: item.id,
          warehouseId: a.warehouse.id,
          postingDate: '2026-12-08',
        },
      ]);
      expect((await audits('sales.return.post', draft.id))[0]?.changes).toEqual({
        status: { from: 'DRAFT', to: 'POSTED' },
        number: { to: 'SRT-1226-0000' },
      });
      // Back-dated into November: its own series.
      const november = await posted(body(challan, '1', { documentDate: '2026-11-30' }));
      expect(november.number).toBe('SRT-1126-0000');
      expect(await stock(item)).toBe('4.000');

      for (const refused of [
        await patch(draft.id, body(challan, '1')),
        await remove(draft.id),
        await postReturn(draft.id),
      ]) {
        expect(refused.statusCode).toBe(409);
        expect(errorOf(refused).code).toBe('not_allowed');
      }
    });

    it('cancels: stock back OUT, returned qty down, number kept; only a posted return', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      const draft = await create(body(challan, '4'));
      const early = await cancelReturn(draft.id);
      expect(early.statusCode).toBe(409);
      expect(errorOf(early).message).toBe(
        'This sales return is a draft. Delete it instead of cancelling.',
      );
      expect((await postReturn(draft.id)).statusCode).toBe(200);
      expect(await stock(item)).toBe('4.000');

      const response = await cancelReturn(draft.id);
      expect(response.statusCode, response.body).toBe(200);
      expect(salesReturnSchema.parse(response.json())).toMatchObject({
        status: 'CANCELLED',
        number: expect.stringMatching(/^SRT-1226-\d{4}$/) as string,
      });
      expect(await stock(item)).toBe('0.000');
      expect(await returned(challan)).toBe('0.000');
      const ledger = await ledgerOf(draft.id);
      expect(ledger.map((row) => [row.qtyIn, row.qtyOut])).toEqual([
        ['4.000', '0.000'],
        ['0.000', '4.000'],
      ]);
      expect(await audits('sales.return.cancel', draft.id)).toHaveLength(1);
      const again = await cancelReturn(draft.id);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).message).toBe('This sales return is already cancelled.');
      // The quantity is returnable again.
      await posted(body(challan, '10'));
      expect(await stock(item)).toBe('10.000');
      expect(await returned(challan)).toBe('10.000');
    });

    it('refuses a cancel that would make stock negative (nothing changes)', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      const done = await posted(body(challan, '6'));
      // 5 of the 6 taken back already left the warehouse again.
      await withTenant(tdb.db, a.companyId, (t) =>
        postStock(t, {
          documentType: 'stockAdjustment',
          documentId: randomUUID(),
          postingDate: '2026-12-09',
          userId: a.userId,
          lines: [{ itemId: item.id, warehouseId: a.warehouse.id, qty: '5', direction: 'OUT' }],
        }),
      );
      const response = await cancelReturn(done.id);
      expect(response.statusCode, response.body).toBe(422);
      expect(errorOf(response)).toMatchObject({
        code: 'insufficient_stock',
        message: expect.stringContaining('Only 1 KG') as string,
      });
      const still = salesReturnSchema.parse(
        (await a.admin.browser.get(`${BASE}/${done.id}`)).json(),
      );
      expect(still).toMatchObject({ status: 'POSTED', cancelledAt: null });
      expect(await returned(challan)).toBe('6.000');
      expect(await stock(item)).toBe('1.000');
      expect(await ledgerOf(done.id)).toHaveLength(1);
    });
  });

  describe('returnable limit', () => {
    it('delivered − returned, summed over lines, checked on save and again at post', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      await posted(body(challan, '3'));

      const over = await a.admin.browser.post(BASE, body(challan, '7.5'));
      expect(over.statusCode).toBe(400);
      expect(fieldsOf(over)).toEqual([
        {
          path: 'lines.0.qty',
          code: 'exceeds_returnable',
          message: `Only 7 KG of ${item.code} on ${challan.number ?? ''} can still be returned.`,
        },
      ]);
      const twoLines = await a.admin.browser.post(BASE, {
        ...body(challan, '4'),
        lines: [
          { deliveryChallanLineId: challan.lineIds[0] ?? '', qty: '4' },
          { deliveryChallanLineId: challan.lineIds[0] ?? '', qty: '4' },
        ],
      });
      expect(fieldsOf(twoLines).map((f) => f.path)).toEqual(['lines.0.qty', 'lines.1.qty']);

      const one = await create(body(challan, '5'));
      const two = await create(body(challan, '5'));
      expect((await postReturn(one.id)).statusCode).toBe(200);
      const refused = await postReturn(two.id);
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)[0]).toMatchObject({
        path: 'lines.0.qty',
        code: 'exceeds_returnable',
      });
      expect(await returned(challan)).toBe('8.000');
      expect(await stock(item)).toBe('8.000');
    });

    it('two posts at the same time cannot over-return', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '7');
      const one = await create(body(challan, '5'));
      const two = await create(body(challan, '5'));
      const results = await Promise.all([postReturn(one.id), postReturn(two.id)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
      expect(await returned(challan)).toBe('5.000');
      expect(await stock(item)).toBe('5.000');
    });
  });

  describe('list, export, isolation, permissions', () => {
    it('filters (status, customer, challan, dates), searches and exports (audited)', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      const october = await create(
        body(challan, '1', { documentDate: '2026-10-20', reason: 'Late' }),
      );
      const list = async (query: string) => {
        const response = await a.admin.browser.get(`${BASE}?${query}`);
        expect(response.statusCode, response.body).toBe(200);
        return salesReturnListResponseSchema.parse(response.json());
      };
      expect((await list('dateFrom=2026-10-01&dateTo=2026-10-31')).items.map((r) => r.id)).toEqual([
        october.id,
      ]);
      expect((await list(`q=${challan.number ?? ''}`)).items.map((r) => r.id)).toEqual([
        october.id,
      ]);
      expect((await list(`deliveryChallanId=${challan.id}`)).items.map((r) => r.id)).toEqual([
        october.id,
      ]);
      expect(
        (await list(`customerId=${a.customerMh.id}&status=DRAFT&q=Pune`)).total,
      ).toBeGreaterThan(0);
      expect((await list(`customerId=${a.customerGj.id}`)).total).toBe(0);
      const done = await list('status=POSTED&sort=number&dir=desc');
      expect(done.items.every((r) => r.status === 'POSTED')).toBe(true);
      expect((await list(`q=${done.items[0]?.number ?? ''}`)).items).toHaveLength(1);

      const exported = await a.admin.browser.get(
        `${BASE}/export?dateFrom=2026-10-01&dateTo=2026-10-31`,
      );
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(/sales-returns-.*\.xlsx/);
      expect(await readXlsxRows(exported.rawPayload)).toEqual([
        [
          'Number',
          'Date',
          'Status',
          'Customer code',
          'Customer',
          'Delivery challan',
          'Warehouse',
          'Reason',
        ],
        [
          '',
          '2026-10-20',
          'Draft',
          'CUS-MH',
          'Pune Engineering',
          challan.number ?? '',
          'Main Store',
          'Late',
        ],
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'sales.return.export'), eq(auditLog.companyId, a.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1 });
    });

    it('another company cannot see or act on the return, nor return against its challan', async () => {
      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      const draft = await create(body(challan, '1'));
      const done = await posted(body(challan, '1'));
      for (const response of [
        await b.admin.browser.get(`${BASE}/${draft.id}`),
        await patch(draft.id, body(challan, '1'), b.admin),
        await remove(draft.id, b.admin),
        await postReturn(draft.id, b.admin),
        await cancelReturn(done.id, b.admin),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      const others = salesReturnListResponseSchema.parse((await b.admin.browser.get(BASE)).json());
      expect(others.items.some((r) => r.id === draft.id || r.id === done.id)).toBe(false);
      const refused = await b.admin.browser.post(BASE, body(challan, '1'));
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'deliveryChallanId', code: 'reference_not_found' }),
      ]);
      // B's own challan with A's challan line: the line is not on B's challan.
      const bItem = await newItem(b);
      const bChallan = await deliveredChallan(bItem, '5', { co: b });
      const mixed = await b.admin.browser.post(BASE, {
        ...body(bChallan, '1'),
        lines: [{ deliveryChallanLineId: challan.lineIds[0] ?? '', qty: '1' }],
      });
      expect(fieldsOf(mixed)).toEqual([
        expect.objectContaining({
          path: 'lines.0.deliveryChallanLineId',
          code: 'reference_not_found',
        }),
      ]);
      expect((await a.admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      expect(await returned(challan)).toBe('1.000');
    });

    it('checks the permission of every action', async () => {
      await addRole(a.admin, 'Return viewer', ['sales.return.view']);
      await addRole(a.admin, 'Return clerk', [
        'sales.return.view',
        'sales.return.create',
        'sales.return.edit',
      ]);
      await addRole(a.admin, 'Return poster', [
        'sales.return.view',
        'sales.return.post',
        'sales.return.cancel',
        'sales.return.export',
      ]);
      const viewer = await signInWithRole(app, a.admin, 'Return viewer');
      const clerk = await signInWithRole(app, a.admin, 'Return clerk');
      const poster = await signInWithRole(app, a.admin, 'Return poster');
      const staff = await signInWithRole(app, a.admin, 'Staff');

      const item = await newItem();
      const challan = await deliveredChallan(item, '10');
      const draft = await create(body(challan, '1'));
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      for (const response of [
        await viewer.browser.post(BASE, body(challan, '1')),
        await patch(draft.id, body(challan, '1'), viewer),
        await remove(draft.id, viewer),
        await postReturn(draft.id, viewer),
        await cancelReturn(draft.id, viewer),
        await viewer.browser.get(`${BASE}/export`),
        await postReturn(draft.id, clerk),
        await poster.browser.post(BASE, body(challan, '1')),
        await remove(draft.id, poster),
      ]) {
        expect(response.statusCode).toBe(403);
      }
      const mine = await create(body(challan, '1'), clerk);
      expect((await patch(mine.id, body(challan, '2'), clerk)).statusCode).toBe(200);
      expect((await remove(mine.id, clerk)).statusCode).toBe(204);
      expect((await postReturn(draft.id, poster)).statusCode).toBe(200);
      expect((await cancelReturn(draft.id, clerk)).statusCode).toBe(403);
      expect((await cancelReturn(draft.id, poster)).statusCode).toBe(200);
      expect((await poster.browser.get(`${BASE}/export`)).statusCode).toBe(200);
    });
  });
});
