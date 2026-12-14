/**
 * Guards other modules call so their changes can't break what receipts settled (mirrors
 * `payment-guards.ts`). Both run inside the caller's tenant transaction, AFTER the caller has
 * locked its own row (`FOR UPDATE`); receipt posting locks the same rows, so the two never
 * interleave:
 *
 * - `assertInvoiceHasNoReceipts` — Sales invoice cancel: blocked while any receipt that is not
 *   cancelled (a draft or posted one) allocates to the invoice. Cancel or edit those receipts first.
 * - `assertCustomerOpeningBalanceCovered` — Customer edit: the opening balance may not drop below
 *   what posted receipts already settled of it, nor be dated after the first of those receipts.
 */
import { paiseToMoney, toPaise } from '@erp/shared';
import { and, asc, eq, inArray, min, sql } from 'drizzle-orm';
import { AppError, fieldErrors, type FieldIssue } from '../../../core/http/app-error.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import { receiptAllocations, receipts } from '../../../db/schema/index.js';
import { formatDisplayDate } from '../accounts-dates.js';

/** At most this many receipt numbers are named in a refusal (the rest are counted). */
const NAMED_RECEIPTS = 5;

/** Receipts (draft or posted) that allocate to the invoice, oldest first. */
async function receiptsOnInvoice(
  t: TenantTx,
  invoiceId: string,
): Promise<{ number: string | null; status: string }[]> {
  return t.tx
    .selectDistinct({
      id: receipts.id,
      number: receipts.number,
      status: receipts.status,
      documentDate: receipts.documentDate,
    })
    .from(receiptAllocations)
    .innerJoin(
      receipts,
      and(eq(receipts.id, receiptAllocations.receiptId), eq(receipts.companyId, t.companyId)),
    )
    .where(
      and(
        eq(receiptAllocations.companyId, t.companyId),
        eq(receiptAllocations.salesInvoiceId, invoiceId),
        inArray(receipts.status, ['DRAFT', 'POSTED']),
      ),
    )
    .orderBy(asc(receipts.documentDate), asc(receipts.id));
}

export async function assertInvoiceHasNoReceipts(t: TenantTx, invoiceId: string): Promise<void> {
  const found = await receiptsOnInvoice(t, invoiceId);
  if (found.length === 0) return;
  const names = found
    .slice(0, NAMED_RECEIPTS)
    .map((receipt) => receipt.number ?? 'a draft receipt');
  const more = found.length - names.length;
  const list = more > 0 ? `${names.join(', ')} and ${String(more)} more` : names.join(', ');
  throw new AppError(
    'not_allowed',
    `This invoice can't be cancelled: receipt ${list} settles it. Cancel the receipt (or remove the invoice from the draft) first.`,
  );
}

/** What posted receipts settled of the customer's opening balance, and the first such date. */
export async function customerOpeningSettlement(
  t: TenantTx,
  customerId: string,
): Promise<{ settled: bigint; firstDate: string | null }> {
  const [row] = await t.tx
    .select({
      settled: sql<string>`coalesce(sum(${receiptAllocations.amount}), 0)::numeric(15,2)::text`,
      firstDate: min(receipts.documentDate),
    })
    .from(receiptAllocations)
    .innerJoin(
      receipts,
      and(eq(receipts.id, receiptAllocations.receiptId), eq(receipts.companyId, t.companyId)),
    )
    .where(
      and(
        eq(receiptAllocations.companyId, t.companyId),
        eq(receiptAllocations.targetType, 'OPENING'),
        eq(receipts.customerId, customerId),
        eq(receipts.status, 'POSTED'),
      ),
    );
  return { settled: toPaise(row?.settled ?? '0'), firstDate: row?.firstDate ?? null };
}

export async function assertCustomerOpeningBalanceCovered(
  t: TenantTx,
  customerId: string,
  next: { openingBalance: string; openingBalanceDate: string | null },
): Promise<void> {
  const { settled, firstDate } = await customerOpeningSettlement(t, customerId);
  if (settled === 0n) return;
  const issues: FieldIssue[] = [];
  if (toPaise(next.openingBalance) < settled) {
    issues.push({
      path: 'openingBalance',
      code: 'below_settled',
      message: `Posted receipts already settled ${paiseToMoney(settled)} of the opening balance. It can't be less than that.`,
    });
  }
  if (
    firstDate !== null &&
    next.openingBalanceDate !== null &&
    next.openingBalanceDate > firstDate
  ) {
    issues.push({
      path: 'openingBalanceDate',
      code: 'after_receipt',
      message: `A receipt dated ${formatDisplayDate(firstDate)} settles this opening balance. Use that date or an earlier one.`,
    });
  }
  if (issues.length > 0) throw fieldErrors(issues);
}
