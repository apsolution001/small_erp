/**
 * Dashboard widget data (`GET /api/dashboard/widgets/<id>`): each widget needs its screen's `view`
 * permission (403 without it, 200 with only it), its figures count exactly the right documents
 * (posted vs draft / cancelled, month and day edges, "mine" vs another user's), the money widgets
 * agree with the Outstanding and Low Stock reports, and another company's data is never counted.
 *
 * Both companies are seeded with the SAME data, so any leak would double a figure of company A.
 */
import {
  cardWidgetDataSchema,
  chartWidgetDataSchema,
  DASHBOARD_WIDGET_IDS,
  DASHBOARD_WIDGETS,
  leadStageListResponseSchema,
  listWidgetDataSchema,
  lowStockCountSchema,
  outstandingResponseSchema,
  WIDGET_DATA_SCHEMAS,
  widgetPermission,
  type CardWidgetData,
  type ChartWidgetData,
  type DashboardWidgetId,
  type ListWidgetData,
} from '@erp/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from '../../../core/auth/test-support.js';
import { todayInIndia } from '../../../core/dates/india-date.js';
import { buildTestApp } from '../../../core/testing.js';
import type { Db } from '../../../db/client.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../../db/testing/test-database.js';
import {
  postedReceipt,
  receiptBody,
  seedInvoice,
} from '../../accounts/receivables-test-support.js';
import { paymentBody, postedPayment, seedBill } from '../../accounts/test-support.js';
import { addRole } from '../../inventory/test-support.js';
import {
  roleIdByName,
  signInWithRole,
  type SignedInUser,
} from '../../settings/users/test-support.js';
import {
  indiaTime,
  monthEdges,
  seedChallan,
  seedFollowUp,
  seedGrn,
  seedLeadDeal,
  seedProduction,
  seedPurchaseOrder,
  seedQuotation,
  seedReorderItem,
  seedSalesOrder,
  seedTransfer,
  setUpDashboardCompany,
  shiftDays,
  type DashboardCompany,
} from '../test-support.js';

const widgetUrl = (id: DashboardWidgetId) => `/api/dashboard/widgets/${id}`;

async function widget(user: SignedInUser, id: DashboardWidgetId): Promise<unknown> {
  const response = await user.browser.get(widgetUrl(id));
  expect(response.statusCode, `${id}: ${response.body}`).toBe(200);
  return response.json();
}
const card = async (user: SignedInUser, id: DashboardWidgetId): Promise<CardWidgetData> =>
  cardWidgetDataSchema.parse(await widget(user, id));
const chart = async (user: SignedInUser, id: DashboardWidgetId): Promise<ChartWidgetData> =>
  chartWidgetDataSchema.parse(await widget(user, id));
const list = async (user: SignedInUser, id: DashboardWidgetId): Promise<ListWidgetData> =>
  listWidgetDataSchema.parse(await widget(user, id));

const detail = (data: CardWidgetData, label: string) =>
  data.details.find((figure) => figure.label === label)?.value;

const today = todayInIndia();
const month = monthEdges(today);

/**
 * The same business data for any company (ids differ). Every "never counted" row is a draft, a
 * cancelled document, another period or another status.
 */
async function seedCompany(db: Db, co: DashboardCompany): Promise<void> {
  // Sales invoices: this month = 1180 + 2360 + 590 (IGST) = 4130.00, before GST 3500.00, 3 invoices.
  await seedInvoice(db, co, { customerId: co.customerA, documentDate: month.first });
  await seedInvoice(db, co, {
    customerId: co.customerA,
    documentDate: month.last,
    taxableTotal: '2000.00',
    cgstTotal: '180.00',
    sgstTotal: '180.00',
    grandTotal: '2360.00',
  });
  await seedInvoice(db, co, {
    customerId: co.customerA,
    documentDate: month.first,
    taxableTotal: '500.00',
    igstTotal: '90.00',
    grandTotal: '590.00',
  });
  await seedInvoice(db, co, {
    customerId: co.customerA,
    documentDate: month.first,
    status: 'DRAFT',
    grandTotal: '9999.00',
  });
  await seedInvoice(db, co, {
    customerId: co.customerA,
    documentDate: month.first,
    status: 'CANCELLED',
    grandTotal: '7777.00',
  });
  // Edges: last day of last month (counted in last month), first day of next month (never).
  await seedInvoice(db, co, {
    customerId: co.customerA,
    documentDate: month.prevLast,
    dueDate: month.prevLast,
  });
  await seedInvoice(db, co, {
    customerId: co.customerA,
    documentDate: month.nextFirst,
    grandTotal: '4444.00',
  });
  await postedReceipt(co.admin, receiptBody(co.customerA, { documentDate: today, amount: '300' }));

  // Purchase bills: this month = 1180 + 2360 = 3540.00, before GST 3000.00, 2 bills.
  await seedBill(db, co, { supplierId: co.supplierA, documentDate: month.first });
  await seedBill(db, co, {
    supplierId: co.supplierA,
    documentDate: month.last,
    taxableTotal: '2000.00',
    cgstTotal: '180.00',
    sgstTotal: '180.00',
    grandTotal: '2360.00',
  });
  await seedBill(db, co, {
    supplierId: co.supplierA,
    documentDate: month.first,
    status: 'DRAFT',
    grandTotal: '9999.00',
  });
  await seedBill(db, co, {
    supplierId: co.supplierA,
    documentDate: month.first,
    status: 'CANCELLED',
    grandTotal: '7777.00',
  });
  await seedBill(db, co, {
    supplierId: co.supplierA,
    documentDate: month.prevLast,
    dueDate: month.prevLast,
  });
  await seedBill(db, co, {
    supplierId: co.supplierA,
    documentDate: month.nextFirst,
    grandTotal: '4444.00',
  });
  await postedPayment(co.admin, paymentBody(co.supplierB, { documentDate: today, amount: '200' }));

  // Low stock: 2 (active, level > 0, no stock); level 0 and inactive items never count.
  await seedReorderItem(db, co, { code: 'LOW-1', reorderLevel: '10' });
  await seedReorderItem(db, co, { code: 'LOW-2', reorderLevel: '5' });
  await seedReorderItem(db, co, { code: 'LOW-3', reorderLevel: '0' });
  await seedReorderItem(db, co, { code: 'LOW-4', reorderLevel: '10', isActive: false });

  // Sales orders: pending = CONFIRMED + PARTLY_DELIVERED.
  await seedSalesOrder(db, co, {
    status: 'CONFIRMED',
    documentDate: shiftDays(today, -3),
    grandTotal: '1500.00',
  });
  await seedSalesOrder(db, co, { status: 'PARTLY_DELIVERED', documentDate: shiftDays(today, -1) });
  await seedSalesOrder(db, co, { status: 'DELIVERED', documentDate: shiftDays(today, -5) });
  await seedSalesOrder(db, co, { status: 'DRAFT', documentDate: shiftDays(today, -5) });
  await seedSalesOrder(db, co, { status: 'CANCELLED', documentDate: shiftDays(today, -5) });

  // Purchase orders: pending = sent (posted) and partly received.
  await seedPurchaseOrder(db, co, {
    status: 'SENT',
    documentDate: shiftDays(today, -2),
    grandTotal: '2500.00',
  });
  await seedPurchaseOrder(db, co, {
    status: 'PARTLY_RECEIVED',
    documentDate: shiftDays(today, -4),
    receivedQty: '4',
  });
  await seedPurchaseOrder(db, co, {
    status: 'RECEIVED',
    documentDate: shiftDays(today, -4),
    receivedQty: '10',
  });
  await seedPurchaseOrder(db, co, { status: 'DRAFT', documentDate: today });
  await seedPurchaseOrder(db, co, { status: 'CANCELLED', documentDate: today });

  // Today's challans / GRNs: one posted today each.
  for (const seed of [seedChallan, seedGrn]) {
    await seed(db, co, { status: 'POSTED', documentDate: today });
    await seed(db, co, { status: 'POSTED', documentDate: shiftDays(today, -1) });
    await seed(db, co, { status: 'DRAFT', documentDate: today });
    await seed(db, co, { status: 'CANCELLED', documentDate: today });
  }

  // Stock transfers of the last 7 days (today-6 .. today): 2. 7 days ago and tomorrow never count.
  await seedTransfer(db, co, { status: 'POSTED', documentDate: today });
  await seedTransfer(db, co, { status: 'POSTED', documentDate: shiftDays(today, -6) });
  await seedTransfer(db, co, { status: 'POSTED', documentDate: shiftDays(today, -7) });
  await seedTransfer(db, co, { status: 'POSTED', documentDate: shiftDays(today, 1) });
  await seedTransfer(db, co, { status: 'DRAFT', documentDate: today });
  await seedTransfer(db, co, { status: 'CANCELLED', documentDate: today });

  // Production today: 2 posted entries, FG 10 + 5 + 2.5 = 17.500 (RM and scrap never count).
  await seedProduction(db, co, {
    status: 'POSTED',
    documentDate: today,
    lines: [
      { kind: 'FG', qty: '10' },
      { kind: 'FG', qty: '5' },
      { kind: 'RM', qty: '4' },
      { kind: 'SCRAP', qty: '1' },
    ],
  });
  await seedProduction(db, co, {
    status: 'POSTED',
    documentDate: today,
    lines: [{ kind: 'FG', qty: '2.5' }],
  });
  await seedProduction(db, co, {
    status: 'DRAFT',
    documentDate: today,
    lines: [{ kind: 'FG', qty: '100' }],
  });
  await seedProduction(db, co, {
    status: 'CANCELLED',
    documentDate: today,
    lines: [{ kind: 'FG', qty: '50' }],
  });
  await seedProduction(db, co, {
    status: 'POSTED',
    documentDate: shiftDays(today, -1),
    lines: [{ kind: 'FG', qty: '100' }],
  });

  // Quotations of the admin: 1 open (SENT); drafts and cancelled ones are not listed.
  await seedQuotation(db, co, { status: 'DRAFT', documentDate: today });
  await seedQuotation(db, co, {
    status: 'SENT',
    documentDate: shiftDays(today, -5),
    grandTotal: '3000.00',
  });
  await seedQuotation(db, co, { status: 'CANCELLED', documentDate: shiftDays(today, -2) });

  // Follow-ups due: overdue (yesterday) and later today; tomorrow / done / cancelled never.
  await seedFollowUp(db, co, { dueAt: indiaTime(shiftDays(today, -1), '10:00') });
  await seedFollowUp(db, co, { dueAt: indiaTime(today, '23:30') });
  await seedFollowUp(db, co, { dueAt: indiaTime(shiftDays(today, 1), '10:00') });
  await seedFollowUp(db, co, {
    dueAt: indiaTime(shiftDays(today, -1), '09:00'),
    status: 'DONE',
  });
  await seedFollowUp(db, co, {
    dueAt: indiaTime(shiftDays(today, -1), '09:00'),
    status: 'CANCELLED',
  });

  // Pipeline: New 1000 + 500.50, Proposal 2000; Won / Lost never.
  await seedLeadDeal(db, co, { stage: 'New', expectedValue: '1000' });
  await seedLeadDeal(db, co, { stage: 'New', expectedValue: '500.50' });
  await seedLeadDeal(db, co, { stage: 'Proposal', expectedValue: '2000' });
  await seedLeadDeal(db, co, { stage: 'Won', expectedValue: '9999' });
  await seedLeadDeal(db, co, { stage: 'Lost', expectedValue: '8888' });
}

/** Every screen `view` permission any widget needs. */
const ALL_WIDGET_VIEWS = [...new Set(DASHBOARD_WIDGET_IDS.map(widgetPermission))];

describe.skipIf(testDatabaseUrl() === null)('dashboard widgets (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let co: DashboardCompany;
  let other: DashboardCompany;
  let seller: SignedInUser & { id: string };

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    co = await setUpDashboardCompany(app, tdb.db, 'Dashboard A');
    other = await setUpDashboardCompany(app, tdb.db, 'Dashboard B');
    await seedCompany(tdb.db, co);
    await seedCompany(tdb.db, other);
    // Company B also has one more posted invoice this month (its figure must differ from A's).
    await seedInvoice(tdb.db, other, { customerId: other.customerA, documentDate: month.first });

    await addRole(co.admin, 'Quoter', ['sales.quotation.view']);
    seller = await signInWithRole(app, co.admin, 'Quoter', 'Seller');
    await seedQuotation(tdb.db, co, {
      status: 'SENT',
      documentDate: today,
      createdBy: seller.id,
      grandTotal: '777.00',
    });
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  }, DB_HOOK_TIMEOUT_MS);

  // ---------- access ----------

  it('every widget needs a session', async () => {
    const anonymous = new Browser(app);
    for (const id of DASHBOARD_WIDGET_IDS) {
      expect((await anonymous.get(widgetUrl(id))).statusCode, id).toBe(401);
    }
  });

  it('Admin gets every widget in its kind shape', async () => {
    for (const id of DASHBOARD_WIDGET_IDS) {
      const schema = WIDGET_DATA_SCHEMAS[DASHBOARD_WIDGETS[id].kind];
      expect(schema.safeParse(await widget(co.admin, id)).success, id).toBe(true);
    }
  });

  it('Staff (no widget screen) gets 403 on every widget', async () => {
    const staff = await signInWithRole(app, co.admin, 'Staff');
    for (const id of DASHBOARD_WIDGET_IDS) {
      expect((await staff.browser.get(widgetUrl(id))).statusCode, id).toBe(403);
    }
  });

  it('each widget: 403 without its screen view (all others granted), 200 with only it', async () => {
    await addRole(co.admin, 'Widget Probe', ALL_WIDGET_VIEWS);
    const probe = await signInWithRole(app, co.admin, 'Widget Probe');
    const roleId = await roleIdByName(co.admin, 'Widget Probe');
    const setPermissions = async (permissions: string[]) => {
      const response = await co.admin.browser.request({
        method: 'PATCH',
        url: `/api/settings/roles/${roleId}`,
        payload: { name: 'Widget Probe', permissions },
      });
      expect(response.statusCode, response.body).toBe(200);
    };
    for (const id of DASHBOARD_WIDGET_IDS) {
      const permission = widgetPermission(id);
      await setPermissions(ALL_WIDGET_VIEWS.filter((key) => key !== permission));
      expect((await probe.browser.get(widgetUrl(id))).statusCode, `${id} without`).toBe(403);
      await setPermissions([permission]);
      expect((await probe.browser.get(widgetUrl(id))).statusCode, `${id} with`).toBe(200);
    }
  });

  // ---------- money ----------

  it('sales this month: posted invoices of this month only, incl. GST (CGST/SGST and IGST)', async () => {
    const data = await card(co.admin, 'sales-this-month');
    expect(data).toEqual({
      value: '4130.00',
      unit: 'money',
      details: [
        { label: 'Invoices', value: '3', unit: 'count' },
        { label: 'Before GST', value: '3500.00', unit: 'money' },
      ],
    });
  });

  it('sales last 6 months: 6 months oldest first, this month and last month split at the edge', async () => {
    const data = await chart(co.admin, 'sales-last-6-months');
    expect(data.unit).toBe('money');
    expect(data.points).toHaveLength(6);
    expect(data.points.at(-1)).toMatchObject({ key: month.key, value: '4130.00' });
    expect(data.points.at(-2)).toMatchObject({ key: month.prevKey, value: '1180.00' });
    expect(data.points.slice(0, 4).every((point) => point.value === '0.00')).toBe(true);
    const keys = data.points.map((point) => point.key);
    expect([...keys].sort()).toEqual(keys);
  });

  it('purchase this month: posted bills of this month only, incl. GST', async () => {
    expect(await card(co.admin, 'purchase-this-month')).toEqual({
      value: '3540.00',
      unit: 'money',
      details: [
        { label: 'Bills', value: '2', unit: 'count' },
        { label: 'Before GST', value: '3000.00', unit: 'money' },
      ],
    });
  });

  it.each([
    ['receivables-outstanding', 'CUSTOMER', 'Advances received'],
    ['payables-outstanding', 'SUPPLIER', 'Advances paid'],
  ] as const)(
    '%s equals the Outstanding report totals as of today',
    async (id, partyType, advancesLabel) => {
      const report = outstandingResponseSchema.parse(
        (await co.admin.browser.get(`/api/accounts/outstanding?partyType=${partyType}`)).json(),
      );
      expect(report.asOf).toBe(today);
      const { buckets } = report.totals;
      const overdue = (
        Number(buckets.D1_30) +
        Number(buckets.D31_60) +
        Number(buckets.D61_90) +
        Number(buckets.D90_PLUS)
      ).toFixed(2);

      const data = await card(co.admin, id);
      expect(data.value).toBe(report.totals.balance);
      expect(detail(data, 'Overdue')).toBe(overdue);
      expect(detail(data, 'Open items')).toBe(String(report.total));
      expect(detail(data, advancesLabel)).toBe(report.totals.onAccount);
      // Sanity: the seeded data really is non-trivial (opening balance overdue, an advance).
      expect(Number(overdue)).toBeGreaterThan(0);
      expect(Number(report.totals.onAccount)).toBeGreaterThan(0);
    },
  );

  // ---------- stock and documents ----------

  it('low stock equals the Low Stock report count', async () => {
    const report = lowStockCountSchema.parse(
      (await co.admin.browser.get('/api/inventory/low-stock/count')).json(),
    );
    const data = await card(co.admin, 'low-stock-count');
    expect(data).toEqual({ value: '2', unit: 'count', details: [] });
    expect(data.value).toBe(String(report.count));
  });

  it('pending sales orders: confirmed and partly delivered, oldest first', async () => {
    const data = await list(co.admin, 'pending-sales-orders');
    expect(data.total).toBe(2);
    expect(data.rows).toHaveLength(2);
    expect(data.rows[0]).toMatchObject({ subtitle: 'Customer CUS-A', value: '1500.00' });
    expect(data.rows[1]).toMatchObject({ value: '1180.00' });
  });

  it('pending purchase orders: sent and partly received, not received / draft / cancelled', async () => {
    const data = await list(co.admin, 'pending-purchase-orders');
    expect(data.total).toBe(2);
    expect(data.rows.map((row) => row.value)).toEqual(['2500.00', '1180.00']);
  });

  it("today's challans: posted today only", async () => {
    const data = await list(co.admin, 'todays-challans');
    expect(data.total).toBe(1);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]?.subtitle).toBe('Customer CUS-A');
  });

  it("today's goods receipts: posted today only", async () => {
    const data = await list(co.admin, 'todays-grns');
    expect(data.total).toBe(1);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]?.subtitle).toBe('Supplier SUP-A');
  });

  it('recent stock transfers: posted in the last 7 days, newest first', async () => {
    const data = await list(co.admin, 'stock-transfers');
    expect(data.total).toBe(2);
    expect(data.rows).toHaveLength(2);
    expect(data.rows[0]?.subtitle).toBe(`MAIN → SIDE • ${today}`);
  });

  it("today's production: posted entries of today, with the top finished goods per item and unit", async () => {
    // 2 entries (one has 4 lines: a per-line count would say 5); FG 10 + 5 + 2.5 of one item, RM / scrap out.
    expect(await card(co.admin, 'todays-production')).toEqual({
      value: '2',
      unit: 'count',
      details: [{ label: 'Steel Rod', value: '17.500', unit: 'quantity', suffix: 'NOS' }],
    });
  });

  // ---------- sales & CRM ----------

  it("my quotations: only the signed-in user's open (sent) quotations", async () => {
    const mine = await list(co.admin, 'my-quotations');
    expect(mine.total).toBe(1);
    expect(mine.rows).toEqual([
      expect.objectContaining({ subtitle: 'Customer CUS-A', value: '3000.00' }),
    ]);
    expect(mine.rows[0]?.title).toMatch(/^QTN-/);

    const theirs = await list(seller, 'my-quotations');
    expect(theirs.total).toBe(1);
    expect(theirs.rows).toEqual([
      expect.objectContaining({ subtitle: 'Customer CUS-A', value: '777.00' }),
    ]);
  });

  it('follow-ups due: planned, due today or overdue, earliest first', async () => {
    const data = await list(co.admin, 'follow-ups-due');
    expect(data.total).toBe(2);
    expect(data.rows.map((row) => row.title)).toEqual(['Customer CUS-A', 'Customer CUS-A']);
    expect(data.rows.every((row) => row.subtitle === 'CALL')).toBe(true);
  });

  it('pipeline: value per OPEN stage in stage order (key = stage id), Won / Lost never', async () => {
    const stages = leadStageListResponseSchema.parse(
      (await co.admin.browser.get('/api/crm/lead-stages')).json(),
    ).items;
    const id = (name: string) => stages.find((stage) => stage.name === name)?.id;
    expect(await chart(co.admin, 'pipeline')).toEqual({
      unit: 'money',
      points: [
        { key: id('New'), label: 'New', value: '1500.50' },
        { key: id('Contacted'), label: 'Contacted', value: '0.00' },
        { key: id('Qualified'), label: 'Qualified', value: '0.00' },
        { key: id('Proposal'), label: 'Proposal', value: '2000.00' },
        { key: id('Negotiation'), label: 'Negotiation', value: '0.00' },
      ],
    });
  });

  // ---------- tenant isolation ----------

  it("company B sees only its own figures (B's extra invoice never reaches A)", async () => {
    expect((await card(other.admin, 'sales-this-month')).value).toBe('5310.00');
    expect((await card(co.admin, 'sales-this-month')).value).toBe('4130.00');
    expect((await list(other.admin, 'my-quotations')).total).toBe(1);
    expect((await card(other.admin, 'todays-production')).value).toBe('2');
    expect((await list(other.admin, 'pending-sales-orders')).total).toBe(2);
    expect((await chart(other.admin, 'pipeline')).points[0]?.value).toBe('1500.50');
  });

  it("no list widget ever returns another company's record id", async () => {
    const lists = DASHBOARD_WIDGET_IDS.filter((id) => DASHBOARD_WIDGETS[id].kind === 'list');
    for (const id of lists) {
      const a = await list(co.admin, id);
      const b = await list(other.admin, id);
      const ids = new Set(a.rows.map((row) => row.id));
      expect(
        b.rows.some((row) => ids.has(row.id)),
        id,
      ).toBe(false);
    }
  });

  // Runs last: it adds a follow-up the earlier assertions must not see.
  it('follow-ups due: one due at exactly midnight starting tomorrow (India) is not due today', async () => {
    await seedFollowUp(tdb.db, co, { dueAt: indiaTime(shiftDays(today, 1), '00:00') });
    expect((await list(co.admin, 'follow-ups-due')).total).toBe(2);
  });
});
