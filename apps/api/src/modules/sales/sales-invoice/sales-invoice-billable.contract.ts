/**
 * Contract of the two read endpoints the invoice form needs to pick challans and prefill lines
 * (the shared `sales/sales-invoice.ts` contract has none, and the challan contract only offers
 * `/returnable`, which counts returns, not invoices):
 *
 *   GET /api/sales/invoices/challan-options?customerId&q   posted challans of the customer with
 *                                                          something left to invoice (dropdown)
 *   GET /api/sales/invoices/billable/:deliveryChallanId     one posted challan's lines with the qty
 *                                                          left to invoice and a suggested price
 *
 * The web app parses the same shapes (`apps/web/.../sales-invoice/sales-invoice-billable.ts`).
 * Owner of `packages/shared`: move these schemas into `sales/sales-invoice.ts` and import them on
 * both sides (reported with this feature; this file was kept inside the feature folder because the
 * shared package was out of this change's scope).
 */
import {
  documentItemRefSchema,
  optionsQuerySchema,
  postedDocumentRefSchema,
  salesCustomerRefSchema,
} from '@erp/shared';
import { z } from 'zod';

export const salesInvoiceChallanOptionsQuerySchema = optionsQuerySchema.extend({
  customerId: z.uuid('Choose a customer.'),
});

export const salesInvoiceBillableLineSchema = z.object({
  deliveryChallanLineId: z.uuid(),
  item: documentItemRefSchema,
  /** Delivered on the challan line. */
  deliveredQty: z.string(),
  /** On POSTED invoices (drafts and cancelled invoices do not count; returns never do). */
  invoicedQty: z.string(),
  /** delivered − invoiced, never below 0. */
  billableQty: z.string(),
  /** Suggested price: the sales order line's when the challan line has one, else the item's sale price. */
  rate: z.string(),
  discountPct: z.string(),
  gstRate: z.number(),
});

export const salesInvoiceBillableSchema = z.object({
  deliveryChallan: z.object({
    id: z.uuid(),
    number: z.string(),
    documentDate: z.iso.date(),
    customer: salesCustomerRefSchema,
    salesOrder: postedDocumentRefSchema.nullable(),
  }),
  lines: z.array(salesInvoiceBillableLineSchema),
});
export type SalesInvoiceBillable = z.infer<typeof salesInvoiceBillableSchema>;
