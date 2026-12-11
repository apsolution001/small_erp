/**
 * Guards other modules call so their changes can't break what payments settled (Accounts,
 * 2026-12-11). Both run inside the caller's tenant transaction, AFTER the caller has locked its own
 * row (`FOR UPDATE`); payment posting locks the same rows, so the two never interleave:
 *
 * - `assertBillHasNoPayments` — Purchase bill cancel: blocked while any payment that is not
 *   cancelled (a draft or posted one) allocates to the bill. Cancel or edit those payments first.
 * - `assertOpeningBalanceCovered` — Supplier edit: the opening balance may not drop below what
 *   posted payments already settled of it, nor be dated after the first of those payments.
 */
import { paiseToMoney, toPaise } from '@erp/shared';
import { and, asc, eq, inArray, min, sql } from 'drizzle-orm';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { paymentAllocations, payments } from '../../../db/schema/index.js';
import { formatDisplayDate } from '../accounts-dates.js';

/** At most this many payment numbers are named in a refusal (the rest are counted). */
const NAMED_PAYMENTS = 5;

/** Payments (draft or posted) that allocate to the bill, oldest first. */
async function paymentsOnBill(
  t: TenantTx,
  billId: string,
): Promise<{ number: string | null; status: string }[]> {
  return t.tx
    .selectDistinct({
      id: payments.id,
      number: payments.number,
      status: payments.status,
      documentDate: payments.documentDate,
    })
    .from(paymentAllocations)
    .innerJoin(
      payments,
      and(eq(payments.id, paymentAllocations.paymentId), eq(payments.companyId, t.companyId)),
    )
    .where(
      and(
        eq(paymentAllocations.companyId, t.companyId),
        eq(paymentAllocations.purchaseBillId, billId),
        inArray(payments.status, ['DRAFT', 'POSTED']),
      ),
    )
    .orderBy(asc(payments.documentDate), asc(payments.id));
}

export async function assertBillHasNoPayments(t: TenantTx, billId: string): Promise<void> {
  const found = await paymentsOnBill(t, billId);
  if (found.length === 0) return;
  const names = found
    .slice(0, NAMED_PAYMENTS)
    .map((payment) => payment.number ?? 'a draft payment');
  const more = found.length - names.length;
  const list = more > 0 ? `${names.join(', ')} and ${String(more)} more` : names.join(', ');
  throw new AppError(
    'not_allowed',
    `This bill can't be cancelled: payment ${list} settles it. Cancel the payment (or remove the bill from the draft) first.`,
  );
}

/** What posted payments settled of the supplier's opening balance, and the first such date. */
export async function openingSettlement(
  t: TenantTx,
  supplierId: string,
): Promise<{ settled: bigint; firstDate: string | null }> {
  const [row] = await t.tx
    .select({
      settled: sql<string>`coalesce(sum(${paymentAllocations.amount}), 0)::numeric(15,2)::text`,
      firstDate: min(payments.documentDate),
    })
    .from(paymentAllocations)
    .innerJoin(
      payments,
      and(eq(payments.id, paymentAllocations.paymentId), eq(payments.companyId, t.companyId)),
    )
    .where(
      and(
        eq(paymentAllocations.companyId, t.companyId),
        eq(paymentAllocations.targetType, 'OPENING'),
        eq(payments.supplierId, supplierId),
        eq(payments.status, 'POSTED'),
      ),
    );
  return { settled: toPaise(row?.settled ?? '0'), firstDate: row?.firstDate ?? null };
}

export async function assertOpeningBalanceCovered(
  t: TenantTx,
  supplierId: string,
  next: { openingBalance: string; openingBalanceDate: string | null },
): Promise<void> {
  const { settled, firstDate } = await openingSettlement(t, supplierId);
  if (settled === 0n) return;
  const issues: FieldIssue[] = [];
  if (toPaise(next.openingBalance) < settled) {
    issues.push({
      path: 'openingBalance',
      code: 'below_settled',
      message: `Posted payments already settled ${paiseToMoney(settled)} of the opening balance. It can't be less than that.`,
    });
  }
  if (
    firstDate !== null &&
    next.openingBalanceDate !== null &&
    next.openingBalanceDate > firstDate
  ) {
    issues.push({
      path: 'openingBalanceDate',
      code: 'after_payment',
      message: `A payment dated ${formatDisplayDate(firstDate)} settles this opening balance. Use that date or an earlier one.`,
    });
  }
  if (issues.length > 0) throw fieldErrors(issues);
}
