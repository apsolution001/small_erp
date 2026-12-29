/**
 * Subscription payment queries for the master admin (the API's own connection or a platform
 * transaction; `subscription_payments` has RLS enabled but not forced, so the owner reads every
 * organization's rows, always filtered here by the organization asked for).
 *
 * The table is cancel-only (trigger, migration 0035): this file only INSERTs and flips
 * POSTED → CANCELLED.
 */
import type { platformPaymentListQuerySchema, PlatformPaymentRow } from '@erp/shared';
import { and, asc, count, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { searchCondition } from '../../../core/list/list-page.js';
import type { Db, Tx } from '../../../db/client.js';
import { companies, subscriptionPayments } from '../../../db/schema/index.js';
import { toSubscriptionPayment, type PaymentRow } from '../platform-common/payment-rows.js';

type Queryable = Db | Tx;
type ListQuery = z.output<typeof platformPaymentListQuerySchema>;

/** One payment of the organization; undefined when it is not that organization's. */
export async function findPayment(
  q: Queryable,
  companyId: string,
  paymentId: string,
): Promise<PaymentRow | undefined> {
  const [row] = await q
    .select()
    .from(subscriptionPayments)
    .where(
      and(eq(subscriptionPayments.id, paymentId), eq(subscriptionPayments.companyId, companyId)),
    );
  return row;
}

/** The payment recorded for a Razorpay charge (`pay_…`), in any status; undefined when none. */
export async function findGatewayPayment(
  q: Queryable,
  gatewayPaymentId: string,
): Promise<PaymentRow | undefined> {
  const [row] = await q
    .select()
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.gatewayPaymentId, gatewayPaymentId));
  return row;
}

/** True when a charge of this Razorpay subscription (our row id) was recorded before, in any status. */
export async function hasGatewayCharge(q: Queryable, gatewayRowId: string): Promise<boolean> {
  const rows = await q
    .select({ id: subscriptionPayments.id })
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.gatewaySubscriptionId, gatewayRowId))
    .limit(1);
  return rows.length > 0;
}

/** The organization a payment belongs to; undefined for an unknown payment. */
export async function findPaymentCompanyId(
  q: Queryable,
  paymentId: string,
): Promise<string | undefined> {
  const [row] = await q
    .select({ companyId: subscriptionPayments.companyId })
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.id, paymentId));
  return row?.companyId;
}

export type NewPayment = Omit<
  typeof subscriptionPayments.$inferInsert,
  'id' | 'status' | 'cancelledAt' | 'cancelledBy' | 'cancelReason'
>;

export async function insertPayment(tx: Tx, values: NewPayment): Promise<PaymentRow> {
  const [row] = await tx
    .insert(subscriptionPayments)
    .values({ ...values, status: 'POSTED' })
    .returning();
  if (!row) throw new Error('Inserting a subscription payment returned no row');
  return row;
}

/** POSTED → CANCELLED; undefined when the payment was not POSTED any more. */
export async function cancelPaymentRow(
  tx: Tx,
  paymentId: string,
  cancel: { at: Date; by: string; reason: string },
): Promise<PaymentRow | undefined> {
  const [row] = await tx
    .update(subscriptionPayments)
    .set({
      status: 'CANCELLED',
      cancelledAt: cancel.at,
      cancelledBy: cancel.by,
      cancelReason: cancel.reason,
    })
    .where(and(eq(subscriptionPayments.id, paymentId), eq(subscriptionPayments.status, 'POSTED')))
    .returning();
  return row;
}

function listWhere(query: ListQuery, companyId: string | null): SQL | undefined {
  const p = subscriptionPayments;
  return and(
    companyId === null ? undefined : eq(p.companyId, companyId),
    searchCondition([p.number, p.reference, companies.name], query.q),
    query.status === undefined ? undefined : eq(p.status, query.status),
    query.mode === undefined ? undefined : eq(p.mode, query.mode),
    query.kind === undefined ? undefined : eq(p.kind, query.kind),
    query.dateFrom === undefined ? undefined : gte(p.receivedOn, query.dateFrom),
    query.dateTo === undefined ? undefined : lte(p.receivedOn, query.dateTo),
  );
}

function listOrder(query: ListQuery): SQL[] {
  const p = subscriptionPayments;
  const direction = query.dir === 'desc' ? desc : asc;
  switch (query.sort) {
    case 'number':
      return [direction(p.number), direction(p.id)];
    case 'amount':
      return [direction(p.amount), direction(p.receivedOn), direction(p.id)];
    case 'receivedOn':
      return [direction(p.receivedOn), direction(p.createdAt), direction(p.id)];
    case undefined:
      // Newest received first by default.
      return [desc(p.receivedOn), desc(p.createdAt), desc(p.id)];
  }
}

/** One page of payments: all organizations (`companyId` null) or one organization. */
export async function listPayments(
  db: Db,
  query: ListQuery,
  companyId: string | null,
): Promise<{ items: PlatformPaymentRow[]; total: number }> {
  const where = listWhere(query, companyId);
  const rows = await db
    .select({ payment: subscriptionPayments, companyName: companies.name })
    .from(subscriptionPayments)
    .innerJoin(companies, eq(companies.id, subscriptionPayments.companyId))
    .where(where)
    .orderBy(...listOrder(query))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize);
  const [counted] = await db
    .select({ n: count() })
    .from(subscriptionPayments)
    .innerJoin(companies, eq(companies.id, subscriptionPayments.companyId))
    .where(where);
  return {
    items: rows.map((row) => ({
      ...toSubscriptionPayment(row.payment),
      organization: { id: row.payment.companyId, name: row.companyName },
    })),
    total: counted?.n ?? 0,
  };
}
