/**
 * Test helpers for the receivable-side Accounts tests (no test framework imports), mirroring the
 * payable helpers in `test-support.ts`: customers made through the real Customer API, posted sales
 * invoices seeded straight into the database (their own API is tested in sales/sales-invoice; here
 * only the header amounts matter), and receipt helpers that go through the real Receipt API.
 *
 *   const co = await setUpReceivablesCompany(app, tdb.db, 'Receipts A');
 *   const inv = await seedInvoice(tdb.db, co, { customerId: co.customerA, documentDate: '2026-11-05' });
 *   const receipt = await postedReceipt(co.admin, receiptBody(co.customerA, { … }));
 */
import { customerSchema, receiptSchema, type Receipt, type ReceiptInput } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client.js';
import { companies, salesInvoices } from '../../db/schema/index.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import { withTenant } from '../../core/tenant/with-tenant.js';
import { signUpAdmin, type SignedInUser } from '../settings/users/test-support.js';
import { expectStatus } from './test-support.js';

export const RECEIPTS = '/api/accounts/receipts';

export interface ReceivablesCompany {
  admin: SignedInUser;
  companyId: string;
  userId: string;
  /** Customer with no opening balance. */
  customerA: string;
  /** Customer with an opening balance of 5000.00 dated 2026-04-01. */
  customerB: string;
}

/** The body of a customer save (create or full update). */
export function customerBody(
  code: string,
  extra: { openingBalance?: string; openingBalanceDate?: string } = {},
): Record<string, unknown> {
  return { code, name: `Customer ${code}`, billing: { stateCode: '27' }, ...extra };
}

/** A customer through the real Customer API (extra fields: opening balance). */
export async function addAccountsCustomer(
  admin: SignedInUser,
  code: string,
  extra: { openingBalance?: string; openingBalanceDate?: string } = {},
): Promise<string> {
  const response = await admin.browser.post('/api/masters/customers', customerBody(code, extra));
  expectStatus(response, 201);
  return customerSchema.parse(response.json()).id;
}

export async function setUpReceivablesCompany(
  app: FastifyInstance,
  db: Db,
  name: string,
): Promise<ReceivablesCompany> {
  const admin = await signUpAdmin(app, name);
  const companyId = admin.session.company.id;
  await db.update(companies).set({ stateCode: '27' }).where(eq(companies.id, companyId));
  return {
    admin,
    companyId,
    userId: admin.session.user.id,
    customerA: await addAccountsCustomer(admin, 'CUS-A'),
    customerB: await addAccountsCustomer(admin, 'CUS-B', {
      openingBalance: '5000',
      openingBalanceDate: '2026-04-01',
    }),
  };
}

/**
 * A sales invoice header (no lines) with its INV number. `POSTED` by default; amounts default to
 * a taxable 1000.00 + 9% CGST + 9% SGST = 1180.00.
 */
export async function seedInvoice(
  db: Db,
  co: Pick<ReceivablesCompany, 'companyId' | 'userId'>,
  input: {
    customerId: string;
    documentDate: string;
    dueDate?: string | null;
    status?: 'DRAFT' | 'POSTED' | 'CANCELLED';
    taxableTotal?: string;
    cgstTotal?: string;
    sgstTotal?: string;
    igstTotal?: string;
    grandTotal?: string;
  },
): Promise<{ id: string; number: string | null }> {
  const status = input.status ?? 'POSTED';
  return withTenant(db, co.companyId, async (t) => {
    const number =
      status === 'DRAFT' ? null : await nextDocumentNumber(t, 'salesInvoice', input.documentDate);
    const [row] = await t.tx
      .insert(salesInvoices)
      .values({
        companyId: t.companyId,
        customerId: input.customerId,
        number,
        status,
        documentDate: input.documentDate,
        dueDate: input.dueDate ?? null,
        taxMode: input.igstTotal === undefined ? 'INTRA' : 'INTER',
        taxableTotal: input.taxableTotal ?? '1000.00',
        cgstTotal: input.cgstTotal ?? (input.igstTotal === undefined ? '90.00' : '0'),
        sgstTotal: input.sgstTotal ?? (input.igstTotal === undefined ? '90.00' : '0'),
        igstTotal: input.igstTotal ?? '0',
        grandTotal: input.grandTotal ?? '1180.00',
        createdBy: co.userId,
        updatedBy: co.userId,
        ...(status === 'DRAFT' ? {} : { postedAt: new Date(), postedBy: co.userId }),
      })
      .returning({ id: salesInvoices.id, number: salesInvoices.number });
    if (!row) throw new Error('Invoice not created');
    return row;
  });
}

/** A receipt body: CASH, dated 2026-12-10, amount 1000, no TDS, no lines, unless overridden. */
export function receiptBody(
  customerId: string,
  overrides: Partial<ReceiptInput> = {},
): ReceiptInput {
  return {
    customerId,
    documentDate: '2026-12-10',
    mode: 'CASH',
    amount: '1000',
    ...overrides,
  };
}

export async function createReceipt(as: SignedInUser, body: ReceiptInput): Promise<Receipt> {
  const response = await as.browser.post(RECEIPTS, body);
  expectStatus(response, 201);
  return receiptSchema.parse(response.json());
}

export async function postReceipt(as: SignedInUser, id: string): Promise<Receipt> {
  const response = await as.browser.post(`${RECEIPTS}/${id}/post`);
  expectStatus(response, 200);
  return receiptSchema.parse(response.json());
}

/** Creates and posts a receipt. */
export async function postedReceipt(as: SignedInUser, body: ReceiptInput): Promise<Receipt> {
  return postReceipt(as, (await createReceipt(as, body)).id);
}

/** An invoice's paid amount straight from the database. */
export async function invoicePaidOf(db: Db, companyId: string, invoiceId: string): Promise<string> {
  return withTenant(db, companyId, async (t) => {
    const [row] = await t.tx
      .select({ paid: salesInvoices.paidAmount })
      .from(salesInvoices)
      .where(eq(salesInvoices.id, invoiceId));
    return row?.paid ?? 'missing';
  });
}
