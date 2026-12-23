/**
 * Purchase returns: drafts (supplier and warehouse from the GRN, no stock), post (PRT number,
 * stock OUT, GRN returned qty up), the returnable limit (on save, at post, two posts at the same
 * time), insufficient stock, cancel (stock back IN, returned qty down), list / export, company
 * isolation, permissions per action, and ledger = balance after every test.
 */
import { randomUUID } from 'node:crypto';
import {
  purchaseReturnListResponseSchema,
  purchaseReturnSchema,
  type PurchaseReturn,
  type PurchaseReturnInput,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, goodsReceiptLines, stockLedger } from '../../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import { postStock, stockOnHand } from '../../../core/stock/stock.service.js';
import {
  balanceDrift,
  seedItem,
  seedUom,
  seedWarehouse,
  type SeedActor,
} from '../../../core/stock/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import { readXlsxRows } from '../../../core/export/test-support.js';
import { buildTestApp } from '../../../core/testing.js';
import { addRole, errorOf, fieldsOf } from '../../crm/lead/test-support.js';
import {
  signInWithRole,
  signUpAdmin,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import {
  actorOf,
  addSupplier,
  cancelGoodsReceipt,
  seedGoodsReceipt,
  seedUnit,
  type SeededGoodsReceipt,
} from '../bill/test-support.js';

const BASE = '/api/purchase/returns';

describe.skipIf(testDatabaseUrl() === null)('purchase returns (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let a: SeedActor;
  let supplier: string;
  let kg: string;
  let main: string;
  let yard: string;
  let itemNo = 0;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Returns Co');
    a = actorOf(admin);
    supplier = await addSupplier(admin, 'SUPP-0001', '27');
    kg = await seedUom(tdb.db, a, 'KG');
    main = await seedWarehouse(tdb.db, a, { code: 'WH-0001', name: 'Main Store' });
    yard = await seedWarehouse(tdb.db, a, { code: 'WH-0002', name: 'Yard' });
  }, DB_HOOK_TIMEOUT_MS);

  afterEach(async () => {
    expect(await balanceDrift(tdb.db, a.companyId)).toEqual([]);
  });

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  const newItem = (uomId = kg) => {
    itemNo += 1;
    const code = `ITEM-${String(itemNo).padStart(4, '0')}`;
    return seedItem(tdb.db, a, { code, name: `Item ${code}`, uomId });
  };

  const grnOf = (lines: { itemId: string; qty: string }[], warehouseId = main) =>
    seedGoodsReceipt(tdb.db, a, { supplierId: supplier, warehouseId, lines });

  function body(
    grn: SeededGoodsReceipt,
    qty: string,
    overrides: Partial<PurchaseReturnInput> = {},
  ) {
    return {
      goodsReceiptId: grn.id,
      documentDate: '2026-12-08',
      lines: [{ goodsReceiptLineId: grn.lineIds[0] ?? '', qty }],
      ...overrides,
    } satisfies PurchaseReturnInput;
  }

  async function create(input: PurchaseReturnInput, as = admin): Promise<PurchaseReturn> {
    const response = await as.browser.post(BASE, input);
    expect(response.statusCode, response.body).toBe(201);
    return purchaseReturnSchema.parse(response.json());
  }

  const postReturn = (id: string, as = admin) => as.browser.post(`${BASE}/${id}/post`);
  const cancelReturn = (id: string, as = admin) => as.browser.post(`${BASE}/${id}/cancel`);
  const patch = (id: string, input: PurchaseReturnInput, as = admin) =>
    as.browser.request({ method: 'PATCH', url: `${BASE}/${id}`, payload: input });
  const remove = (id: string, as = admin) =>
    as.browser.request({ method: 'DELETE', url: `${BASE}/${id}` });

  const onHand = (itemId: string, warehouseId = main) =>
    withTenant(tdb.db, a.companyId, (t) => stockOnHand(t, { itemId, warehouseId }));

  async function returnedQty(lineId: string): Promise<string | undefined> {
    const [row] = await tdb.db
      .select({ returnedQty: goodsReceiptLines.returnedQty })
      .from(goodsReceiptLines)
      .where(eq(goodsReceiptLines.id, lineId));
    return row?.returnedQty;
  }

  function audits(action: string, entityId: string) {
    return tdb.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, action), eq(auditLog.entityId, entityId)));
  }

  describe('drafts', () => {
    it('takes supplier, warehouse and items from the GRN and moves no stock', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }], yard);
      const draft = await create(body(grn, '3', { reason: ' Damaged ', notes: ' call supplier ' }));
      expect(draft).toMatchObject({
        status: 'DRAFT',
        number: null,
        supplier: { id: supplier, code: 'SUPP-0001' },
        goodsReceipt: { id: grn.id, number: grn.number },
        warehouse: { id: yard, code: 'WH-0002', name: 'Yard' },
        reason: 'Damaged',
        notes: 'call supplier',
        lines: [
          {
            id: expect.any(String) as string,
            lineNo: 1,
            item: expect.objectContaining({ id: rod, uomCode: 'KG' }) as object,
            qty: '3.000',
            goodsReceiptLineId: grn.lineIds[0],
          },
        ],
      });
      expect(await onHand(rod, yard)).toBe('10.000');
      expect(await returnedQty(grn.lineIds[0] ?? '')).toBe('0.000');
      expect(await audits('purchase.return.create', draft.id)).toHaveLength(1);
      expect((await admin.browser.get(`${BASE}/${draft.id}`)).json()).toEqual(draft);
    });

    it('refuses a draft, cancelled or unknown GRN, a line of another GRN and extra decimals', async () => {
      const rod = await newItem();
      const draftGrn = await seedGoodsReceipt(tdb.db, a, {
        supplierId: supplier,
        warehouseId: main,
        lines: [{ itemId: rod, qty: '5' }],
        status: 'DRAFT',
      });
      const cancelled = await grnOf([{ itemId: rod, qty: '5' }]);
      await cancelGoodsReceipt(tdb.db, a, cancelled.id);
      for (const [grn, code] of [
        [draftGrn, 'not_posted'],
        [cancelled, 'reference_cancelled'],
        [{ ...cancelled, id: randomUUID() }, 'reference_not_found'],
      ] as const) {
        const response = await admin.browser.post(BASE, body(grn, '1'));
        expect(fieldsOf(response)).toEqual([
          expect.objectContaining({ path: 'goodsReceiptId', code }),
        ]);
      }

      const grn = await grnOf([{ itemId: rod, qty: '5' }]);
      const other = await grnOf([{ itemId: rod, qty: '5' }]);
      const wrongLine = await admin.browser.post(BASE, {
        ...body(grn, '1'),
        lines: [{ goodsReceiptLineId: other.lineIds[0] ?? '', qty: '1' }],
      });
      expect(fieldsOf(wrongLine)).toEqual([
        expect.objectContaining({
          path: 'lines.0.goodsReceiptLineId',
          code: 'reference_not_found',
        }),
      ]);

      const box = await newItem(await seedUnit(tdb.db, a, 'NOS', 0));
      const boxes = await grnOf([{ itemId: box, qty: '5' }]);
      const decimals = await admin.browser.post(BASE, body(boxes, '1.5'));
      expect(fieldsOf(decimals)).toEqual([
        { path: 'lines.0.qty', code: 'too_many_decimals', message: 'NOS allows no decimals.' },
      ]);
    });

    it('edits (audited) and deletes a draft; a no-op edit writes nothing', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      const draft = await create(body(grn, '2'));
      const edited = await patch(draft.id, body(grn, '4', { reason: 'Wrong size' }));
      expect(edited.statusCode, edited.body).toBe(200);
      expect(purchaseReturnSchema.parse(edited.json())).toMatchObject({
        reason: 'Wrong size',
        lines: [expect.objectContaining({ qty: '4.000' })],
      });
      expect((await patch(draft.id, body(grn, '4', { reason: 'Wrong size' }))).statusCode).toBe(
        200,
      );
      const updates = await audits('purchase.return.update', draft.id);
      expect(updates).toHaveLength(1);
      expect(updates[0]?.changes).toMatchObject({
        reason: { from: null, to: 'Wrong size' },
        lines: { from: [expect.objectContaining({ qty: '2.000' })] },
      });
      expect((await remove(draft.id)).statusCode).toBe(204);
      expect((await admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(404);
      expect(await audits('purchase.return.delete', draft.id)).toHaveLength(1);
    });
  });

  describe('post and cancel', () => {
    it('posts: PRT number, stock OUT of the GRN warehouse, GRN returned qty up', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      const draft = await create(body(grn, '3'));
      const response = await postReturn(draft.id);
      expect(response.statusCode, response.body).toBe(200);
      const posted = purchaseReturnSchema.parse(response.json());
      expect(posted).toMatchObject({ status: 'POSTED', number: 'PRT-1226-0000' });
      expect(posted.postedAt).not.toBeNull();
      expect(await onHand(rod)).toBe('7.000');
      expect(await returnedQty(grn.lineIds[0] ?? '')).toBe('3.000');
      const ledger = await tdb.db
        .select({
          qtyIn: stockLedger.qtyIn,
          qtyOut: stockLedger.qtyOut,
          documentType: stockLedger.documentType,
          documentLineId: stockLedger.documentLineId,
          postingDate: stockLedger.postingDate,
        })
        .from(stockLedger)
        .where(eq(stockLedger.documentId, draft.id));
      expect(ledger).toEqual([
        {
          qtyIn: '0.000',
          qtyOut: '3.000',
          documentType: 'purchaseReturn',
          documentLineId: posted.lines[0]?.id,
          postingDate: '2026-12-08',
        },
      ]);
      expect((await audits('purchase.return.post', draft.id))[0]?.changes).toEqual({
        status: { from: 'DRAFT', to: 'POSTED' },
        number: { to: 'PRT-1226-0000' },
      });
      // Next one, back-dated into November: its own series.
      const november = await create(body(grn, '1', { documentDate: '2026-11-30' }));
      const second = purchaseReturnSchema.parse((await postReturn(november.id)).json());
      expect(second.number).toBe('PRT-1126-0000');

      for (const refused of [
        await patch(draft.id, body(grn, '1')),
        await remove(draft.id),
        await postReturn(draft.id),
      ]) {
        expect(refused.statusCode).toBe(409);
        expect(errorOf(refused).code).toBe('not_allowed');
      }
    });

    it('cancels: stock back IN, returned qty down, number kept; only a posted return', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      const draft = await create(body(grn, '4'));
      expect((await cancelReturn(draft.id)).statusCode).toBe(409);
      expect((await postReturn(draft.id)).statusCode).toBe(200);
      expect(await onHand(rod)).toBe('6.000');

      const response = await cancelReturn(draft.id);
      expect(response.statusCode, response.body).toBe(200);
      expect(purchaseReturnSchema.parse(response.json())).toMatchObject({
        status: 'CANCELLED',
        number: expect.stringMatching(/^PRT-1226-\d{4}$/) as string,
      });
      expect(await onHand(rod)).toBe('10.000');
      expect(await returnedQty(grn.lineIds[0] ?? '')).toBe('0.000');
      expect(await audits('purchase.return.cancel', draft.id)).toHaveLength(1);
      const again = await cancelReturn(draft.id);
      expect(again.statusCode).toBe(409);
      expect(errorOf(again).message).toBe('This return is already cancelled.');
      // The quantity is returnable again.
      expect((await postReturn((await create(body(grn, '10'))).id)).statusCode).toBe(200);
      expect(await onHand(rod)).toBe('0.000');
    });

    it('blocks a return that would make stock negative (nothing changes)', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      // 8 of the 10 already left the warehouse.
      await withTenant(tdb.db, a.companyId, (t) =>
        postStock(t, {
          documentType: 'stockAdjustment',
          documentId: randomUUID(),
          postingDate: '2026-12-03',
          userId: a.userId,
          lines: [{ itemId: rod, warehouseId: main, qty: '8', direction: 'OUT' }],
        }),
      );
      const draft = await create(body(grn, '5'));
      const response = await postReturn(draft.id);
      expect(response.statusCode).toBe(422);
      expect(errorOf(response)).toMatchObject({
        code: 'insufficient_stock',
        message: `Only 2 KG of Item ${await itemCodeOf(rod)} in Main Store.`,
      });
      const still = purchaseReturnSchema.parse(
        (await admin.browser.get(`${BASE}/${draft.id}`)).json(),
      );
      expect(still).toMatchObject({ status: 'DRAFT', number: null });
      expect(await returnedQty(grn.lineIds[0] ?? '')).toBe('0.000');
      expect(await onHand(rod)).toBe('2.000');
    });
  });

  describe('returnable limit', () => {
    it('received − returned, summed over lines, checked on save and again at post', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      expect((await postReturn((await create(body(grn, '3'))).id)).statusCode).toBe(200);

      const over = await admin.browser.post(BASE, body(grn, '7.5'));
      expect(over.statusCode).toBe(400);
      expect(fieldsOf(over)).toEqual([
        {
          path: 'lines.0.qty',
          code: 'exceeds_returnable',
          message: `Only 7 KG of ${await itemCodeOf(rod)} on ${grn.number ?? ''} can still be returned.`,
        },
      ]);
      const twoLines = await admin.browser.post(BASE, {
        ...body(grn, '4'),
        lines: [
          { goodsReceiptLineId: grn.lineIds[0] ?? '', qty: '4' },
          { goodsReceiptLineId: grn.lineIds[0] ?? '', qty: '4' },
        ],
      });
      expect(fieldsOf(twoLines).map((f) => f.path)).toEqual(['lines.0.qty', 'lines.1.qty']);

      const one = await create(body(grn, '5'));
      const two = await create(body(grn, '5'));
      expect((await postReturn(one.id)).statusCode).toBe(200);
      const refused = await postReturn(two.id);
      expect(refused.statusCode).toBe(400);
      expect(fieldsOf(refused)[0]).toMatchObject({
        path: 'lines.0.qty',
        code: 'exceeds_returnable',
      });
      expect(await returnedQty(grn.lineIds[0] ?? '')).toBe('8.000');
    });

    it('two posts at the same time cannot over-return', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '7' }]);
      const one = await create(body(grn, '5'));
      const two = await create(body(grn, '5'));
      const results = await Promise.all([postReturn(one.id), postReturn(two.id)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
      expect(await returnedQty(grn.lineIds[0] ?? '')).toBe('5.000');
      expect(await onHand(rod)).toBe('2.000');
    });
  });

  describe('list, export, isolation, permissions', () => {
    it('filters, searches (number, supplier, GRN number) and exports (audited)', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      const october = await create(body(grn, '1', { documentDate: '2026-10-20', reason: 'Late' }));
      const list = async (query: string) => {
        const response = await admin.browser.get(`${BASE}?${query}`);
        expect(response.statusCode, response.body).toBe(200);
        return purchaseReturnListResponseSchema.parse(response.json());
      };
      const byDate = await list('dateFrom=2026-10-01&dateTo=2026-10-31');
      expect(byDate.items.map((r) => r.id)).toEqual([october.id]);
      expect((await list(`q=${grn.number ?? ''}`)).items.map((r) => r.id)).toEqual([october.id]);
      expect((await list(`supplierId=${supplier}&status=DRAFT&q=Supplier`)).total).toBeGreaterThan(
        0,
      );
      const posted = await list('status=POSTED&sort=number&dir=desc');
      expect(posted.items.every((r) => r.status === 'POSTED')).toBe(true);
      expect((await list(`q=${posted.items[0]?.number ?? ''}`)).items).toHaveLength(1);

      const exported = await admin.browser.get(
        `${BASE}/export?dateFrom=2026-10-01&dateTo=2026-10-31`,
      );
      expect(exported.statusCode).toBe(200);
      expect(exported.headers['content-type']).toMatch(/spreadsheetml\.sheet/);
      expect(exported.headers['content-disposition']).toMatch(/purchase-returns-.*\.xlsx/);
      expect(await readXlsxRows(exported.rawPayload)).toEqual([
        [
          'Number',
          'Date',
          'Status',
          'Supplier code',
          'Supplier',
          'Goods receipt',
          'Warehouse',
          'Reason',
        ],
        [
          '',
          '2026-10-20',
          'Draft',
          'SUPP-0001',
          'Supplier SUPP-0001',
          grn.number ?? '',
          'Main Store',
          'Late',
        ],
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'purchase.return.export'), eq(auditLog.companyId, a.companyId)),
        );
      expect(audit?.changes).toMatchObject({ rows: 1 });
    });

    it('another company cannot see or act on the return, nor return from its GRN', async () => {
      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      const draft = await create(body(grn, '1'));
      const posted = await create(body(grn, '1'));
      expect((await postReturn(posted.id)).statusCode).toBe(200);
      const other = await signUpAdmin(app, 'Other Returns Co');
      for (const response of [
        await other.browser.get(`${BASE}/${draft.id}`),
        await patch(draft.id, body(grn, '1'), other),
        await remove(draft.id, other),
        await postReturn(draft.id, other),
        await cancelReturn(posted.id, other),
      ]) {
        expect(response.statusCode).toBe(404);
      }
      expect(
        purchaseReturnListResponseSchema.parse((await other.browser.get(BASE)).json()).total,
      ).toBe(0);
      const refused = await other.browser.post(BASE, body(grn, '1'));
      expect(fieldsOf(refused)).toEqual([
        expect.objectContaining({ path: 'goodsReceiptId', code: 'reference_not_found' }),
      ]);
      expect((await admin.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
    });

    it('checks the permission of every action', async () => {
      await addRole(admin, 'Return viewer', ['purchase.return.view']);
      await addRole(admin, 'Return clerk', [
        'purchase.return.view',
        'purchase.return.create',
        'purchase.return.edit',
      ]);
      await addRole(admin, 'Return poster', [
        'purchase.return.view',
        'purchase.return.post',
        'purchase.return.cancel',
        'purchase.return.export',
      ]);
      const viewer = await signInWithRole(app, admin, 'Return viewer');
      const clerk = await signInWithRole(app, admin, 'Return clerk');
      const poster = await signInWithRole(app, admin, 'Return poster');
      const staff = await signInWithRole(app, admin, 'Staff');

      const rod = await newItem();
      const grn = await grnOf([{ itemId: rod, qty: '10' }]);
      const draft = await create(body(grn, '1'));
      expect((await staff.browser.get(BASE)).statusCode).toBe(403);
      expect((await viewer.browser.get(`${BASE}/${draft.id}`)).statusCode).toBe(200);
      for (const response of [
        await viewer.browser.post(BASE, body(grn, '1')),
        await patch(draft.id, body(grn, '1'), viewer),
        await remove(draft.id, viewer),
        await postReturn(draft.id, viewer),
        await cancelReturn(draft.id, viewer),
        await viewer.browser.get(`${BASE}/export`),
        await postReturn(draft.id, clerk),
        await poster.browser.post(BASE, body(grn, '1')),
        await remove(draft.id, poster),
      ]) {
        expect(response.statusCode).toBe(403);
      }
      const mine = await create(body(grn, '1'), clerk);
      expect((await patch(mine.id, body(grn, '2'), clerk)).statusCode).toBe(200);
      expect((await remove(mine.id, clerk)).statusCode).toBe(204);
      expect((await postReturn(draft.id, poster)).statusCode).toBe(200);
      expect((await cancelReturn(draft.id, clerk)).statusCode).toBe(403);
      expect((await cancelReturn(draft.id, poster)).statusCode).toBe(200);
      expect((await poster.browser.get(`${BASE}/export`)).statusCode).toBe(200);
    });
  });

  async function itemCodeOf(id: string): Promise<string> {
    const response = await admin.browser.get(`/api/masters/items/${id}`);
    return response.json<{ code: string }>().code;
  }
});
