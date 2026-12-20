/**
 * Excel import end to end (real API, real test database): templates, per-row validation with the
 * shared schemas, duplicates in the file and in the company, references resolved in the user's
 * company only, all-or-nothing, opening stock posted through the stock ledger (and rolled back as a
 * whole), audit rows, permission denials and file checks.
 */
import {
  apiErrorBodySchema,
  customerDetailSchema,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_TARGET_DEFINITIONS,
  importPreviewSchema,
  importRefusedDetailsSchema,
  importResultSchema,
  itemSchema,
  paymentTermSchema,
  uomSchema,
  warehouseSchema,
  type ImportPreview,
} from '@erp/shared';
import ExcelJS from 'exceljs';
import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditLog,
  contacts,
  customers,
  documentSeries,
  openingStocks,
  stockLedger,
  suppliers,
  uoms,
} from '../../db/schema/index.js';
import {
  acquireTestDatabase,
  DB_HOOK_TIMEOUT_MS,
  testDatabaseUrl,
  type TestDatabase,
} from '../../db/testing/test-database.js';
import { buildTestApp } from '../../core/testing.js';
import { addRole } from '../inventory/test-support.js';
import { multipartBody } from '../settings/company/company-logo.test-support.js';
import { signInWithRole, signUpAdmin, type SignedInUser } from '../settings/users/test-support.js';

type Cell = string | number | Date | null;

const BASE = '/api/imports';

async function xlsx(sheet: string, rows: readonly Cell[][]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheet);
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

function send(
  as: SignedInUser,
  url: string,
  bytes: Buffer,
  fileName = 'data.xlsx',
): Promise<LightMyRequestResponse> {
  const body = multipartBody([
    {
      name: 'file',
      filename: fileName,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      data: bytes,
    },
  ]);
  return as.browser.request({ method: 'POST', url, payload: body.payload, headers: body.headers });
}

function errorOf(response: LightMyRequestResponse) {
  return apiErrorBodySchema.parse(response.json()).error;
}

async function preview(as: SignedInUser, path: string, bytes: Buffer): Promise<ImportPreview> {
  const response = await send(as, `${BASE}/${path}/preview`, bytes);
  expect(response.statusCode, response.body).toBe(200);
  return importPreviewSchema.parse(response.json());
}

async function imported(as: SignedInUser, path: string, bytes: Buffer, fileName?: string) {
  const response = await send(as, `${BASE}/${path}`, bytes, fileName);
  expect(response.statusCode, response.body).toBe(200);
  return importResultSchema.parse(response.json());
}

/** The preview carried by a refused import (400 `validation_failed`). */
async function refused(as: SignedInUser, path: string, bytes: Buffer): Promise<ImportPreview> {
  const response = await send(as, `${BASE}/${path}`, bytes);
  expect(response.statusCode, response.body).toBe(400);
  const error = errorOf(response);
  expect(error.code).toBe('validation_failed');
  return importRefusedDetailsSchema.parse(error.details).import;
}

describe.skipIf(testDatabaseUrl() === null)('Excel import (needs the test database)', () => {
  let tdb: TestDatabase;
  let app: FastifyInstance;
  let admin: SignedInUser;
  let other: SignedInUser;

  beforeAll(async () => {
    tdb = await acquireTestDatabase();
    app = await buildTestApp({ deps: { db: tdb.handle } });
    admin = await signUpAdmin(app, 'Import Co');
    other = await signUpAdmin(app, 'Other Co');
  }, DB_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await app.close();
    await tdb.release();
  });

  async function created<T>(as: SignedInUser, url: string, body: object, parse: (j: unknown) => T) {
    const response = await as.browser.post(url, body);
    expect(response.statusCode, response.body).toBe(201);
    return parse(response.json());
  }

  const companyOf = (as: SignedInUser) => as.session.company.id;

  /** The admin company's KG unit. */
  async function kgId(): Promise<string> {
    const [row] = await tdb.db
      .select({ id: uoms.id })
      .from(uoms)
      .where(and(eq(uoms.companyId, companyOf(admin)), eq(uoms.code, 'KG')));
    if (!row) throw new Error('KG missing');
    return row.id;
  }

  async function countIn(table: typeof uoms | typeof customers, as: SignedInUser) {
    const [row] = await tdb.db
      .select({ n: sql<number>`count(*)::int` })
      .from(table)
      .where(eq(table.companyId, companyOf(as)));
    return row?.n ?? 0;
  }

  describe('templates', () => {
    it('serves an .xlsx template per target with required headers, instructions and dropdowns', async () => {
      const expected: Record<string, string> = {
        uoms: 'Units',
        'payment-terms': 'Payment terms',
        warehouses: 'Warehouses',
        customers: 'Customers',
        suppliers: 'Suppliers',
        items: 'Items',
        'opening-stock': 'Opening stock',
      };
      for (const [path, sheet] of Object.entries(expected)) {
        const response = await admin.browser.get(`${BASE}/${path}/template`);
        expect(response.statusCode, path).toBe(200);
        expect(response.headers['content-type']).toContain('spreadsheetml');
        const definition = Object.values(IMPORT_TARGET_DEFINITIONS).find((d) => d.path === path);
        expect(response.headers['content-disposition']).toContain(definition?.fileName);
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(response.rawPayload as unknown as ExcelJS.Buffer);
        expect(book.worksheets[0]?.name).toBe(sheet);
        expect(book.getWorksheet('Instructions')).toBeDefined();
      }

      const response = await admin.browser.get(`${BASE}/items/template`);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(response.rawPayload as unknown as ExcelJS.Buffer);
      const sheet = book.getWorksheet('Items');
      expect(sheet?.getRow(1).values).toEqual([
        undefined,
        'Code *',
        'Name *',
        'Item type *',
        'Unit *',
        'HSN code',
        'GST rate *',
        'Sale price',
        'Purchase price',
        'Reorder level',
        'Description',
      ]);
      expect(sheet?.getCell('C2').dataValidation).toMatchObject({ type: 'list' });
      expect(sheet?.getCell('F2').dataValidation).toMatchObject({ type: 'list' });
      const lists = book.getWorksheet('Lists');
      expect(['A2', 'A3', 'A4'].map((a) => lists?.getCell(a).value)).toEqual(['RM', 'FG', 'SCRAP']);
      expect(['B2', 'B6'].map((a) => lists?.getCell(a).value)).toEqual(['0', '28']);
    });
  });

  describe('units', () => {
    it('previews every row error with row number, column and message, and writes nothing', async () => {
      await created(
        admin,
        '/api/masters/uoms',
        { code: 'KG', name: 'Kilogram', decimals: 3 },
        (j) => uomSchema.parse(j),
      );
      const before = await countIn(uoms, admin);
      const bytes = await xlsx('Units', [
        ['Code', 'Name', 'Decimals'],
        ['NOS', 'Numbers', 0],
        ['kg', 'Kilo again', 3],
        ['MTR', '', 2],
        ['BAD CODE', 'Bad', 9],
        ['nos', 'Numbers twice', 0],
      ]);
      const result = await preview(admin, 'uoms', bytes);
      expect(result).toMatchObject({ target: 'uom', rows: 5, invalidRows: 4 });
      expect(result.errors).toEqual([
        {
          row: 3,
          column: 'Code',
          message: 'Code KG already exists. Use a new code; the import only adds new units.',
        },
        { row: 4, column: 'Name', message: 'Enter Name.' },
        { row: 5, column: 'Code', message: 'Use letters, digits, -, / or _ only.' },
        { row: 5, column: 'Decimals', message: 'Use 0 to 3.' },
        {
          row: 6,
          column: 'Code',
          message: 'Code nos is also on row 2. Each code may appear only once in the file.',
        },
      ]);
      expect(await countIn(uoms, admin)).toBe(before);
    });

    it('refuses the WHOLE file when one row is invalid (all-or-nothing)', async () => {
      const before = await countIn(uoms, admin);
      const bytes = await xlsx('Units', [
        ['Code', 'Name', 'Decimals'],
        ['BOX', 'Box', 0],
        ['LTR', 'Litre', 5],
      ]);
      const result = await refused(admin, 'uoms', bytes);
      expect(result.errors).toEqual([{ row: 3, column: 'Decimals', message: 'Use 0 to 3.' }]);
      expect(await countIn(uoms, admin)).toBe(before);
    });

    it('imports a valid file in one step and audits it (who, file, rows, codes)', async () => {
      const bytes = await xlsx('Units', [
        ['Decimals', 'Code *', 'Name *'],
        [0, 'nos', 'Numbers'],
        [2, 'MTR', 'Metre'],
      ]);
      expect(await preview(admin, 'uoms', bytes)).toMatchObject({ rows: 2, errorCount: 0 });
      expect(await imported(admin, 'uoms', bytes, 'my units.xlsx')).toEqual({
        target: 'uom',
        imported: 2,
        documents: [],
      });
      const rows = await tdb.db
        .select({ code: uoms.code, decimals: uoms.decimals, createdBy: uoms.createdBy })
        .from(uoms)
        .where(and(eq(uoms.companyId, companyOf(admin)), eq(uoms.code, 'NOS')));
      expect(rows).toEqual([{ code: 'NOS', decimals: 0, createdBy: admin.session.user.id }]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(eq(auditLog.action, 'masters.uom.import'), eq(auditLog.companyId, companyOf(admin))),
        );
      expect(audit).toMatchObject({
        userId: admin.session.user.id,
        outcome: 'success',
        entityType: 'uom',
        changes: { fileName: 'my units.xlsx', rows: 2, imported: 2, records: ['NOS', 'MTR'] },
      });
    });

    it('another company may use the same codes', async () => {
      const bytes = await xlsx('Units', [
        ['Code', 'Name', 'Decimals'],
        ['KG', 'Kilogram', 3],
        ['BOX', 'Box', 0],
      ]);
      expect((await imported(other, 'uoms', bytes)).imported).toBe(2);
    });
  });

  describe('items', () => {
    it("resolves the unit by code in the user's company only; another company's unit never resolves", async () => {
      // BOX exists only in the other company; KG exists in both.
      const bytes = await xlsx('Items', [
        ['Code', 'Name', 'Item type', 'Unit', 'GST rate', 'Reorder level'],
        ['RM-1', 'Steel', 'Raw material', 'kg', '18%', '10.5'],
        ['RM-2', 'Cartons', 'RM', 'BOX', 12, ''],
        ['FG-1', 'Bolt', 'fg', 'NOS', 5, '2.5'],
        ['SC-1', 'Swarf', 'Junk', 'KG', 7, ''],
      ]);
      const result = await preview(admin, 'items', bytes);
      expect(result.errors).toEqual([
        {
          row: 3,
          column: 'Unit',
          message: 'Unit BOX was not found. Check the spelling, or add it under Units first.',
        },
        { row: 4, column: 'Reorder level', message: 'NOS allows no decimals.' },
        { row: 5, column: 'Item type', message: 'Choose an item type.' },
        { row: 5, column: 'GST rate', message: 'Choose a GST rate.' },
      ]);
    });

    it('imports items with type labels, GST "18%" and default prices', async () => {
      const bytes = await xlsx('Items', [
        ['Code', 'Name', 'Item type', 'Unit', 'GST rate', 'HSN code', 'Sale price'],
        ['RM-1', 'Steel', 'Raw material', 'kg', '18%', '7214', 85.5],
        ['FG-1', 'Bolt', 'FG', 'NOS', 5, '', ''],
      ]);
      expect((await imported(admin, 'items', bytes)).imported).toBe(2);
      const response = await admin.browser.get('/api/masters/items?q=RM-1');
      const [steel] = response.json<{ items: unknown[] }>().items.map((i) => itemSchema.parse(i));
      expect(steel).toMatchObject({
        code: 'RM-1',
        itemType: 'RM',
        gstRate: 18,
        hsnCode: '7214',
        salePrice: '85.50',
        purchasePrice: '0.00',
        uom: { code: 'KG' },
      });
    });

    it('an inactive unit is refused', async () => {
      const box = await created(
        admin,
        '/api/masters/uoms',
        { code: 'PKT', name: 'Packet', decimals: 0 },
        (j) => uomSchema.parse(j),
      );
      expect((await admin.browser.post(`/api/masters/uoms/${box.id}/deactivate`)).statusCode).toBe(
        200,
      );
      const result = await preview(
        admin,
        'items',
        await xlsx('Items', [
          ['Code', 'Name', 'Item type', 'Unit', 'GST rate'],
          ['RM-9', 'Tape', 'RM', 'pkt', 18],
        ]),
      );
      expect(result.errors).toEqual([
        {
          row: 2,
          column: 'Unit',
          message: 'Unit PKT is inactive. Activate it or use an active one.',
        },
      ]);
    });
  });

  describe('customers and suppliers', () => {
    it('resolves the payment term by name in the company only and applies the GSTIN rule', async () => {
      await created(admin, '/api/masters/payment-terms', { name: 'Net 30', days: 30 }, (j) =>
        paymentTermSchema.parse(j),
      );
      await created(other, '/api/masters/payment-terms', { name: 'Net 45', days: 45 }, (j) =>
        paymentTermSchema.parse(j),
      );
      const bytes = await xlsx('Customers', [
        ['Code', 'Name', 'Billing state', 'Payment term', 'GSTIN', 'Shipping same as billing'],
        ['C-1', 'Shree Traders', 'Maharashtra', 'net 30', '27AAPFU0939F1ZV', 'Yes'],
        ['C-2', 'Other', '27', 'Net 45', '', ''],
        ['C-3', 'Wrong GST', 'Gujarat', '', '27AAPFU0939F1ZV', 'maybe'],
        ['C-4', 'Ship', '24 - Gujarat', '', '', 'No'],
      ]);
      const result = await preview(admin, 'customers', bytes);
      expect(result.errors).toEqual([
        {
          row: 3,
          column: 'Payment term',
          message:
            'Payment term Net 45 was not found. Check the spelling, or add it under Payment terms first.',
        },
        // Every problem of a row is reported at once, so the user fixes it in one pass.
        {
          row: 4,
          column: 'GSTIN',
          message: 'This GSTIN belongs to Maharashtra. Check the GSTIN or the billing state.',
        },
        { row: 4, column: 'Shipping same as billing', message: 'Use Yes or No.' },
        { row: 5, column: 'Shipping state', message: 'Choose a state.' },
      ]);

      const fixed = await xlsx('Customers', [
        ['Code', 'Name', 'Billing state', 'Payment term', 'GSTIN'],
        ['C-1', 'Shree Traders', 'Maharashtra', 'net 30', '27AAPFU0939F1ZV'],
        ['C-2', 'Wrong GST', 'Gujarat', '', '27AAPFU0939F1ZV'],
      ]);
      const gst = await preview(admin, 'customers', fixed);
      expect(gst.errors).toEqual([
        {
          row: 3,
          column: 'GSTIN',
          message: 'This GSTIN belongs to Maharashtra. Check the GSTIN or the billing state.',
        },
      ]);

      const good = await xlsx('Customers', [
        ['Code', 'Name', 'Billing state', 'Payment term', 'Mobile'],
        ['C-1', 'Shree Traders', 'Maharashtra', 'net 30', '+91 98765 43210'],
      ]);
      expect((await imported(admin, 'customers', good)).imported).toBe(1);
      const [row] = await tdb.db
        .select({ state: customers.billingStateCode, mobile: customers.mobile })
        .from(customers)
        .where(and(eq(customers.companyId, companyOf(admin)), eq(customers.code, 'C-1')));
      expect(row).toEqual({ state: '27', mobile: '9876543210' });
    });

    it('imports suppliers with the state by name', async () => {
      const bytes = await xlsx('Suppliers', [
        ['Code', 'Name', 'State', 'Payment term'],
        ['S-1', 'Metal Works', 'karnataka', 'Net 30'],
      ]);
      expect((await imported(admin, 'suppliers', bytes)).imported).toBe(1);
      const [row] = await tdb.db
        .select({ state: suppliers.stateCode, term: suppliers.paymentTermId })
        .from(suppliers)
        .where(eq(suppliers.companyId, companyOf(admin)));
      expect(row?.state).toBe('29');
      expect(row?.term).not.toBeNull();
    });

    /** The active contact persons of one party (by its code), straight from the table. */
    async function peopleOf(owner: 'customer' | 'supplier', code: string) {
      const table = owner === 'customer' ? customers : suppliers;
      const [party] = await tdb.db
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.companyId, companyOf(admin)), eq(table.code, code)));
      if (!party) throw new Error(`${owner} ${code} was not imported`);
      const ownerColumn = owner === 'customer' ? contacts.customerId : contacts.supplierId;
      const people = await tdb.db
        .select({
          companyId: contacts.companyId,
          customerId: contacts.customerId,
          supplierId: contacts.supplierId,
          leadId: contacts.leadId,
          name: contacts.name,
          designation: contacts.designation,
          mobile: contacts.mobile,
          email: contacts.email,
          isPrimary: contacts.isPrimary,
          isActive: contacts.isActive,
        })
        .from(contacts)
        .where(eq(ownerColumn, party.id));
      return { id: party.id, people };
    }

    it('a customer row’s Contact person becomes its primary contact person (row mobile, email)', async () => {
      const bytes = await xlsx('Customers', [
        ['Code', 'Name', 'Billing state', 'Contact person', 'Mobile', 'Email'],
        [
          'C-P1',
          'People Traders',
          'Maharashtra',
          ' Ramesh Patil ',
          '+91 98765 43211',
          'Ramesh@People.IN',
        ],
        ['C-P2', 'Nobody Traders', 'Maharashtra', '', '9876543213', ''],
      ]);
      expect((await imported(admin, 'customers', bytes)).imported).toBe(2);

      const withPerson = await peopleOf('customer', 'C-P1');
      expect(withPerson.people).toEqual([
        {
          companyId: companyOf(admin),
          customerId: withPerson.id,
          supplierId: null,
          leadId: null,
          name: 'Ramesh Patil',
          designation: null,
          mobile: '9876543211',
          email: 'ramesh@people.in',
          isPrimary: true,
          isActive: true,
        },
      ]);
      expect((await peopleOf('customer', 'C-P2')).people).toEqual([]);

      // The API shows the person on the customer and its list row.
      const detail = await admin.browser.get(`/api/masters/customers/${withPerson.id}`);
      expect(detail.statusCode, detail.body).toBe(200);
      expect(customerDetailSchema.parse(detail.json())).toMatchObject({
        primaryContact: 'Ramesh Patil',
        contactPersons: [{ name: 'Ramesh Patil', isPrimary: true, mobile: '9876543211' }],
      });

      // One import audit row covers the parties and their people (no per-person rows).
      const personAudits = await tdb.db
        .select({ id: auditLog.id })
        .from(auditLog)
        .where(and(eq(auditLog.companyId, companyOf(admin)), eq(auditLog.entityType, 'contact')));
      expect(personAudits).toEqual([]);
    });

    it('a too long Contact person is a row error on that column, and nothing is imported', async () => {
      const bytes = await xlsx('Customers', [
        ['Code', 'Name', 'Billing state', 'Contact person'],
        ['C-P3', 'Long Name Co', 'Maharashtra', 'x'.repeat(101)],
      ]);
      const result = await refused(admin, 'customers', bytes);
      expect(result.errors).toEqual([
        expect.objectContaining({ row: 2, column: 'Contact person' }),
      ]);
      const [row] = await tdb.db
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.companyId, companyOf(admin)), eq(customers.code, 'C-P3')));
      expect(row).toBeUndefined();
    });

    it('a supplier row’s Contact person becomes its primary contact person', async () => {
      const bytes = await xlsx('Suppliers', [
        ['Code', 'Name', 'State', 'Contact person', 'Mobile', 'Email'],
        ['S-P1', 'Bolt House', 'Gujarat', 'Kiran Desai', '9876543212', 'kiran@bolt.in'],
        ['S-P2', 'Nut House', 'Gujarat', '', '', ''],
      ]);
      expect((await imported(admin, 'suppliers', bytes)).imported).toBe(2);
      const withPerson = await peopleOf('supplier', 'S-P1');
      expect(withPerson.people).toEqual([
        expect.objectContaining({
          supplierId: withPerson.id,
          customerId: null,
          leadId: null,
          name: 'Kiran Desai',
          mobile: '9876543212',
          email: 'kiran@bolt.in',
          isPrimary: true,
        }),
      ]);
      expect((await peopleOf('supplier', 'S-P2')).people).toEqual([]);
    });

    it('imported people stay in the importing company', async () => {
      const bytes = await xlsx('Customers', [
        ['Code', 'Name', 'Billing state', 'Contact person'],
        ['C-P1', 'Same Code Other Co', 'Maharashtra', 'Other Person'],
      ]);
      expect((await imported(other, 'customers', bytes)).imported).toBe(1);
      // Admin's C-P1 still has only its own person; the other company's person is theirs.
      expect((await peopleOf('customer', 'C-P1')).people.map((p) => p.name)).toEqual([
        'Ramesh Patil',
      ]);
      const theirs = await tdb.db
        .select({ companyId: contacts.companyId })
        .from(contacts)
        .where(eq(contacts.name, 'Other Person'));
      expect(theirs).toEqual([{ companyId: companyOf(other) }]);
    });
  });

  describe('opening stock', () => {
    let mainCode: string;

    beforeAll(async () => {
      const wh = await created(
        admin,
        '/api/masters/warehouses',
        { code: 'WH-A', name: 'Main' },
        (j) => warehouseSchema.parse(j),
      );
      mainCode = wh.code;
      await created(admin, '/api/masters/warehouses', { code: 'WH-B', name: 'Yard' }, (j) =>
        warehouseSchema.parse(j),
      );
      // A warehouse code that exists only in the other company.
      await created(other, '/api/masters/warehouses', { code: 'WH-X', name: 'Theirs' }, (j) =>
        warehouseSchema.parse(j),
      );
    });

    it('validates rows: references in the company, decimals, duplicates, dates', async () => {
      const result = await preview(
        admin,
        'opening-stock',
        await xlsx('Opening stock', [
          ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
          [mainCode, 'RM-1', 100, new Date(Date.UTC(2026, 3, 1))],
          ['WH-X', 'RM-1', 5, '2026-04-01'],
          ['WH-B', 'FG-1', '1.5', '01-04-2026'],
          ['wh-a', 'rm-1', 3, '2026-04-01'],
          ['WH-B', 'NOPE', 0, '31-02-2026'],
        ]),
      );
      expect(result.errors).toEqual([
        {
          row: 3,
          column: 'Warehouse code',
          message:
            'Warehouse WH-X was not found. Check the spelling, or add it under Warehouses first.',
        },
        { row: 4, column: 'Quantity', message: 'NOS allows no decimals.' },
        {
          row: 5,
          column: 'Item code',
          message: 'RM-1 in WH-A is also on row 2. Use one row per item and warehouse.',
        },
        {
          row: 6,
          column: 'Item code',
          message: 'Item NOPE was not found. Check the spelling, or add it under Items first.',
        },
        { row: 6, column: 'Quantity', message: 'Enter a quantity above 0.' },
        { row: 6, column: 'Opening date', message: 'Enter a valid date.' },
      ]);
    });

    it('posts one document per warehouse + date through the stock ledger', async () => {
      const result = await imported(
        admin,
        'opening-stock',
        await xlsx('Opening stock', [
          ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
          ['WH-A', 'RM-1', 100.25, '2026-04-01'],
          ['WH-A', 'FG-1', 40, '2026-04-01'],
          ['WH-B', 'RM-1', 7, '01/04/2026'],
        ]),
        'stock.xlsx',
      );
      expect(result.imported).toBe(3);
      expect(result.documents).toEqual(['OPS-0426-0000', 'OPS-0426-0001']);

      const docs = await tdb.db
        .select({
          number: openingStocks.number,
          status: openingStocks.status,
          notes: openingStocks.notes,
        })
        .from(openingStocks)
        .where(eq(openingStocks.companyId, companyOf(admin)))
        .orderBy(openingStocks.number);
      expect(docs).toEqual([
        { number: 'OPS-0426-0000', status: 'POSTED', notes: 'Imported from Excel: stock.xlsx' },
        { number: 'OPS-0426-0001', status: 'POSTED', notes: 'Imported from Excel: stock.xlsx' },
      ]);
      const ledger = await tdb.db
        .select({
          qtyIn: stockLedger.qtyIn,
          type: stockLedger.documentType,
          date: stockLedger.postingDate,
        })
        .from(stockLedger)
        .where(eq(stockLedger.companyId, companyOf(admin)))
        .orderBy(stockLedger.qtyIn);
      expect(ledger).toEqual([
        { qtyIn: '7.000', type: 'openingStock', date: '2026-04-01' },
        { qtyIn: '40.000', type: 'openingStock', date: '2026-04-01' },
        { qtyIn: '100.250', type: 'openingStock', date: '2026-04-01' },
      ]);
      const [audit] = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.action, 'inventory.openingStock.import'),
            eq(auditLog.companyId, companyOf(admin)),
          ),
        );
      expect(audit?.changes).toEqual({
        fileName: 'stock.xlsx',
        rows: 3,
        imported: 3,
        documents: ['OPS-0426-0000', 'OPS-0426-0001'],
      });
    });

    it('refuses an item that already has opening stock in that warehouse', async () => {
      const result = await preview(
        admin,
        'opening-stock',
        await xlsx('Opening stock', [
          ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
          ['WH-A', 'RM-1', 1, '2026-05-01'],
        ]),
      );
      expect(result.errors).toEqual([
        {
          row: 2,
          column: 'Item code',
          message:
            'RM-1 already has opening stock in WH-A (OPS-0426-0000). Cancel that one first, or use a stock adjustment.',
        },
      ]);
    });

    it('rolls the whole import back when one document cannot be posted', async () => {
      // March's opening stock series is full: the second document fails after the first posted.
      await tdb.db.insert(documentSeries).values({
        companyId: companyOf(admin),
        documentType: 'openingStock',
        periodMmyy: '0326',
        lastNo: 9999,
      });
      const docsBefore = await tdb.db.$count(
        openingStocks,
        eq(openingStocks.companyId, companyOf(admin)),
      );
      const ledgerBefore = await tdb.db.$count(
        stockLedger,
        eq(stockLedger.companyId, companyOf(admin)),
      );

      await created(
        admin,
        '/api/masters/items',
        { code: 'RM-3', name: 'Wire', itemType: 'RM', uomId: await kgId(), gstRate: 18 },
        (j) => itemSchema.parse(j),
      );
      const both = await refused(
        admin,
        'opening-stock',
        await xlsx('Opening stock', [
          ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
          ['WH-B', 'FG-1', 3, '2026-06-01'],
          ['WH-B', 'RM-3', 3, '2026-03-01'],
        ]),
      );
      expect(both.errors.map((e) => e.row)).toContain(3);
      expect(both.errors.map((e) => e.message).join(' ')).toContain('9999');
      expect(
        await tdb.db.$count(openingStocks, eq(openingStocks.companyId, companyOf(admin))),
      ).toBe(docsBefore);
      expect(await tdb.db.$count(stockLedger, eq(stockLedger.companyId, companyOf(admin)))).toBe(
        ledgerBefore,
      );
    });
  });

  describe('permissions', () => {
    it('Staff (no import permission) is refused before the file is read, and it is audited', async () => {
      const staff = await signInWithRole(app, admin, 'Staff');
      const bytes = await xlsx('Units', [
        ['Code', 'Name', 'Decimals'],
        ['ZZ', 'Zed', 0],
      ]);
      expect((await staff.browser.get(`${BASE}/uoms/template`)).statusCode).toBe(403);
      expect((await send(staff, `${BASE}/uoms/preview`, bytes)).statusCode).toBe(403);
      const response = await send(staff, `${BASE}/uoms`, bytes);
      expect(response.statusCode).toBe(403);
      expect(errorOf(response).code).toBe('forbidden');
      expect((await send(staff, `${BASE}/opening-stock`, bytes)).statusCode).toBe(403);
      const denied = await tdb.db
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.userId, staff.session.user.id),
            eq(auditLog.action, 'masters.uom.import'),
            eq(auditLog.outcome, 'denied'),
          ),
        );
      expect(denied.length).toBeGreaterThanOrEqual(1);
    });

    it(
      'opening stock import also needs opening stock create and post',
      async () => {
        const bytes = await xlsx('Opening stock', [
          ['Warehouse code', 'Item code', 'Quantity', 'Opening date'],
          ['WH-B', 'FG-1', 2, '2026-08-01'],
        ]);
        const docsBefore = await tdb.db.$count(
          openingStocks,
          eq(openingStocks.companyId, companyOf(admin)),
        );
        for (const [role, permissions] of [
          ['OS import only', ['inventory.openingStock.import']],
          ['OS no post', ['inventory.openingStock.import', 'inventory.openingStock.create']],
          ['OS no create', ['inventory.openingStock.import', 'inventory.openingStock.post']],
        ] as const) {
          await addRole(admin, role, [...permissions]);
          const user = await signInWithRole(app, admin, role);
          expect((await send(user, `${BASE}/opening-stock/preview`, bytes)).statusCode).toBe(403);
          const response = await send(user, `${BASE}/opening-stock`, bytes);
          expect(response.statusCode).toBe(403);
          expect(errorOf(response).code).toBe('forbidden');
        }
        expect(
          await tdb.db.$count(openingStocks, eq(openingStocks.companyId, companyOf(admin))),
        ).toBe(docsBefore);

        await addRole(admin, 'OS full', [
          'inventory.openingStock.import',
          'inventory.openingStock.create',
          'inventory.openingStock.post',
        ]);
        const full = await signInWithRole(app, admin, 'OS full');
        const result = await imported(full, 'opening-stock', bytes);
        expect(result.imported).toBe(1);
        expect(result.documents).toHaveLength(1);
      },
      DB_HOOK_TIMEOUT_MS,
    );

    it('Manager may import (default role, opening stock included)', async () => {
      const manager = await signInWithRole(app, admin, 'Manager');
      expect(manager.session.permissions).toEqual(
        expect.arrayContaining(['masters.item.import', 'inventory.openingStock.import']),
      );
      const bytes = await xlsx('Warehouses', [
        ['Code', 'Name'],
        ['WH-M', 'Manager store'],
      ]);
      expect((await imported(manager, 'warehouses', bytes)).imported).toBe(1);
    });
  });

  describe('file checks', () => {
    function fileMessage(response: LightMyRequestResponse): string {
      expect(response.statusCode, response.body).toBe(400);
      const error = errorOf(response);
      const fields = error.details?.fields as { path: string; message: string }[];
      expect(fields[0]?.path).toBe('file');
      return fields[0]?.message ?? '';
    }

    it('refuses a non-Excel file (by content, not by name), a wrong extension and a too-large file', async () => {
      expect(
        fileMessage(await send(admin, `${BASE}/uoms/preview`, Buffer.from('Code,Name\nA,B'))),
      ).toContain('This is not an Excel workbook');
      const real = await xlsx('Units', [['Code', 'Name', 'Decimals']]);
      expect(fileMessage(await send(admin, `${BASE}/uoms/preview`, real, 'units.csv'))).toBe(
        'Upload an Excel workbook (.xlsx). Other file types are not accepted.',
      );
      const big = Buffer.alloc(IMPORT_MAX_FILE_BYTES + 10, 0x50);
      expect(fileMessage(await send(admin, `${BASE}/uoms/preview`, big))).toBe(
        'The file is larger than 5 MB. Split it into smaller files.',
      );
    });

    it('refuses wrong headers as a file problem and an empty sheet', async () => {
      expect(
        fileMessage(
          await send(admin, `${BASE}/uoms/preview`, await xlsx('Units', [['Code', 'Colour']])),
        ),
      ).toBe(
        'Missing required column(s): Name, Decimals. Unknown column(s): Colour. Use the headers of the template.',
      );
      const empty = await xlsx('Units', [['Code', 'Name', 'Decimals']]);
      const result = await preview(admin, 'uoms', empty);
      expect(result).toMatchObject({ rows: 0, errorCount: 1 });
      expect(fileMessage(await send(admin, `${BASE}/uoms`, empty))).toContain(
        'The sheet has no data rows.',
      );
    });
  });
});
