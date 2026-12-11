/**
 * Test helpers for the Accounts tests (no test framework imports): a company with suppliers made
 * through the real Supplier API, posted purchase bills seeded straight into the database (their
 * own API is tested in purchase/bill; here only the header amounts matter), and payment helpers
 * that go through the real Payment API.
 *
 *   const co = await setUpAccountsCompany(app, tdb.db, 'Accounts A');
 *   const bill = await seedPostedBill(tdb.db, co, { supplierId: co.supplierA, documentDate: '2026-11-05', grandTotal: '1180.00' });
 *   const payment = await postPayment(co.admin, { supplierId: co.supplierA, … });
 */
import { paymentSchema, supplierSchema, type Payment, type PaymentInput } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Db } from '../../db/client.js';
import { companies, purchaseBills } from '../../db/schema/index.js';
import { nextDocumentNumber } from '../../core/numbering/numbering.service.js';
import { withTenant } from '../../core/tenant/with-tenant.js';
import { signUpAdmin, type SignedInUser } from '../settings/users/test-support.js';

export const PAYMENTS = '/api/accounts/payments';

export function expectStatus(response: LightMyRequestResponse, status: number): void {
  if (response.statusCode !== status) {
    throw new Error(
      `Expected ${String(status)}, got ${String(response.statusCode)} ${response.body}`,
    );
  }
}

export interface AccountsCompany {
  admin: SignedInUser;
  companyId: string;
  userId: string;
  /** Supplier with 1% TDS and no opening balance. */
  supplierA: string;
  /** Supplier with no TDS and an opening balance of 5000.00 dated 2026-04-01. */
  supplierB: string;
}

/** A supplier through the real Supplier API (extra fields: TDS %, opening balance). */
export async function addAccountsSupplier(
  admin: SignedInUser,
  code: string,
  extra: { tdsPct?: string; openingBalance?: string; openingBalanceDate?: string } = {},
): Promise<string> {
  const response = await admin.browser.post('/api/masters/suppliers', {
    code,
    name: `Supplier ${code}`,
    address: { stateCode: '27' },
    ...extra,
  });
  expectStatus(response, 201);
  return supplierSchema.parse(response.json()).id;
}

export async function setUpAccountsCompany(
  app: FastifyInstance,
  db: Db,
  name: string,
): Promise<AccountsCompany> {
  const admin = await signUpAdmin(app, name);
  const companyId = admin.session.company.id;
  await db.update(companies).set({ stateCode: '27' }).where(eq(companies.id, companyId));
  return {
    admin,
    companyId,
    userId: admin.session.user.id,
    supplierA: await addAccountsSupplier(admin, 'SUP-A', { tdsPct: '1' }),
    supplierB: await addAccountsSupplier(admin, 'SUP-B', {
      openingBalance: '5000',
      openingBalanceDate: '2026-04-01',
    }),
  };
}

let billSeq = 0;

/**
 * A purchase bill header (no lines) with its PBL number. `POSTED` by default; amounts default to
 * a taxable 1000.00 + 9% CGST + 9% SGST = 1180.00.
 */
export async function seedBill(
  db: Db,
  co: Pick<AccountsCompany, 'companyId' | 'userId'>,
  input: {
    supplierId: string;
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
  billSeq += 1;
  const status = input.status ?? 'POSTED';
  return withTenant(db, co.companyId, async (t) => {
    const number =
      status === 'DRAFT' ? null : await nextDocumentNumber(t, 'purchaseBill', input.documentDate);
    const [row] = await t.tx
      .insert(purchaseBills)
      .values({
        companyId: t.companyId,
        supplierId: input.supplierId,
        number,
        status,
        documentDate: input.documentDate,
        supplierBillNo: `SB-${String(billSeq)}`,
        supplierBillDate: input.documentDate,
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
      .returning({ id: purchaseBills.id, number: purchaseBills.number });
    if (!row) throw new Error('Bill not created');
    return row;
  });
}

/** A payment body: CASH, dated 2026-12-10, amount 1000, no TDS, no lines, unless overridden. */
export function paymentBody(
  supplierId: string,
  overrides: Partial<PaymentInput> = {},
): PaymentInput {
  return {
    supplierId,
    documentDate: '2026-12-10',
    mode: 'CASH',
    amount: '1000',
    ...overrides,
  };
}

export async function createPayment(as: SignedInUser, body: PaymentInput): Promise<Payment> {
  const response = await as.browser.post(PAYMENTS, body);
  expectStatus(response, 201);
  return paymentSchema.parse(response.json());
}

export async function postPayment(as: SignedInUser, id: string): Promise<Payment> {
  const response = await as.browser.post(`${PAYMENTS}/${id}/post`);
  expectStatus(response, 200);
  return paymentSchema.parse(response.json());
}

/** Creates and posts a payment. */
export async function postedPayment(as: SignedInUser, body: PaymentInput): Promise<Payment> {
  return postPayment(as, (await createPayment(as, body)).id);
}

/** A bill's paid amount straight from the database. */
export async function paidOf(db: Db, companyId: string, billId: string): Promise<string> {
  return withTenant(db, companyId, async (t) => {
    const [row] = await t.tx
      .select({ paid: purchaseBills.paidAmount })
      .from(purchaseBills)
      .where(eq(purchaseBills.id, billId));
    return row?.paid ?? 'missing';
  });
}
