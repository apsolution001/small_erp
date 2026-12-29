/**
 * The PDF (`SUB-MMYY-NNNN.pdf`) of one subscription payment, for the master admin
 * (`GET /api/platform/payments/:paymentId/receipt.pdf`), the organization's own Settings →
 * Subscription screen and the invoice email.
 *
 * - A payment with a GST split (every one since 2026-12-29) prints as a TAX INVOICE. Its seller and
 *   customer come only from the copy stored on the payment, so it prints the same for ever.
 * - A payment from before GST prints as the plain receipt it always was.
 *
 *   const pdf = await renderSubscriptionReceiptPdf(app, { paymentId, companyId });
 *   return sendPdf(reply, pdf.fileName, pdf.bytes);
 *
 * `companyId` is REQUIRED and the payment must belong to it (404 otherwise): an organization-side
 * route passes the session's company (`scopeOf(request).companyId`), never a value from the
 * request, so one organization can never print another's receipt. The read runs on the API's own
 * connection (`subscription_payments` and `companies` are readable by it; RLS on payments is not
 * forced) with that explicit filter, in one read-only transaction.
 *
 * Every status can be printed; a CANCELLED payment carries a "CANCELLED" watermark and a line
 * saying it is not valid. `toPrintableInvoice` and `toPrintableReceipt` are pure (unit-tested).
 */
import {
  indiaToday,
  planName,
  SUBSCRIPTION_PAYMENT_MODES,
  subscriptionPaymentKindSchema,
  subscriptionPaymentModeSchema,
  type SubscriptionPaymentKind,
} from '@erp/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../../../../core/http/app-error.js';
import { formatPercent } from '../../../../core/pdf/print-format.js';
import type { PrintedPdf } from '../../../../core/pdf/printable-document.js';
import type { Db } from '../../../../db/client.js';
import { companies, subscriptionPayments } from '../../../../db/schema/index.js';
import { renderInvoiceHtml, type PrintableInvoice } from './subscription-invoice.template.js';
import { renderReceiptHtml, type PrintableReceipt } from './subscription-receipt.template.js';

const TITLE = 'Subscription receipt';
const INVOICE_TITLE = 'Tax invoice';
const NOT_FOUND = 'This payment was not found.';

/** Who issues the receipt (the Cipherverse team). */
export const RECEIPT_ISSUER = { name: 'Cipherverse' } as const;

export interface ReceiptTarget {
  paymentId: string;
  /** The organization the payment must belong to (from the session or the platform route). */
  companyId: string;
}

type PaymentRow = typeof subscriptionPayments.$inferSelect;
type CompanyRow = Pick<
  typeof companies.$inferSelect,
  'name' | 'gstin' | 'address' | 'city' | 'stateCode' | 'pincode' | 'phone' | 'email'
>;

function describe(kind: SubscriptionPaymentKind, seats: number): string {
  return kind === 'SUBSCRIPTION'
    ? `Small ERP subscription, ${planName(seats)} plan`
    : `Extra users for the rest of the period (new total: ${String(seats)})`;
}

/** The printable receipt of a loaded payment (pure). */
export function toPrintableReceipt(payment: PaymentRow, company: CompanyRow): PrintableReceipt {
  const mode = subscriptionPaymentModeSchema.parse(payment.mode);
  const kind = subscriptionPaymentKindSchema.parse(payment.kind);
  const cancelled = payment.status === 'CANCELLED';
  return {
    title: TITLE,
    number: payment.number,
    watermark: cancelled ? 'CANCELLED' : null,
    issuer: RECEIPT_ISSUER,
    organization: company,
    receivedOn: payment.receivedOn,
    modeLabel: SUBSCRIPTION_PAYMENT_MODES[mode],
    reference: payment.reference,
    description: describe(kind, payment.seats),
    periodFrom: payment.periodFrom,
    periodTo: payment.periodTo,
    seats: payment.seats,
    amount: payment.amount,
    cancelledOn: cancelled && payment.cancelledAt ? indiaToday(payment.cancelledAt) : null,
  };
}

/**
 * The printable tax invoice of a loaded payment; null for a payment from before GST (the table's
 * CHECK stores all GST columns or none). An unknown customer state was taxed as the seller's own
 * state, so that is its place of supply.
 */
export function toPrintableInvoice(payment: PaymentRow): PrintableInvoice | null {
  const { invoiceParties, gstRate, taxableAmount, cgstAmount, sgstAmount, igstAmount } = payment;
  if (
    invoiceParties === null ||
    gstRate === null ||
    taxableAmount === null ||
    cgstAmount === null ||
    sgstAmount === null ||
    igstAmount === null
  ) {
    return null;
  }
  const { seller, customer, sacCode } = invoiceParties;
  const placeOfSupply = customer.stateCode ?? seller.stateCode;
  const half = formatPercent(Number(gstRate) / 2);
  const cancelled = payment.status === 'CANCELLED';
  return {
    title: INVOICE_TITLE,
    number: payment.number,
    watermark: cancelled ? 'CANCELLED' : null,
    invoiceDate: payment.receivedOn,
    seller,
    customer,
    placeOfSupply,
    sacCode,
    description: describe(subscriptionPaymentKindSchema.parse(payment.kind), payment.seats),
    periodFrom: payment.periodFrom,
    periodTo: payment.periodTo,
    seats: payment.seats,
    taxableAmount,
    taxes:
      placeOfSupply === seller.stateCode
        ? [
            { label: `CGST @ ${half}%`, amount: cgstAmount },
            { label: `SGST @ ${half}%`, amount: sgstAmount },
          ]
        : [{ label: `IGST @ ${formatPercent(gstRate)}%`, amount: igstAmount }],
    totalAmount: payment.amount,
    modeLabel: SUBSCRIPTION_PAYMENT_MODES[subscriptionPaymentModeSchema.parse(payment.mode)],
    reference: payment.reference,
    cancelledOn: cancelled && payment.cancelledAt ? indiaToday(payment.cancelledAt) : null,
  };
}

async function loadReceipt(
  db: Db,
  target: ReceiptTarget,
): Promise<{ payment: PaymentRow; company: CompanyRow }> {
  const [row] = await db.transaction(
    (tx) =>
      tx
        .select({
          payment: subscriptionPayments,
          company: {
            name: companies.name,
            gstin: companies.gstin,
            address: companies.address,
            city: companies.city,
            stateCode: companies.stateCode,
            pincode: companies.pincode,
            phone: companies.phone,
            email: companies.email,
          },
        })
        .from(subscriptionPayments)
        .innerJoin(companies, eq(companies.id, subscriptionPayments.companyId))
        .where(
          and(
            eq(subscriptionPayments.id, target.paymentId),
            eq(subscriptionPayments.companyId, target.companyId),
          ),
        ),
    { accessMode: 'read only' },
  );
  if (!row) throw new AppError('not_found', NOT_FOUND);
  return row;
}

/** The tax invoice (or old receipt) of `paymentId`, of organization `companyId`, as a PDF. */
export async function renderSubscriptionReceiptPdf(
  app: Pick<FastifyInstance, 'db' | 'pdf'>,
  target: ReceiptTarget,
): Promise<PrintedPdf> {
  const { payment, company } = await loadReceipt(app.db, target);
  const invoice = toPrintableInvoice(payment);
  const page =
    invoice === null
      ? renderReceiptHtml(toPrintableReceipt(payment, company))
      : renderInvoiceHtml(invoice);
  const bytes = await app.pdf.render(page, {
    footerText: `${invoice === null ? TITLE : INVOICE_TITLE} ${payment.number}`,
  });
  return { fileName: `${payment.number}.pdf`, bytes };
}
