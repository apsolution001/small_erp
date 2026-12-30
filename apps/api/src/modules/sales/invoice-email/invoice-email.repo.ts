/**
 * Queries of the invoice emails a company sends (`invoice_emails`): queue one, read one, list the
 * log. Every query runs in a `TenantTx` and ALSO filters by `t.companyId`. What the worker does with
 * a waiting email is `invoice-email-outbox.ts`.
 */
import {
  addDaysIso,
  type InvoiceEmailFailure,
  type InvoiceEmailKind,
  type InvoiceEmailStatus,
} from '@erp/shared';
import { and, count, desc, eq, asc, gte, lt, type SQL } from 'drizzle-orm';
import { listPage, searchCondition, type ListPage } from '../../../core/list/list-page.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { customers, invoiceEmails, salesInvoices, user } from '../../../db/schema/index.js';

export interface InvoiceEmailLogRow {
  id: string;
  kind: InvoiceEmailKind;
  invoiceId: string;
  invoiceNumber: string | null;
  customerName: string;
  toEmail: string;
  status: InvoiceEmailStatus;
  failure: InvoiceEmailFailure | null;
  sentBy: string;
  createdAt: Date;
  sentAt: Date | null;
}

/** Parsed `invoiceEmailListQuerySchema`. */
export interface InvoiceEmailListQuery {
  page: number;
  pageSize: number;
  q?: string | undefined;
  sort?: 'createdAt' | undefined;
  dir: 'asc' | 'desc';
  status?: InvoiceEmailStatus | undefined;
  kind?: InvoiceEmailKind | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

/** The customer's saved email address, or null without one. */
export async function findCustomerEmail(t: TenantTx, customerId: string): Promise<string | null> {
  const [row] = await t.tx
    .select({ email: customers.email })
    .from(customers)
    .where(and(eq(customers.companyId, t.companyId), eq(customers.id, customerId)));
  return row?.email ?? null;
}

/** Queues an email. Null when the same one is already waiting. */
export async function insertInvoiceEmail(
  t: TenantTx,
  values: { salesInvoiceId: string; kind: InvoiceEmailKind; toEmail: string; userId: string },
): Promise<string | null> {
  const [row] = await t.tx
    .insert(invoiceEmails)
    .values({
      companyId: t.companyId,
      salesInvoiceId: values.salesInvoiceId,
      kind: values.kind,
      toEmail: values.toEmail,
      createdBy: values.userId,
    })
    .onConflictDoNothing()
    .returning({ id: invoiceEmails.id });
  return row?.id ?? null;
}

function selectLog(t: TenantTx) {
  return t.tx
    .select({
      id: invoiceEmails.id,
      kind: invoiceEmails.kind,
      invoiceId: invoiceEmails.salesInvoiceId,
      invoiceNumber: salesInvoices.number,
      customerName: customers.name,
      toEmail: invoiceEmails.toEmail,
      status: invoiceEmails.status,
      failure: invoiceEmails.failure,
      sentBy: user.name,
      createdAt: invoiceEmails.createdAt,
      sentAt: invoiceEmails.sentAt,
    })
    .from(invoiceEmails)
    .innerJoin(salesInvoices, sameCompanyInvoice(t))
    .innerJoin(customers, sameCompanyCustomer(t))
    .innerJoin(user, and(eq(user.id, invoiceEmails.createdBy), eq(user.companyId, t.companyId)));
}

function sameCompanyInvoice(t: TenantTx): SQL | undefined {
  return and(
    eq(salesInvoices.id, invoiceEmails.salesInvoiceId),
    eq(salesInvoices.companyId, t.companyId),
  );
}

function sameCompanyCustomer(t: TenantTx): SQL | undefined {
  return and(eq(customers.id, salesInvoices.customerId), eq(customers.companyId, t.companyId));
}

/** Midnight in India at the start of a day. */
function startOfDay(date: string): Date {
  return new Date(`${date}T00:00:00+05:30`);
}

function logFilter(t: TenantTx, query: InvoiceEmailListQuery): SQL | undefined {
  return and(
    eq(invoiceEmails.companyId, t.companyId),
    query.status === undefined ? undefined : eq(invoiceEmails.status, query.status),
    query.kind === undefined ? undefined : eq(invoiceEmails.kind, query.kind),
    query.dateFrom === undefined
      ? undefined
      : gte(invoiceEmails.createdAt, startOfDay(query.dateFrom)),
    query.dateTo === undefined
      ? undefined
      : lt(invoiceEmails.createdAt, startOfDay(addDaysIso(query.dateTo, 1))),
    searchCondition([salesInvoices.number, customers.name, invoiceEmails.toEmail], query.q),
  );
}

export async function findInvoiceEmail(
  t: TenantTx,
  id: string,
): Promise<InvoiceEmailLogRow | null> {
  const [row] = await selectLog(t).where(
    and(eq(invoiceEmails.companyId, t.companyId), eq(invoiceEmails.id, id)),
  );
  return row ?? null;
}

/** One page of the log: newest first, unless the user sorts by date. */
export function listInvoiceEmails(
  t: TenantTx,
  query: InvoiceEmailListQuery,
): Promise<ListPage<InvoiceEmailLogRow>> {
  const where = logFilter(t, query);
  const direction = query.sort !== undefined && query.dir === 'asc' ? asc : desc;
  return listPage(query, {
    rows: (limit, offset) =>
      selectLog(t)
        .where(where)
        .orderBy(direction(invoiceEmails.createdAt), direction(invoiceEmails.id))
        .limit(limit)
        .offset(offset),
    // The search also matches the invoice and the customer, so the count runs over the same joins.
    count: async () => {
      const [row] = await t.tx
        .select({ total: count() })
        .from(invoiceEmails)
        .innerJoin(salesInvoices, sameCompanyInvoice(t))
        .innerJoin(customers, sameCompanyCustomer(t))
        .where(where);
      return row?.total ?? 0;
    },
  });
}
