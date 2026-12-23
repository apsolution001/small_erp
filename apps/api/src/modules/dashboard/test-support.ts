/**
 * Test helpers for the dashboard tests (no test framework imports): a company with customers and
 * suppliers made through the real master APIs, and document headers (plus the lines a widget reads)
 * seeded straight into the database in the exact state each widget counts. The documents' own APIs
 * are tested in their modules; here only the figures a widget reads matter.
 *
 *   const co = await setUpDashboardCompany(app, tdb.db, 'Dash A');
 *   await seedSalesOrder(tdb.db, co, { status: 'CONFIRMED', documentDate: today });
 */
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client.js';
import {
  deliveryChallans,
  followUps,
  goodsReceipts,
  items,
  leads,
  leadStages,
  productionEntries,
  productionEntryLines,
  purchaseOrderLines,
  purchaseOrders,
  quotations,
  salesOrders,
  stockTransfers,
} from '../../db/schema/index.js';
import { seedItem, seedUom, seedWarehouse } from '../../core/stock/test-support.js';
import { withTenant } from '../../core/tenant/with-tenant.js';
import { setUpReceivablesCompany } from '../accounts/receivables-test-support.js';
import { addAccountsSupplier } from '../accounts/test-support.js';
import type { SignedInUser } from '../settings/users/test-support.js';

export interface DashboardCompany {
  admin: SignedInUser;
  companyId: string;
  userId: string;
  /** No opening balance. */
  customerA: string;
  /** Opening balance 5000.00 dated 2026-04-01 (overdue). */
  customerB: string;
  /** No opening balance. */
  supplierA: string;
  /** Opening balance 5000.00 dated 2026-04-01 (overdue). */
  supplierB: string;
  uomId: string;
  itemId: string;
  mainWarehouse: string;
  otherWarehouse: string;
}

let seq = 0;
const next = (prefix: string) => {
  seq += 1;
  return `${prefix}-${String(seq).padStart(5, '0')}`;
};

export async function setUpDashboardCompany(
  app: FastifyInstance,
  db: Db,
  name: string,
): Promise<DashboardCompany> {
  const base = await setUpReceivablesCompany(app, db, name);
  const actor = { companyId: base.companyId, userId: base.userId };
  const uomId = await seedUom(db, actor, 'NOS');
  return {
    ...base,
    supplierA: await addAccountsSupplier(base.admin, 'SUP-A'),
    supplierB: await addAccountsSupplier(base.admin, 'SUP-B', {
      openingBalance: '5000',
      openingBalanceDate: '2026-04-01',
    }),
    uomId,
    itemId: await seedItem(db, actor, { code: 'ITM-1', name: 'Steel Rod', uomId }),
    mainWarehouse: await seedWarehouse(db, actor, { code: 'MAIN', name: 'Main' }),
    otherWarehouse: await seedWarehouse(db, actor, { code: 'SIDE', name: 'Side' }),
  };
}

type Status = 'DRAFT' | 'POSTED' | 'CANCELLED';

/** Audit columns of a header created (and, unless DRAFT, posted) by `userId`. */
function header(co: Pick<DashboardCompany, 'userId'>, status: string, prefix: string) {
  return {
    number: status === 'DRAFT' ? null : next(prefix),
    status,
    createdBy: co.userId,
    updatedBy: co.userId,
    ...(status === 'DRAFT' ? {} : { postedAt: new Date(), postedBy: co.userId }),
  };
}

function must<T>(row: T | undefined): T {
  if (row === undefined) throw new Error('Row not created');
  return row;
}

/** An item with a reorder level (low stock: an active item with level > 0 and no stock). */
export async function seedReorderItem(
  db: Db,
  co: DashboardCompany,
  input: { code: string; reorderLevel: string; isActive?: boolean },
): Promise<string> {
  const id = await seedItem(db, co, {
    code: input.code,
    name: `Item ${input.code}`,
    uomId: co.uomId,
    ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
  });
  await withTenant(db, co.companyId, (t) =>
    t.tx.update(items).set({ reorderLevel: input.reorderLevel }).where(eq(items.id, id)),
  );
  return id;
}

export async function seedSalesOrder(
  db: Db,
  co: DashboardCompany,
  input: {
    status: 'DRAFT' | 'CONFIRMED' | 'PARTLY_DELIVERED' | 'DELIVERED' | 'CANCELLED';
    documentDate: string;
    grandTotal?: string;
  },
): Promise<{ id: string; number: string | null }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(salesOrders)
      .values({
        companyId: t.companyId,
        customerId: co.customerA,
        documentDate: input.documentDate,
        taxMode: 'INTRA',
        taxableTotal: '1000.00',
        cgstTotal: '90.00',
        sgstTotal: '90.00',
        grandTotal: input.grandTotal ?? '1180.00',
        ...header(co, input.status, 'SO'),
      })
      .returning({ id: salesOrders.id, number: salesOrders.number });
    return must(row);
  });
}

/** A PO with one line of 10 of which `receivedQty` is received. */
export async function seedPurchaseOrder(
  db: Db,
  co: DashboardCompany,
  input: {
    status: 'DRAFT' | 'SENT' | 'PARTLY_RECEIVED' | 'RECEIVED' | 'CANCELLED';
    documentDate: string;
    receivedQty?: string;
    grandTotal?: string;
  },
): Promise<{ id: string; number: string | null }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(purchaseOrders)
      .values({
        companyId: t.companyId,
        supplierId: co.supplierA,
        documentDate: input.documentDate,
        taxMode: 'INTRA',
        taxableTotal: '1000.00',
        cgstTotal: '90.00',
        sgstTotal: '90.00',
        grandTotal: input.grandTotal ?? '1180.00',
        ...header(co, input.status, 'PO'),
      })
      .returning({ id: purchaseOrders.id, number: purchaseOrders.number });
    const po = must(row);
    await t.tx.insert(purchaseOrderLines).values({
      companyId: t.companyId,
      documentId: po.id,
      lineNo: 1,
      itemId: co.itemId,
      qty: '10',
      enteredQty: '10',
      enteredUomId: co.uomId,
      uomFactor: '1',
      receivedQty: input.receivedQty ?? '0',
      rate: '100',
      gstRate: '18',
      taxableAmount: '1000.00',
      cgstAmount: '90.00',
      sgstAmount: '90.00',
      lineTotal: '1180.00',
    });
    return po;
  });
}

export async function seedChallan(
  db: Db,
  co: DashboardCompany,
  input: { status: Status; documentDate: string },
): Promise<{ id: string; number: string | null }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(deliveryChallans)
      .values({
        companyId: t.companyId,
        customerId: co.customerA,
        warehouseId: co.mainWarehouse,
        documentDate: input.documentDate,
        ...header(co, input.status, 'DC'),
      })
      .returning({ id: deliveryChallans.id, number: deliveryChallans.number });
    return must(row);
  });
}

export async function seedGrn(
  db: Db,
  co: DashboardCompany,
  input: { status: Status; documentDate: string },
): Promise<{ id: string; number: string | null }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(goodsReceipts)
      .values({
        companyId: t.companyId,
        supplierId: co.supplierA,
        warehouseId: co.mainWarehouse,
        documentDate: input.documentDate,
        ...header(co, input.status, 'GRN'),
      })
      .returning({ id: goodsReceipts.id, number: goodsReceipts.number });
    return must(row);
  });
}

export async function seedTransfer(
  db: Db,
  co: DashboardCompany,
  input: { status: Status; documentDate: string },
): Promise<{ id: string; number: string | null }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(stockTransfers)
      .values({
        companyId: t.companyId,
        fromWarehouseId: co.mainWarehouse,
        toWarehouseId: co.otherWarehouse,
        documentDate: input.documentDate,
        ...header(co, input.status, 'STR'),
      })
      .returning({ id: stockTransfers.id, number: stockTransfers.number });
    return must(row);
  });
}

/** A production entry with the given lines (kind FG / RM / SCRAP, quantity). */
export async function seedProduction(
  db: Db,
  co: DashboardCompany,
  input: {
    status: Status;
    documentDate: string;
    lines: { kind: 'FG' | 'RM' | 'SCRAP'; qty: string }[];
  },
): Promise<{ id: string }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(productionEntries)
      .values({
        companyId: t.companyId,
        rmWarehouseId: co.mainWarehouse,
        fgWarehouseId: co.otherWarehouse,
        documentDate: input.documentDate,
        ...header(co, input.status, 'PRD'),
      })
      .returning({ id: productionEntries.id });
    const entry = must(row);
    const lineNos: Record<string, number> = {};
    for (const line of input.lines) {
      lineNos[line.kind] = (lineNos[line.kind] ?? 0) + 1;
      await t.tx.insert(productionEntryLines).values({
        companyId: t.companyId,
        documentId: entry.id,
        kind: line.kind,
        lineNo: lineNos[line.kind] ?? 1,
        itemId: co.itemId,
        qty: line.qty,
      });
    }
    return entry;
  });
}

/** A quotation created by `createdBy` (default: the company admin). */
export async function seedQuotation(
  db: Db,
  co: DashboardCompany,
  input: {
    status: 'DRAFT' | 'SENT' | 'CANCELLED';
    documentDate: string;
    createdBy?: string;
    grandTotal?: string;
  },
): Promise<{ id: string; number: string | null }> {
  const author = { userId: input.createdBy ?? co.userId };
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(quotations)
      .values({
        companyId: t.companyId,
        customerId: co.customerA,
        documentDate: input.documentDate,
        taxMode: 'INTRA',
        grandTotal: input.grandTotal ?? '1180.00',
        ...header(author, input.status, 'QTN'),
      })
      .returning({ id: quotations.id, number: quotations.number });
    return must(row);
  });
}

export async function seedFollowUp(
  db: Db,
  co: DashboardCompany,
  input: { dueAt: Date; status?: 'PLANNED' | 'DONE' | 'CANCELLED' },
): Promise<{ id: string }> {
  return withTenant(db, co.companyId, async (t) => {
    const [row] = await t.tx
      .insert(followUps)
      .values({
        companyId: t.companyId,
        type: 'CALL',
        customerId: co.customerA,
        dueAt: input.dueAt,
        assignedTo: co.userId,
        status: input.status ?? 'PLANNED',
        ...(input.status === 'DONE' ? { completedAt: new Date(), outcome: 'Done' } : {}),
        createdBy: co.userId,
        updatedBy: co.userId,
      })
      .returning({ id: followUps.id });
    return must(row);
  });
}

/** A lead (deal) of customer A in one of the company's default stages (by name). */
export async function seedLeadDeal(
  db: Db,
  co: DashboardCompany,
  input: { stage: string; expectedValue: string },
): Promise<{ id: string }> {
  return withTenant(db, co.companyId, async (t) => {
    const [stage] = await t.tx
      .select({ id: leadStages.id, kind: leadStages.kind })
      .from(leadStages)
      .where(and(eq(leadStages.companyId, t.companyId), eq(leadStages.name, input.stage)));
    const { id: stageId, kind } = must(stage);
    const [row] = await t.tx
      .insert(leads)
      .values({
        companyId: t.companyId,
        title: next('Deal'),
        personName: next('Buyer'),
        source: 'OTHER',
        stageId,
        customerId: co.customerA,
        expectedValue: input.expectedValue,
        assignedTo: co.userId,
        ...(kind === 'OPEN' ? {} : { closedAt: new Date() }),
        createdBy: co.userId,
        updatedBy: co.userId,
      })
      .returning({ id: leads.id });
    return must(row);
  });
}

// ---------- calendar (India dates, `YYYY-MM-DD`) ----------

const pad = (value: number) => String(value).padStart(2, '0');
const iso = (date: Date) =>
  `${String(date.getUTCFullYear())}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

/** `today` moved by `days` (negative = earlier). */
export function shiftDays(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
}

/** The edges of the month of `today` and of its neighbours. */
export function monthEdges(today: string) {
  const [year = 0, month = 1] = today.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const last = new Date(Date.UTC(year, month, 0));
  const prevLast = new Date(Date.UTC(year, month - 1, 0));
  const nextFirst = new Date(Date.UTC(year, month, 1));
  return {
    key: `${String(year)}-${pad(month)}`,
    prevKey: iso(prevLast).slice(0, 7),
    first: iso(first),
    last: iso(last),
    prevLast: iso(prevLast),
    nextFirst: iso(nextFirst),
  };
}

/** A moment on `date` at `hh:mm` India time. */
export function indiaTime(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+05:30`);
}
