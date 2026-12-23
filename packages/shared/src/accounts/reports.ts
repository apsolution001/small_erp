/**
 * Accounts reports (owner-approved 2026-12-11): party ledger only — no chart of accounts, journals,
 * trial balance or P&L. Ledger and outstanding are QUERIES over posted documents (no stored ledger).
 *
 * Party types: the reports serve both sides (`REPORT_PARTY_TYPES`): suppliers (purchase bills,
 * payments) and customers (sales invoices, receipts); each side's source queries live in the API.
 *
 * Sign convention: a balance is shown on the party's natural side — for a supplier, PAYABLE
 * (credits − debits: bills and the opening balance are credits, payments incl. TDS are debits);
 * for a customer, RECEIVABLE (debits − credits: invoices and the opening balance are debits,
 * receipts incl. TDS are credits). A negative balance means the party is in advance.
 *
 *   GET /api/accounts/ledger?partyType&partyId&dateFrom&dateTo&page…        accounts.ledger.view
 *   GET /api/accounts/outstanding?partyType&partyId&asOf&page&sort…          accounts.outstanding.view
 *   GET /api/accounts/gst-tds?dateFrom&dateTo                                 accounts.gstTds.view
 *   …/export (Excel .xlsx) of each                                            <screen>.export
 */
import { z } from 'zod';
import { codeNameRefSchema } from '../core/documents.js';
import { listResponseSchema, pageQuerySchema } from '../core/list.js';

export const PARTY_TYPES = { CUSTOMER: 'Customer', SUPPLIER: 'Supplier' } as const;
export type PartyType = keyof typeof PARTY_TYPES;

/** Party types the accounts reports serve. */
export const REPORT_PARTY_TYPES = ['SUPPLIER', 'CUSTOMER'] as const satisfies readonly PartyType[];
export const reportPartyTypeSchema = z.enum(REPORT_PARTY_TYPES, { error: 'Choose a party type.' });
export type ReportPartyType = (typeof REPORT_PARTY_TYPES)[number];

/** PAYABLE for suppliers, RECEIVABLE for customers (see the sign convention above). */
export const balanceNatureSchema = z.enum(['PAYABLE', 'RECEIVABLE']);

/** Document kinds a ledger or outstanding row comes from. */
export const LEDGER_ENTRY_TYPES = {
  OPENING: 'Opening balance',
  PURCHASE_BILL: 'Purchase bill',
  PAYMENT: 'Payment',
  SALES_INVOICE: 'Sales invoice',
  RECEIPT: 'Receipt',
} as const;
export type LedgerEntryType = keyof typeof LEDGER_ENTRY_TYPES;
export const ledgerEntryTypeSchema = z.enum([
  'OPENING',
  'PURCHASE_BILL',
  'PAYMENT',
  'SALES_INVOICE',
  'RECEIPT',
]);

/** Open-item kinds of the Outstanding report. */
export const outstandingEntryTypeSchema = z.enum(['OPENING', 'PURCHASE_BILL', 'SALES_INVOICE']);
export type OutstandingEntryType = z.infer<typeof outstandingEntryTypeSchema>;

const reportPartySchema = codeNameRefSchema.extend({ type: reportPartyTypeSchema });

/** A date range where "from" is not after "to" (checked by the API; field error on `dateTo`). */
const dateRange = {
  dateFrom: z.iso.date().optional(),
  dateTo: z.iso.date().optional(),
};

// ---------- party ledger ----------

export const partyLedgerQuerySchema = pageQuerySchema(['date']).extend({
  partyType: reportPartyTypeSchema.default('SUPPLIER'),
  partyId: z.uuid('Choose a party.'),
  ...dateRange,
});

export const partyLedgerRowSchema = z.object({
  /** `<entryType>:<document id>` (the opening balance: `OPENING:<party id>`). */
  id: z.string(),
  date: z.iso.date(),
  entryType: ledgerEntryTypeSchema,
  /** The document (null for the opening balance). */
  documentId: z.uuid().nullable(),
  number: z.string().nullable(),
  /** Supplier's bill no. / the payment's or receipt's cheque or UTR reference. */
  reference: z.string().nullable(),
  debit: z.string(),
  credit: z.string(),
  /** TDS included in a payment's debit / a receipt's credit (else `"0.00"`). */
  tds: z.string(),
  /** Running balance after this row, on the party's natural side. */
  balance: z.string(),
});
export type PartyLedgerRow = z.infer<typeof partyLedgerRowSchema>;

export const partyLedgerResponseSchema = listResponseSchema(partyLedgerRowSchema).extend({
  party: reportPartySchema,
  nature: balanceNatureSchema,
  /** Balance before `dateFrom` (everything when there is no start date: 0). */
  openingBalance: z.string(),
  /** Sums over every row of the range (all pages). */
  totalDebit: z.string(),
  totalCredit: z.string(),
  closingBalance: z.string(),
});
export type PartyLedger = z.infer<typeof partyLedgerResponseSchema>;

// ---------- outstanding ----------

/** Ageing by due date, as of the report date. */
export const AGEING_BUCKETS = {
  NOT_DUE: 'Not due',
  D1_30: '1–30 days',
  D31_60: '31–60 days',
  D61_90: '61–90 days',
  D90_PLUS: '90+ days',
} as const;
export type AgeingBucket = keyof typeof AGEING_BUCKETS;
export const ageingBucketSchema = z.enum(['NOT_DUE', 'D1_30', 'D31_60', 'D61_90', 'D90_PLUS']);

const bucketAmountsSchema = z.object({
  NOT_DUE: z.string(),
  D1_30: z.string(),
  D31_60: z.string(),
  D61_90: z.string(),
  D90_PLUS: z.string(),
});

export const outstandingQuerySchema = pageQuerySchema([
  'party',
  'dueDate',
  'balance',
  'daysOverdue',
]).extend({
  partyType: reportPartyTypeSchema.default('SUPPLIER'),
  partyId: z.uuid().optional(),
  /** Ageing date; default today (India time). */
  asOf: z.iso.date().optional(),
});

export const outstandingRowSchema = z.object({
  /** `<entryType>:<document id>` (the opening balance: `OPENING:<party id>`). */
  id: z.string(),
  party: codeNameRefSchema,
  entryType: outstandingEntryTypeSchema,
  documentId: z.uuid().nullable(),
  number: z.string().nullable(),
  reference: z.string().nullable(),
  documentDate: z.iso.date(),
  /** The bill's / invoice's due date, else its date; the opening balance's date. */
  dueDate: z.iso.date(),
  total: z.string(),
  paid: z.string(),
  balance: z.string(),
  /** Days past the due date as of `asOf` (0 when not yet due). */
  daysOverdue: z.int().nonnegative(),
  bucket: ageingBucketSchema,
});
export type OutstandingRow = z.infer<typeof outstandingRowSchema>;

export const outstandingPartySchema = z.object({
  party: codeNameRefSchema,
  balance: z.string(),
  buckets: bucketAmountsSchema,
  /** Advances on account with the party (posted payments / receipts not allocated). */
  onAccount: z.string(),
  /** balance − onAccount. */
  net: z.string(),
});
export type OutstandingParty = z.infer<typeof outstandingPartySchema>;

export const outstandingResponseSchema = listResponseSchema(outstandingRowSchema).extend({
  partyType: reportPartyTypeSchema,
  asOf: z.iso.date(),
  /** One line per party with an open item or on-account money, by name. */
  parties: z.array(outstandingPartySchema),
  totals: outstandingPartySchema.omit({ party: true }),
});
export type Outstanding = z.infer<typeof outstandingResponseSchema>;

// ---------- GST & TDS summary ----------

/** Both dates required; at most 36 months (checked by the API). */
export const gstTdsQuerySchema = z.object({
  dateFrom: z.iso.date('Choose the start date.'),
  dateTo: z.iso.date('Choose the end date.'),
});
/**
 * Summary sections: `gst` input GST (purchase bills), `outputGst` output GST (sales invoices),
 * `tds` TDS we deducted on payments, `customerTds` TDS customers deducted on receipts.
 */
export const GST_TDS_SECTIONS = ['gst', 'outputGst', 'tds', 'customerTds'] as const;
export type GstTdsSection = (typeof GST_TDS_SECTIONS)[number];
/**
 * Export (owner, 2026-12-23): ONE Excel (.xlsx) file with one worksheet per section ("Output GST",
 * "Input GST", "Customer TDS", "TDS"), so it takes only the date range of the summary.
 */
export const gstTdsExportQuerySchema = gstTdsQuerySchema;

export const gstMonthSchema = z.object({
  /** `YYYY-MM`. */
  month: z.string(),
  /** Documents of the month: purchase bills (input GST) or sales invoices (output GST). */
  billCount: z.int().nonnegative(),
  taxable: z.string(),
  cgst: z.string(),
  sgst: z.string(),
  igst: z.string(),
  totalTax: z.string(),
});

export const tdsMonthSupplierSchema = z.object({
  /** `<month>:<supplier id>`. */
  id: z.string(),
  month: z.string(),
  supplier: codeNameRefSchema,
  paymentCount: z.int().nonnegative(),
  /** Net paid (excluding TDS). */
  paid: z.string(),
  tds: z.string(),
});

export const tdsMonthCustomerSchema = z.object({
  /** `<month>:<customer id>`. */
  id: z.string(),
  month: z.string(),
  customer: codeNameRefSchema,
  receiptCount: z.int().nonnegative(),
  /** Net received (excluding TDS). */
  received: z.string(),
  tds: z.string(),
});

export const gstTdsSummarySchema = z.object({
  company: z.object({
    name: z.string(),
    gstin: z.string().nullable(),
    tan: z.string().nullable(),
  }),
  dateFrom: z.iso.date(),
  dateTo: z.iso.date(),
  /** Input GST from posted purchase bills, by bill date. */
  gst: z.object({
    months: z.array(gstMonthSchema),
    totals: gstMonthSchema.omit({ month: true }),
  }),
  /** TDS deducted on posted payments, by payment date and supplier. */
  tds: z.object({
    rows: z.array(tdsMonthSupplierSchema),
    totals: z.object({ paid: z.string(), tds: z.string() }),
  }),
  /**
   * Output GST from posted sales invoices, by invoice date. Sales returns carry no tax amounts
   * (quantity only), so nothing is netted off.
   */
  outputGst: z.object({
    months: z.array(gstMonthSchema),
    totals: gstMonthSchema.omit({ month: true }),
  }),
  /** TDS customers deducted on posted receipts, by receipt date and customer. */
  customerTds: z.object({
    rows: z.array(tdsMonthCustomerSchema),
    totals: z.object({ received: z.string(), tds: z.string() }),
  }),
});
export type GstTdsSummary = z.infer<typeof gstTdsSummarySchema>;
