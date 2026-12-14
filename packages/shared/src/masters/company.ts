/**
 * Company settings (the organization itself, one per sign-up) and its document number prefixes.
 * Numbers are `PPP-MMYY-NNNN` (see the `document-numbering` skill): 3-letter prefix per document
 * type, set here; defaults below; no two types may share a prefix.
 */
import { z } from 'zod';
import {
  gstinSchema,
  panSchema,
  pincodeSchema,
  stateCodeSchema,
  tanSchema,
} from '../core/india.js';
import { optionalEmailSchema, optionalMobileSchema, optionalText } from './common.js';

export const DOCUMENT_TYPES = {
  quotation: { label: 'Quotation', defaultPrefix: 'QUO' },
  salesOrder: { label: 'Sales Order', defaultPrefix: 'SOR' },
  deliveryChallan: { label: 'Delivery Challan', defaultPrefix: 'DCH' },
  salesInvoice: { label: 'Sales Invoice', defaultPrefix: 'INV' },
  salesReturn: { label: 'Sales Return', defaultPrefix: 'SRT' },
  receipt: { label: 'Receipt', defaultPrefix: 'RCP' },
  openingStock: { label: 'Opening Stock', defaultPrefix: 'OPS' },
  purchaseOrder: { label: 'Purchase Order', defaultPrefix: 'POR' },
  goodsReceipt: { label: 'Goods Receipt', defaultPrefix: 'GRN' },
  purchaseBill: { label: 'Purchase Bill', defaultPrefix: 'PBL' },
  purchaseReturn: { label: 'Purchase Return', defaultPrefix: 'PRT' },
  payment: { label: 'Payment', defaultPrefix: 'PAY' },
  stockAdjustment: { label: 'Stock Adjustment', defaultPrefix: 'ADJ' },
  stockTransfer: { label: 'Stock Transfer', defaultPrefix: 'STR' },
  dailyProduction: { label: 'Daily Production Entry', defaultPrefix: 'PRD' },
} as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;
const DOCUMENT_TYPE_KEYS = Object.keys(DOCUMENT_TYPES) as [DocumentType, ...DocumentType[]];
export const documentTypeSchema = z.enum(DOCUMENT_TYPE_KEYS);

export const documentPrefixSchema = z
  // A missing document type is reported on that type's row.
  .string({ error: 'Enter a prefix.' })
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^[A-Z]{3}$/, 'Use exactly 3 letters.'));

/** Every document type must have a prefix; no two may be the same. */
export const documentPrefixesSchema = z
  .record(documentTypeSchema, documentPrefixSchema)
  .superRefine((prefixes, ctx) => {
    const seen = new Map<string, string>();
    for (const type of DOCUMENT_TYPE_KEYS) {
      // A record schema does not guarantee every key is present.
      const prefix = (prefixes as Partial<Record<DocumentType, string>>)[type];
      if (prefix === undefined) {
        ctx.addIssue({ code: 'custom', path: [type], message: 'Enter a prefix.' });
        continue;
      }
      const other = seen.get(prefix);
      if (other !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [type],
          message: `${prefix} is already used for ${DOCUMENT_TYPES[other as DocumentType].label}.`,
        });
      }
      seen.set(prefix, type);
    }
  });
export type DocumentPrefixes = z.infer<typeof documentPrefixesSchema>;

export const companySettingsInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter the company name.').max(150, 'Name is too long.'),
  gstin: gstinSchema.prefault(''),
  pan: panSchema.prefault(''),
  /** TDS deduction account number (shown on the GST & TDS summary). */
  tan: tanSchema.prefault(''),
  address: optionalText(250),
  city: optionalText(80),
  stateCode: stateCodeSchema.nullable().prefault(null),
  pincode: pincodeSchema.prefault(''),
  phone: optionalMobileSchema,
  email: optionalEmailSchema,
  documentPrefixes: documentPrefixesSchema,
});
export type CompanySettingsInput = z.input<typeof companySettingsInputSchema>;

export const companySettingsSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  gstin: z.string().nullable(),
  pan: z.string().nullable(),
  tan: z.string().nullable().default(null),
  address: z.string().nullable(),
  city: z.string().nullable(),
  stateCode: z.string().nullable(),
  pincode: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  documentPrefixes: z.record(documentTypeSchema, z.string()),
  /** When the logo last changed; null = no logo. The image is at `GET /api/settings/company/logo`. */
  logoUpdatedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type CompanySettings = z.infer<typeof companySettingsSchema>;
