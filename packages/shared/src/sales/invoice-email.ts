/**
 * Emailing a sales invoice or a payment reminder to the customer, and the log of those emails
 * (owner-approved 2026-12-30).
 *
 * - Sent by a user with the Send email or Send reminder button, never by itself. Only a POSTED
 *   invoice can be sent, and a reminder only while it is overdue (`isInvoiceOverdue`).
 * - Goes to the customer's saved email address; the user may type another one for this email. The
 *   customer's record is not changed.
 * - The tax invoice PDF is attached. The email leaves from the background worker, so an answer of
 *   the API means "waiting to be sent"; the log shows what became of it.
 *
 *   GET  /api/sales/invoices/:id/email   → InvoiceEmailDefaults   sales.invoice.print
 *   POST /api/sales/invoices/:id/email   InvoiceEmailInput → 201 InvoiceEmail   sales.invoice.print
 *   GET  /api/sales/invoice-emails       the log, newest first    sales.invoice.view
 */
import { z } from 'zod';
import { emailSchema } from '../auth/auth.js';
import { documentListQuerySchema } from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { postedDocumentRefSchema } from './sales-common.js';

/** What is sent → label. */
export const INVOICE_EMAIL_KINDS = { INVOICE: 'Invoice', REMINDER: 'Payment reminder' } as const;
export type InvoiceEmailKind = keyof typeof INVOICE_EMAIL_KINDS;
export const invoiceEmailKindSchema = z.enum(['INVOICE', 'REMINDER']);

/** Status of an email → label. */
export const INVOICE_EMAIL_STATUSES = {
  PENDING: 'Waiting',
  SENT: 'Sent',
  FAILED: 'Failed',
} as const;
export type InvoiceEmailStatus = keyof typeof INVOICE_EMAIL_STATUSES;
export const invoiceEmailStatusSchema = z.enum(['PENDING', 'SENT', 'FAILED']);

/** Why an email was given up → what the user reads. */
export const INVOICE_EMAIL_FAILURES = {
  REFUSED: 'The email was refused. Check the email address and send it again.',
  GAVE_UP: 'The email could not be sent after several tries. Send it again.',
  NOT_POSTED: 'Not sent: the invoice was cancelled first.',
  NOT_OVERDUE: 'Not sent: the invoice was paid first.',
} as const;
export type InvoiceEmailFailure = keyof typeof INVOICE_EMAIL_FAILURES;
export const invoiceEmailFailureSchema = z.enum([
  'REFUSED',
  'GAVE_UP',
  'NOT_POSTED',
  'NOT_OVERDUE',
]);

/**
 * A posted invoice with money still to come after its due date, as in the Outstanding report: an
 * invoice without a due date is due on its own date. `today` is the date in India.
 */
export function isInvoiceOverdue(
  invoice: {
    status: string;
    documentDate: string;
    dueDate: string | null;
    balance: string;
  },
  today: string,
): boolean {
  return (
    invoice.status === 'POSTED' &&
    Number(invoice.balance) > 0 &&
    (invoice.dueDate ?? invoice.documentDate) < today
  );
}

export const invoiceEmailInputSchema = z.object({
  toEmail: emailSchema,
  kind: invoiceEmailKindSchema.default('INVOICE'),
});
export type InvoiceEmailInput = z.input<typeof invoiceEmailInputSchema>;

/** What the Send email form starts with. */
export const invoiceEmailDefaultsSchema = z.object({
  /** The customer's saved email address; null when there is none. */
  toEmail: z.string().nullable(),
});
export type InvoiceEmailDefaults = z.infer<typeof invoiceEmailDefaultsSchema>;

export const invoiceEmailSchema = z.object({
  id: z.uuid(),
  kind: invoiceEmailKindSchema,
  invoice: postedDocumentRefSchema,
  customerName: z.string(),
  toEmail: z.string(),
  status: invoiceEmailStatusSchema,
  /** Set only on a FAILED email. */
  failure: invoiceEmailFailureSchema.nullable(),
  /** The user who sent it. */
  sentBy: z.string(),
  /** When the user sent it. */
  createdAt: z.iso.datetime(),
  /** When the mail server accepted it. */
  sentAt: z.iso.datetime().nullable(),
});
export type InvoiceEmail = z.infer<typeof invoiceEmailSchema>;

/** The search looks at the invoice number, the customer and the email address. */
export const invoiceEmailListQuerySchema = documentListQuerySchema(['createdAt']).extend({
  status: invoiceEmailStatusSchema.optional(),
  kind: invoiceEmailKindSchema.optional(),
});
export const invoiceEmailListResponseSchema = listResponseSchema(invoiceEmailSchema);
