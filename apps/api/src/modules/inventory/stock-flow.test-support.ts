/**
 * Test helpers of the stock flow test (no test framework imports): one company with a raw
 * material, a finished good and a scrap item, plus readers that name stock as "item @ warehouse".
 *
 *   const co = await stockFlowCompany(app, tdb.db);
 *   await co.onHand();                  // { 'rm @ Main': '100.000' }
 *   await co.movementsOf(documentId);   // ['+100.000 rm @ Main']
 */
import { customerSchema, stockLedgerResponseSchema, stockOnHandResponseSchema } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client.js';
import { stockLedger } from '../../db/schema/index.js';
import { productionKit } from '../production/daily-production/test-support.js';
import { addSupplier, setCompanyState } from '../purchase/bill/test-support.js';
import { signUpAdmin } from '../settings/users/test-support.js';
import { expectStatus } from './test-support.js';

/** Quantity per "item @ warehouse"; a place that is not named holds nothing. */
export type Stock = Record<string, string>;

export async function stockFlowCompany(app: FastifyInstance, db: Db) {
  const admin = await signUpAdmin(app, 'Stock Flow Co');
  const companyId = admin.session.company.id;
  await setCompanyState(db, companyId, '27');
  const kit = await productionKit(admin);
  const supplierId = await addSupplier(admin, 'SUP-FLOW', '27');
  const customer = await admin.browser.post('/api/masters/customers', {
    code: 'CUS-FLOW',
    name: 'Flow Customer',
    billing: { stateCode: '27' },
  });
  expectStatus(customer, 201);
  const rm = await kit.item('Flow Steel', { itemType: 'RM' });
  const fg = await kit.item('Flow Bracket', { itemType: 'FG' });
  const scrap = await kit.item('Flow Offcut', { itemType: 'SCRAP' });

  const names = new Map([
    [rm, 'rm'],
    [fg, 'fg'],
    [scrap, 'scrap'],
    [kit.main, 'Main'],
    [kit.yard, 'Yard'],
  ]);
  const placeOf = (itemId: string, warehouseId: string) =>
    `${names.get(itemId) ?? itemId} @ ${names.get(warehouseId) ?? warehouseId}`;

  /** The Stock on Hand report, exactly as the user sees it (it lists no zero rows). */
  async function onHand(): Promise<Stock> {
    const response = await admin.browser.get('/api/inventory/stock-on-hand?pageSize=100');
    expectStatus(response, 200);
    const { items } = stockOnHandResponseSchema.parse(response.json());
    return Object.fromEntries(
      items.map((row) => [placeOf(row.item.id, row.warehouse.id), row.qty]),
    );
  }

  /** The document's stock ledger rows as "+qty place" (in) or "-qty place" (out), sorted. */
  async function movementsOf(documentId: string): Promise<string[]> {
    const rows = await db.select().from(stockLedger).where(eq(stockLedger.documentId, documentId));
    return rows
      .map((row) => {
        const change = row.qtyIn === '0.000' ? `-${row.qtyOut}` : `+${row.qtyIn}`;
        return `${change} ${placeOf(row.itemId, row.warehouseId)}`;
      })
      .sort();
  }

  /**
   * The Stock Ledger report of all three items, as the user sees it: how many rows show each
   * "documentType documentNumber" (a row without a number counts under "documentType null").
   */
  async function ledgerRowsByDocument(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const itemId of [rm, fg, scrap]) {
      const response = await admin.browser.get(
        `/api/inventory/stock-ledger?itemId=${itemId}&pageSize=100`,
      );
      expectStatus(response, 200);
      for (const row of stockLedgerResponseSchema.parse(response.json()).items) {
        const key = `${row.documentType} ${String(row.documentNumber)}`;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    return counts;
  }

  return {
    browser: admin.browser,
    companyId,
    main: kit.main,
    yard: kit.yard,
    supplierId,
    customerId: customerSchema.parse(customer.json()).id,
    rm,
    fg,
    scrap,
    placeOf,
    onHand,
    movementsOf,
    ledgerRowsByDocument,
  };
}

export type StockFlowCompany = Awaited<ReturnType<typeof stockFlowCompany>>;
