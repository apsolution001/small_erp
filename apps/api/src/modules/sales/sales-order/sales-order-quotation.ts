/**
 * The quotation link of a sales order (contract `sales/sales-order.ts`):
 * - the quotation is optional; when chosen it must be a SENT quotation of the company for the
 *   SAME customer (a draft quotation has no number yet and is "not found"; a cancelled one is
 *   refused);
 * - each line may name a line of that quotation (`quotationLineId`), which must be on the chosen
 *   quotation and for the same item; a line may also be added that is not on the quotation;
 * - a `quotationLineId` without a quotation is refused.
 *
 * The quotation is read under `FOR SHARE` (`lockQuotationForOrder`) at every save AND again at
 * post, so a quotation cancelled at the same moment either waits for the order or is seen as
 * cancelled. A SENT quotation's lines never change, so line checks are not repeated at post.
 */
import { QUOTATION_STATUSES, quotationStatusSchema } from '@erp/shared';
import { AppError, type FieldIssue } from '../../../core/http/app-error.js';
import type { TenantTx } from '../../../core/tenant/with-tenant.js';
import {
  findQuotationLineItems,
  lockQuotationForOrder,
  type QuotationForOrder,
} from './sales-order.repo.js';

/** The parts of a draft save the quotation rules look at. */
export interface QuotationLinkInput {
  customerId: string;
  quotationId: string | null;
  lines: readonly { itemId: string; quotationLineId: string | null }[];
}

function statusLabel(status: string): string {
  const parsed = quotationStatusSchema.safeParse(status);
  return (parsed.success ? QUOTATION_STATUSES[parsed.data] : status).toLowerCase();
}

/**
 * Why `quotation` can't be the source of an order for `customerId`, or null when it can. Shared by
 * the save (field error) and the post (409).
 */
function quotationRefusal(quotation: QuotationForOrder, customerId: string): FieldIssue | null {
  const number = quotation.number ?? 'This quotation';
  if (quotation.customerId !== customerId) {
    return {
      path: 'quotationId',
      code: 'customer_mismatch',
      message: `Quotation ${number} is for ${quotation.customerName}. Choose a quotation of this customer.`,
    };
  }
  if (quotation.status !== 'SENT') {
    return {
      path: 'quotationId',
      code: 'quotation_not_sent',
      message: `Quotation ${number} is ${statusLabel(quotation.status)}. Only a sent quotation can become a sales order.`,
    };
  }
  return null;
}

function linesWithoutQuotation(input: QuotationLinkInput): FieldIssue[] {
  const issues: FieldIssue[] = [];
  input.lines.forEach((line, index) => {
    if (line.quotationLineId !== null) {
      issues.push({
        path: `lines.${String(index)}.quotationLineId`,
        code: 'quotation_required',
        message: 'Choose the quotation first, or clear the quotation line.',
      });
    }
  });
  return issues;
}

async function lineIssues(
  t: TenantTx,
  quotation: QuotationForOrder,
  input: QuotationLinkInput,
): Promise<FieldIssue[]> {
  if (!input.lines.some((line) => line.quotationLineId !== null)) return [];
  const quotationLines = await findQuotationLineItems(t, quotation.id);
  const issues: FieldIssue[] = [];
  input.lines.forEach((line, index) => {
    if (line.quotationLineId === null) return;
    const path = `lines.${String(index)}`;
    const quoted = quotationLines.get(line.quotationLineId);
    if (!quoted) {
      issues.push({
        path: `${path}.quotationLineId`,
        code: 'reference_not_found',
        message: `This line is not on quotation ${quotation.number ?? ''}. Choose one of its lines.`,
      });
    } else if (quoted.itemId !== line.itemId) {
      issues.push({
        path: `${path}.itemId`,
        code: 'item_mismatch',
        message: `The quotation line is for ${quoted.itemCode}. Use the same item.`,
      });
    }
  });
  return issues;
}

/**
 * The quotation rules of a draft save, as field issues (the quotation stays locked `FOR SHARE`
 * until the save's transaction ends).
 */
export async function quotationLinkIssues(
  t: TenantTx,
  input: QuotationLinkInput,
): Promise<FieldIssue[]> {
  if (input.quotationId === null) return linesWithoutQuotation(input);
  const quotation = await lockQuotationForOrder(t, input.quotationId);
  if (quotation?.number == null) {
    return [
      {
        path: 'quotationId',
        code: 'reference_not_found',
        message: 'Quotation not found. Choose a sent quotation from the list.',
      },
    ];
  }
  const refusal = quotationRefusal(quotation, input.customerId);
  if (refusal) return [refusal];
  return lineIssues(t, quotation, input);
}

/**
 * Post: the order's quotation must still be SENT (it may have been cancelled after the draft was
 * saved). Locks it `FOR SHARE` until the post commits.
 *
 * @throws AppError `not_allowed` (409) naming the way out (edit the draft, remove the quotation).
 */
export async function requireQuotationOpenToPost(
  t: TenantTx,
  quotationId: string | null,
  customerId: string,
): Promise<void> {
  if (quotationId === null) return;
  const quotation = await lockQuotationForOrder(t, quotationId);
  // The foreign key + same-company save check make a missing quotation a data-integrity fault.
  if (!quotation) throw new Error(`Quotation ${quotationId} of a sales order is missing`);
  const refusal = quotationRefusal(quotation, customerId);
  if (refusal) {
    throw new AppError(
      'not_allowed',
      `${refusal.message} Edit the draft and remove the quotation, or choose another one.`,
      { paths: ['quotationId'] },
    );
  }
}
