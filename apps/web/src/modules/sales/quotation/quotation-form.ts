/**
 * Quotation form values ⇄ API input. Pure, unit-tested.
 *
 * The form holds what the user typed (text); the backend validates (`quotationInputSchema`).
 * Only two shapes change on the way: an empty payment term or opportunity (`''` from the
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
  opportunityId: string;
  notes: string;
  lines: PricedLineValues[];
}

/** Header fields (server error targets); lines are mapped by `documentFormErrors`. */
export const QUOTATION_HEADER_FIELDS = [
  'customerId',
  'documentDate',
  'validUntil',
  'paymentTermId',
  'opportunityId',
  'notes',
] as const;

export const QUOTATION_LINE_FIELDS = LINE_FIELDS.priced;

/** A new quotation: dated `today`, one empty line. */
export function emptyQuotationValues(
  today: string,
  newLine: () => PricedLineValues,
): QuotationFormValues {
  return {
    customerId: '',
    documentDate: today,
    validUntil: '',
    paymentTermId: '',
    opportunityId: '',
    notes: '',
    lines: [newLine()],
  };
}

/** A saved draft as form values (edit). */
export function toQuotationFormValues(quotation: Quotation): QuotationFormValues {
  return {
    customerId: quotation.customer.id,
    documentDate: quotation.documentDate,
    validUntil: quotation.validUntil ?? '',
    paymentTermId: quotation.paymentTerm?.id ?? '',
    opportunityId: quotation.opportunity?.id ?? '',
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
    opportunityId: values.opportunityId === '' ? null : values.opportunityId,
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
