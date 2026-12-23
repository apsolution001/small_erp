/**
 * Purchase posting settings of the company (owner, 2026-12-23), one switch per document; the same
 * idea as `sales-posting.ts`:
 *
 * - `true` (default): Save draft → Post. The number is given when the document is posted.
 * - `false`: saving posts the document at once with its number, in the same transaction (a goods
 *   receipt adds its stock, a purchase return takes it out). The user needs only the create / edit
 *   permission.
 *
 * After posting: a purchase order (it moves no stock) can still be edited until a goods receipt or
 * purchase bill refers to it (`editable`). Goods receipts, bills and returns are never edited once
 * posted, whatever the setting: cancel and create a new one.
 *
 * Changing a switch never changes saved documents: an older draft is posted by its next save or
 * by Post.
 *
 * `PUT /api/settings/company/purchase-posting` (`masters.company.edit`), full input, answers the
 * saved settings. Every signed-in user reads them from the session (`company.purchasePosting`).
 */
import { z } from 'zod';

export const purchasePostingSchema = z.object({
  purchaseOrderPostingRequired: z.boolean(),
  goodsReceiptPostingRequired: z.boolean(),
  purchaseBillPostingRequired: z.boolean(),
  purchaseReturnPostingRequired: z.boolean(),
});
export type PurchasePosting = z.infer<typeof purchasePostingSchema>;

export const DEFAULT_PURCHASE_POSTING: PurchasePosting = {
  purchaseOrderPostingRequired: true,
  goodsReceiptPostingRequired: true,
  purchaseBillPostingRequired: true,
  purchaseReturnPostingRequired: true,
};
