/**
 * Sales posting settings of the company (owner, 2026-12-23), one switch per document:
 *
 * - `true` (default): Save draft → Post. The number is given when the document is posted.
 * - `false`: saving posts the document at once (quotation SENT, sales order CONFIRMED) with its
 *   number, in the same transaction. The user needs only the create / edit permission. A posted
 *   document can then still be edited until another document refers to it (`editable`).
 *
 * Changing a switch never changes saved documents: an older draft is posted by its next save or
 * by Post.
 *
 * `PUT /api/settings/company/sales-posting` (`masters.company.edit`), full input, answers the saved
 * settings. Every signed-in user reads them from the session (`company.salesPosting`).
 */
import { z } from 'zod';

export const salesPostingSchema = z.object({
  quotationPostingRequired: z.boolean(),
  salesOrderPostingRequired: z.boolean(),
});
export type SalesPosting = z.infer<typeof salesPostingSchema>;

export const DEFAULT_SALES_POSTING: SalesPosting = {
  quotationPostingRequired: true,
  salesOrderPostingRequired: true,
};
