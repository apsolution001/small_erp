/**
 * Stored subscription payments → the shared `SubscriptionPayment` answer, and the newest payments
 * of one organization. Used by the payments feature (list, record, cancel) and the organization
 * detail page.
 */
import {
  subscriptionPaymentKindSchema,
  subscriptionPaymentModeSchema,
  subscriptionPaymentSourceSchema,
  subscriptionPaymentStatusSchema,
  type SubscriptionPayment,
} from '@erp/shared';
import { desc, eq } from 'drizzle-orm';
import { storedGstAmount } from '../../../core/billing/invoice-parties.js';
import type { Db, Tx } from '../../../db/client.js';
import { subscriptionPayments } from '../../../db/schema/index.js';

export type PaymentRow = typeof subscriptionPayments.$inferSelect;

/** The shared contract answer of one stored payment (stored text values are checked). */
export function toSubscriptionPayment(row: PaymentRow): SubscriptionPayment {
  return {
    id: row.id,
    number: row.number,
    kind: subscriptionPaymentKindSchema.parse(row.kind),
    seats: row.seats,
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
    amount: row.amount,
    taxableAmount: row.taxableAmount,
    gstAmount: storedGstAmount(row),
    receivedOn: row.receivedOn,
    mode: subscriptionPaymentModeSchema.parse(row.mode),
    reference: row.reference,
    note: row.note,
    source: subscriptionPaymentSourceSchema.parse(row.source),
    status: subscriptionPaymentStatusSchema.parse(row.status),
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The newest payments of one organization (received date, then entry time). */
export async function findRecentPayments(
  q: Db | Tx,
  companyId: string,
  limit: number,
): Promise<SubscriptionPayment[]> {
  const rows = await q
    .select()
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.companyId, companyId))
    .orderBy(desc(subscriptionPayments.receivedOn), desc(subscriptionPayments.createdAt))
    .limit(limit);
  return rows.map(toSubscriptionPayment);
}
