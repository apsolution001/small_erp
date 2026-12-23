/**
 * Quotation contract (owner-approved 2026-12-11). Optional first step of a sale; never moves stock.
 *
 * - Customer required (a lead is converted to a customer first); payment term prefilled from the
 *   customer; optional valid-until date; optional CRM lead (deal) of the SAME customer. A save
 *   that newly links a lead moves that lead forward to the company's quotation stage
 *   (`crm/lead-stages.ts`); posting, cancelling or deleting never changes the lead's stage.
 * - Priced lines in the item's main or second unit (`lineQuantitiesSchema`): rate per that unit,
 *   prefilled from the item's sale price on the web (editable), discount %, GST % from the item. The API always recomputes every amount.
 * - Life cycle: DRAFT → SENT (on post: number `QUO-MMYY-NNNN`) → CANCELLED. When the company does
 *   not require posting (`settings/sales-posting.ts`), a save answers a SENT quotation, which stays
 *   `editable` until a sales order refers to it.
 * - One quotation, one sales order: a quotation with a sales order that is not cancelled (a draft
 *   counts) can't be used for another one. Cancelling or deleting that order frees it.
 *
 * Routes under `/api/sales/quotations`: list, `GET /export`, `GET /:id`, `POST` (DRAFT; SENT when
 * posting is not required), `PATCH /:id` (while `editable`, full input), `DELETE /:id` (DRAFT
 * only), `POST /:id/post`, `POST /:id/cancel`.
 */
import { z } from 'zod';
import {
  documentItemRefSchema,
  documentListQuerySchema,
  documentMetaSchema,
  documentNotesSchema,
  documentTotalsSchema,
  lineQuantitiesSchema,
  linesSchema,
  nameRefSchema,
  optionalDateSchema,
  pricedLineAmountsSchema,
  pricedLineInputSchema,
  requiredDateSchema,
} from '../core/documents.js';
import { listResponseSchema } from '../core/list.js';
import { salesCustomerRefSchema } from './sales-common.js';

export const QUOTATION_STATUSES = {
  DRAFT: 'Draft',
  SENT: 'Sent',
  CANCELLED: 'Cancelled',
} as const;
export const quotationStatusSchema = z.enum(['DRAFT', 'SENT', 'CANCELLED']);

export const quotationInputSchema = z.object({
  customerId: z.uuid('Choose a customer.'),
  documentDate: requiredDateSchema,
  validUntil: optionalDateSchema,
  /** Prefilled from the customer; changeable. */
  paymentTermId: z.uuid().nullable().prefault(null),
  /** The CRM lead (deal) this quotation is for; optional. */
  leadId: z.uuid().nullable().prefault(null),
  notes: documentNotesSchema,
  lines: linesSchema(pricedLineInputSchema),
});
export type QuotationInput = z.input<typeof quotationInputSchema>;

export const quotationLineSchema = pricedLineAmountsSchema.extend({
  id: z.uuid(),
  lineNo: z.int(),
  item: documentItemRefSchema,
  ...lineQuantitiesSchema.shape,
});

export const quotationSchema = documentMetaSchema.extend({
  status: quotationStatusSchema,
  customer: salesCustomerRefSchema,
  validUntil: z.iso.date().nullable(),
  paymentTerm: nameRefSchema.nullable(),
  lead: z.object({ id: z.uuid(), title: z.string().nullable(), personName: z.string() }).nullable(),
  ...documentTotalsSchema.shape,
  lines: z.array(quotationLineSchema),
  /** Its sales order that is not cancelled (a draft has no number); null: free for a new order. */
  salesOrder: z.object({ id: z.uuid(), number: z.string().nullable() }).nullable(),
  /** `PATCH /:id` is allowed in its present state (the edit permission is checked separately). */
  editable: z.boolean(),
});
export type Quotation = z.infer<typeof quotationSchema>;

/** List rows carry the header and totals only (no lines). */
export const quotationRowSchema = quotationSchema.omit({
  lines: true,
  salesOrder: true,
  editable: true,
});
export const quotationListQuerySchema = documentListQuerySchema([
  'number',
  'documentDate',
  'grandTotal',
]).extend({
  status: quotationStatusSchema.optional(),
  customerId: z.uuid().optional(),
  /** The quotations of one CRM lead (the lead's View page). */
  leadId: z.uuid().optional(),
  /** `true`: only SENT quotations without a sales order (the sales order form's dropdown). */
  availableForOrder: z.literal('true').optional(),
});
export const quotationListResponseSchema = listResponseSchema(quotationRowSchema);
