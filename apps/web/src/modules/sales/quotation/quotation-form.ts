/**
 * Quotation form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed (text); the backend validates (`quotationInputSchema`).
 * Only two shapes change on the way: an empty payment term or lead (`''` from the
 * combobox) is sent as `null` (the contract's "none"), and saved numbers come back as the text the
 * form edits.
 */
import type { Quotation, QuotationInput } from '@erp/shared';
import { LINE_FIELDS, type PricedLineValues } from '@/components/document/document-lines';

export interface QuotationFormValues {
  customerId: string;
  documentDate: string;
  validUntil: string;
  paymentTermId: string;
  leadId: string;
  notes: string;
  lines: PricedLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const QUOTATION_HEADER_FIELDS = [
  'customerId',
  'documentDate',
  'validUntil',
  'paymentTermId',
  'leadId',
  'notes',
] as const;

export const QUOTATION_LINE_FIELDS = LINE_FIELDS.priced;

/** What a new quotation opened from a CRM lead starts with. */
export interface QuotationLeadPrefill {
  readonly leadId: string;
  readonly customerId: string;
  /** The customer's default payment term; `null` when none (or not readable). */
  readonly paymentTermId: string | null;
}

/** A new quotation: dated `today`, one empty line, and the lead's values when opened from one. */
export function emptyQuotationValues(
  today: string,
  newLine: () => PricedLineValues,
  from: QuotationLeadPrefill | null = null,
): QuotationFormValues {
  return {
    customerId: from?.customerId ?? '',
    documentDate: today,
    validUntil: '',
    paymentTermId: from?.paymentTermId ?? '',
    leadId: from?.leadId ?? '',
    notes: '',
    lines: [newLine()],
  };
}

/** A saved quotation as form values (edit). */
export function toQuotationFormValues(quotation: Quotation): QuotationFormValues {
  return {
    customerId: quotation.customer.id,
    documentDate: quotation.documentDate,
    validUntil: quotation.validUntil ?? '',
    paymentTermId: quotation.paymentTerm?.id ?? '',
    leadId: quotation.lead?.id ?? '',
    notes: quotation.notes ?? '',
    lines: quotation.lines.map((line) => ({
      itemId: line.item.id,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: String(line.gstRate),
    })),
  };
}

/** The body of `POST` / `PATCH /sales/quotations` (PATCH sends the full input). */
export function toQuotationInput(values: QuotationFormValues): QuotationInput {
  return {
    customerId: values.customerId,
    documentDate: values.documentDate,
    validUntil: values.validUntil,
    paymentTermId: values.paymentTermId === '' ? null : values.paymentTermId,
    leadId: values.leadId === '' ? null : values.leadId,
    notes: values.notes,
    lines: values.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      rate: line.rate,
      discountPct: line.discountPct,
      gstRate: line.gstRate,
    })),
  };
}
