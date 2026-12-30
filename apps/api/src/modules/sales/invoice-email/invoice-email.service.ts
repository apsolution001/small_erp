/**
 * Emailing a sales invoice or a payment reminder (contract `sales/invoice-email.ts`):
 * - only a POSTED invoice of the session's company; another company's invoice is "not found" (404);
 * - a reminder only while the invoice is overdue (invoice-overdue.ts);
 * - queues a row and its audit row in one transaction; the worker sends it (jobs/
 *   send-invoice-emails.job.ts), so a slow mail server never holds the user up;
 * - the same invoice to the same address is refused while one is still waiting (double click).
 *   After it was sent or failed it can be sent again.
 */
import {
  indiaToday,
  type InvoiceEmail,
  type InvoiceEmailDefaults,
  type InvoiceEmailKind,
} from '@erp/shared';
import { writeAudit } from '../../../core/audit/audit.js';
import { AppError } from '../../../core/http/app-error.js';
import type { ListPage } from '../../../core/list/list-page.js';
import type { ServiceContext } from '../../../core/tenant/request-scope.js';
import { withTenant, type TenantTx } from '../../../core/tenant/with-tenant.js';
import { findInvoice, type InvoiceHeaderRow } from '../sales-invoice/sales-invoice.repo.js';
import {
  findCustomerEmail,
  findInvoiceEmail,
  insertInvoiceEmail,
  listInvoiceEmails,
  type InvoiceEmailListQuery,
  type InvoiceEmailLogRow,
} from './invoice-email.repo.js';
import { overdueBalance } from './invoice-overdue.js';

const NOT_FOUND = 'This sales invoice was not found. It may have been deleted.';
const NOT_POSTED: Readonly<Record<string, string>> = {
  DRAFT: 'Post the invoice first. A draft cannot be emailed.',
  CANCELLED: 'This invoice is cancelled, so it cannot be emailed.',
};

const NOT_OVERDUE = 'This invoice is not overdue, so no payment reminder is needed.';
const AUDIT_ACTIONS = {
  INVOICE: 'sales.invoice.email',
  REMINDER: 'sales.invoice.reminder',
} as const satisfies Record<InvoiceEmailKind, string>;
const SUBJECTS = {
  INVOICE: 'This invoice',
  REMINDER: 'A reminder of this invoice',
} as const satisfies Record<InvoiceEmailKind, string>;

async function postedInvoice(t: TenantTx, id: string): Promise<InvoiceHeaderRow> {
  const invoice = await findInvoice(t, id);
  if (!invoice) throw new AppError('not_found', NOT_FOUND);
  if (invoice.status !== 'POSTED') throw new AppError('not_allowed', NOT_POSTED[invoice.status]);
  return invoice;
}

function toInvoiceEmail(row: InvoiceEmailLogRow): InvoiceEmail {
  // Only a posted invoice is emailed, and a posted invoice keeps its number when cancelled.
  if (row.invoiceNumber === null) throw new Error(`Emailed invoice ${row.invoiceId} has no number`);
  return {
    id: row.id,
    kind: row.kind,
    invoice: { id: row.invoiceId, number: row.invoiceNumber },
    customerName: row.customerName,
    toEmail: row.toEmail,
    status: row.status,
    failure: row.failure,
    sentBy: row.sentBy,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt?.toISOString() ?? null,
  };
}

/** The address the Send email form starts with. */
export function getInvoiceEmailDefaults(
  ctx: ServiceContext,
  invoiceId: string,
): Promise<InvoiceEmailDefaults> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const invoice = await postedInvoice(t, invoiceId);
    return { toEmail: await findCustomerEmail(t, invoice.customerId) };
  });
}

/** Queues the invoice, or a reminder of it, for `toEmail`. */
export function sendInvoiceEmail(
  ctx: ServiceContext,
  invoiceId: string,
  { toEmail, kind }: { toEmail: string; kind: InvoiceEmailKind },
): Promise<InvoiceEmail> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const invoice = await postedInvoice(t, invoiceId);
    if (kind === 'REMINDER' && overdueBalance(invoice, indiaToday(new Date())) === null) {
      throw new AppError('not_allowed', NOT_OVERDUE);
    }
    const id = await insertInvoiceEmail(t, {
      salesInvoiceId: invoice.id,
      kind,
      toEmail,
      userId: ctx.scope.userId,
    });
    if (id === null) {
      throw new AppError(
        'not_allowed',
        `${SUBJECTS[kind]} is already waiting to be sent to ${toEmail}. See Sent emails.`,
      );
    }
    await writeAudit(t.tx, ctx.scope, {
      action: AUDIT_ACTIONS[kind],
      entityType: 'salesInvoice',
      entityId: invoice.id,
      changes: { number: invoice.number, toEmail },
    });
    const queued = await findInvoiceEmail(t, id);
    if (!queued) throw new Error(`Invoice email ${id} was not found after it was queued`);
    return toInvoiceEmail(queued);
  });
}

/** One page of the company's log. */
export function listInvoiceEmailPage(
  ctx: ServiceContext,
  query: InvoiceEmailListQuery,
): Promise<ListPage<InvoiceEmail>> {
  return withTenant(ctx.db, ctx.scope.companyId, async (t) => {
    const page = await listInvoiceEmails(t, query);
    return { ...page, items: page.items.map(toInvoiceEmail) };
  });
}
