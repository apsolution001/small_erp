/**
 * Test seeds shared by the purchase bill and purchase return tests (no test framework imports).
 * GRNs and POs are written straight into the database (their own APIs are built separately); a
 * posted GRN gets its number from the numbering engine and its stock from the stock engine, exactly
 * as the GRN API does, so ledger = balance holds.
 *
 *   const grn = await seedGoodsReceipt(db, actor, { supplierId, warehouseId, lines: [{ itemId, qty: '10' }] });
 */
import { supplierSchema } from '@erp/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import type { Db } from '../../../db/client.js';
import {
  companies,
  goodsReceiptLines,
  goodsReceipts,
  purchaseOrders,
  uoms,
} from '../../../db/schema/index.js';
import { nextDocumentNumber } from '../../../core/numbering/numbering.service.js';
import { postStock, reverseStock } from '../../../core/stock/stock.service.js';
import type { SeedActor } from '../../../core/stock/test-support.js';
import { withTenant } from '../../../core/tenant/with-tenant.js';
import type { SignedInUser } from '../../settings/users/test-support.js';

export interface SeededGoodsReceipt {
  id: string;
  number: string | null;
  /** In the order of `lines`. */
  lineIds: string[];
}

function expectStatus(response: LightMyRequestResponse, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

export function actorOf(user: SignedInUser): SeedActor {
  return { companyId: user.session.company.id, userId: user.session.user.id };
}

/** Sets the company's GST state (Company settings) straight in the database. */
export async function setCompanyState(db: Db, companyId: string, stateCode: string | null) {
  await db.update(companies).set({ stateCode }).where(eq(companies.id, companyId));
}

/** A supplier through the real Supplier API. */
export async function addSupplier(
  admin: SignedInUser,
  code: string,
  stateCode: string,
  paymentTermId: string | null = null,
): Promise<string> {
  const created = await admin.browser.post('/api/masters/suppliers', {
    code,
    name: `Supplier ${code}`,
    address: { city: 'Pune', stateCode },
    paymentTermId,
  });
  expectStatus(created, 201);
  return supplierSchema.parse(created.json()).id;
}

export async function addPaymentTerm(admin: SignedInUser, name: string, days: number) {
  const created = await admin.browser.post('/api/masters/payment-terms', { name, days });
  expectStatus(created, 201);
  return created.json<{ id: string }>().id;
}

/** A unit with `decimals` places (the stock seed's units allow 3). */
export async function seedUnit(db: Db, actor: SeedActor, code: string, decimals: number) {
  return withTenant(db, actor.companyId, async (t) => {
    const [row] = await t.tx
      .insert(uoms)
      .values({
        companyId: t.companyId,
        code,
        name: code,
        decimals,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: uoms.id });
    if (!row) throw new Error('Unit not created');
    return row.id;
  });
}

/** A purchase order header (no lines needed by bills). Non-draft ones get a number. */
export async function seedPurchaseOrder(
  db: Db,
  actor: SeedActor,
  input: { supplierId: string; status?: string; documentDate?: string },
): Promise<{ id: string; number: string | null }> {
  const status = input.status ?? 'SENT';
  const documentDate = input.documentDate ?? '2026-12-01';
  return withTenant(db, actor.companyId, async (t) => {
    const number =
      status === 'DRAFT' ? null : await nextDocumentNumber(t, 'purchaseOrder', documentDate);
    const [row] = await t.tx
      .insert(purchaseOrders)
      .values({
        companyId: t.companyId,
        supplierId: input.supplierId,
        number,
        status,
        documentDate,
        taxMode: 'INTER',
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: purchaseOrders.id, number: purchaseOrders.number });
    if (!row) throw new Error('PO not created');
    return row;
  });
}

/**
 * A goods receipt. `POSTED` (default) takes a GRN number and posts its stock IN through the stock
 * engine; `DRAFT` has neither.
 */
export async function seedGoodsReceipt(
  db: Db,
  actor: SeedActor,
  input: {
    supplierId: string;
    warehouseId: string;
    lines: { itemId: string; qty: string }[];
    status?: 'DRAFT' | 'POSTED';
    documentDate?: string;
  },
): Promise<SeededGoodsReceipt> {
  const status = input.status ?? 'POSTED';
  const documentDate = input.documentDate ?? '2026-12-02';
  return withTenant(db, actor.companyId, async (t) => {
    const number =
      status === 'POSTED' ? await nextDocumentNumber(t, 'goodsReceipt', documentDate) : null;
    const [header] = await t.tx
      .insert(goodsReceipts)
      .values({
        companyId: t.companyId,
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        number,
        status,
        documentDate,
        createdBy: actor.userId,
        updatedBy: actor.userId,
        ...(status === 'POSTED' ? { postedAt: new Date(), postedBy: actor.userId } : {}),
      })
      .returning({ id: goodsReceipts.id });
    if (!header) throw new Error('GRN not created');
    const lines = await t.tx
      .insert(goodsReceiptLines)
      .values(
        input.lines.map((line, index) => ({
          companyId: t.companyId,
          documentId: header.id,
          lineNo: index + 1,
          itemId: line.itemId,
          qty: line.qty,
          enteredQty: line.qty,
          enteredUomId: sql`(select uom_id from items where id = ${line.itemId})`,
          uomFactor: '1',
        })),
      )
      .returning({ id: goodsReceiptLines.id, lineNo: goodsReceiptLines.lineNo });
    lines.sort((a, b) => a.lineNo - b.lineNo);
    if (status === 'POSTED') {
      await postStock(t, {
        documentType: 'goodsReceipt',
        documentId: header.id,
        postingDate: documentDate,
        userId: actor.userId,
        lines: input.lines.map((line, index) => ({
          itemId: line.itemId,
          warehouseId: input.warehouseId,
          qty: line.qty,
          direction: 'IN' as const,
          lineId: lines[index]?.id ?? null,
        })),
      });
    }
    return { id: header.id, number, lineIds: lines.map((line) => line.id) };
  });
}

/** Cancels a posted GRN the way the GRN API does (stock reversed, status CANCELLED). */
export async function cancelGoodsReceipt(db: Db, actor: SeedActor, id: string): Promise<void> {
  await withTenant(db, actor.companyId, async (t) => {
    await reverseStock(t, { documentType: 'goodsReceipt', documentId: id, userId: actor.userId });
    await t.tx
      .update(goodsReceipts)
      .set({ status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: actor.userId })
      .where(and(eq(goodsReceipts.companyId, t.companyId), eq(goodsReceipts.id, id)));
  });
}
