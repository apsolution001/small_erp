/**
 * Building blocks every business document shares (purchase, sales, inventory; production later).
 *
 * Life cycle (owner decision 2026-12-09): DRAFT (editable, deletable, no number) → POSTED via
 * `POST …/:id/post` (number `PPP-MMYY-NNNN` from the document date, stock posted where the
 * document moves stock) → CANCELLED via `POST …/:id/cancel` (stock reversed; blocked when that
 * would make stock negative). Posted documents are never edited; cancel and create a new one.
 * Exception: quotations, sales orders and purchase orders of a company that does not require
 * posting them (`settings/sales-posting.ts`, `settings/purchase-posting.ts`).
 */
import { z } from 'zod';
import { gstRateSchema } from './india.js';
import { pageQuerySchema } from './list.js';
import { moneySchema, optionalText, quantitySchema, requiredNumber } from '../masters/common.js';

export const MAX_DOCUMENT_LINES = 200;

/** The common life cycle of a document that is simply posted (GRN, bill, challan, invoice …). */
export const DOCUMENT_STATUSES = {
  DRAFT: 'Draft',
  POSTED: 'Posted',
  CANCELLED: 'Cancelled',
} as const;
export const documentStatusSchema = z.enum(['DRAFT', 'POSTED', 'CANCELLED']);

/** A required date picked in a form: `YYYY-MM-DD`. */
export const requiredDateSchema = z.iso.date('Enter a valid date.');

/** An optional date: `YYYY-MM-DD`; empty → null. */
export const optionalDateSchema = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(z.iso.date('Enter a valid date.').nullable())
  .prefault('');

/** Discount percent 0–100, up to 2 decimals, as a string. */
export const percentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percent with up to 2 decimals.')
  .refine((value) => Number(value) <= 100, 'Use 0 to 100.')
  .prefault('0');

export const documentNotesSchema = optionalText(2000);

/**
 * The quantity of a purchase or sales line AS ENTERED: `qty` in the unit `uomId`, which is the
 * item's main or second unit; null or left out = the main unit. The API works out the main-unit
 * quantity with the factor it holds itself (item, saved line or source line); a factor is never
 * read from the request. Field errors: `qty` (too many decimals for the unit, or for the main unit
 * once converted) and `uomId` (`unit_not_of_item`).
 *
 * Careful when an answer goes back into a form: an answer's `qty` is in the MAIN unit. The input's
 * `qty` is the answer's `enteredQty`, and `uomId` is its `enteredUom.id`.
 */
const enteredQtyInput = {
  qty: quantitySchema.refine((value) => Number(value) > 0, 'Enter a quantity above 0.'),
  uomId: z.uuid('Choose a unit.').nullable().prefault(null),
};

/** The entered quantity of a line without its own item (a return line: the item is its source's). */
export const enteredQtyInputSchema = z.object(enteredQtyInput);

/**
 * A priced line (PO, bill, quotation, sales order, invoice): item, quantity and unit, rate PER THAT
 * UNIT, discount %, GST % (prefilled from the item).
 */
export const pricedLineInputSchema = z.object({
  itemId: z.uuid('Choose an item.'),
  ...enteredQtyInput,
  rate: moneySchema,
  discountPct: percentSchema,
  gstRate: requiredNumber('Choose a GST rate.').pipe(gstRateSchema),
});
export type PricedLineInput = z.input<typeof pricedLineInputSchema>;

/**
 * The bin of a stock line (Bins, REMAINING-WORK item 9): required when the line's warehouse uses
 * bins and refused otherwise. Both rules need the database, so the API checks them (field error on
 * the line's `binId`); here it is just "a bin id or nothing".
 */
export const binIdInputSchema = z.uuid('Choose a bin.').nullable().prefault(null);

/** A quantity-only line of a stock document (opening stock, adjustment…), in the main unit. */
export const qtyLineInputSchema = z.object({
  itemId: z.uuid('Choose an item.'),
  qty: quantitySchema.refine((value) => Number(value) > 0, 'Enter a quantity above 0.'),
});

/** A quantity-only stock line with its bin (opening stock, adjustment, production). */
export const binQtyLineInputSchema = qtyLineInputSchema.extend({ binId: binIdInputSchema });

/** A quantity-only line that may be entered in the item's second unit (GRN, delivery challan). */
export const enteredQtyLineInputSchema = qtyLineInputSchema.extend(enteredQtyInput);

export function linesSchema<T extends z.ZodType>(line: T) {
  return z
    .array(line)
    .min(1, 'Add at least one line.')
    .max(MAX_DOCUMENT_LINES, `Use at most ${String(MAX_DOCUMENT_LINES)} lines.`);
}

// ---------- answers ----------

/** `uomCode` / `uomDecimals` are the item's MAIN unit. */
export const documentItemRefSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  uomCode: z.string(),
  uomDecimals: z.int(),
});
export const codeNameRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
/** The bin of a saved stock line; null in a warehouse without bins. */
export const binRefSchema = codeNameRefSchema.nullable();
export const nameRefSchema = z.object({ id: z.uuid(), name: z.string() });

/** The unit a line was entered in. */
export const lineUomRefSchema = z.object({ id: z.uuid(), code: z.string(), decimals: z.int() });

/**
 * The unit of a purchase or sales line, kept with the line when it is saved: changing the item's
 * second unit or its factor later never changes an old document.
 */
export const lineUnitSchema = z.object({
  enteredUom: lineUomRefSchema,
  /** Main units in one `enteredUom` ("12.000"); "1.000" when entered in the main unit. */
  uomFactor: z.string(),
});

/**
 * The quantities of a purchase or sales line. Pending, received, delivered, returned and billed
 * quantities are in the main unit, like `qty`. Money is `enteredQty` × `rate`, never `qty` × `rate`.
 */
export const lineQuantitiesSchema = lineUnitSchema.extend({
  /** In the item's MAIN unit (`item.uomCode`): exactly `enteredQty` × `uomFactor`. */
  qty: z.string(),
  /** As typed, in `enteredUom`. Show this one (with `enteredUom.code`) next to the rate. */
  enteredQty: z.string(),
});

/** Header fields every document answer carries. */
export const documentMetaSchema = z.object({
  id: z.uuid(),
  /** Null while DRAFT. */
  number: z.string().nullable(),
  documentDate: z.iso.date(),
  notes: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  postedAt: z.iso.datetime({ offset: true }).nullable(),
  cancelledAt: z.iso.datetime({ offset: true }).nullable(),
});

export const taxModeSchema = z.enum(['INTRA', 'INTER']);

/** Line amounts as computed by `core/gst.ts` (the API computes; the web only shows). */
export const pricedLineAmountsSchema = z.object({
  /** Per `enteredUom` of the line (per box for a line in boxes), never per main unit. */
  rate: z.string(),
  discountPct: z.string(),
  gstRate: z.number(),
  taxableAmount: z.string(),
  cgstAmount: z.string(),
  sgstAmount: z.string(),
  igstAmount: z.string(),
  lineTotal: z.string(),
});

export const documentTotalsSchema = z.object({
  taxMode: taxModeSchema,
  taxableTotal: z.string(),
  cgstTotal: z.string(),
  sgstTotal: z.string(),
  igstTotal: z.string(),
  grandTotal: z.string(),
});

/** List filters every document list accepts besides its own. */
export function documentListQuerySchema<const S extends readonly [string, ...string[]]>(
  sortable: S,
) {
  return pageQuerySchema(sortable).extend({
    dateFrom: z.iso.date().optional(),
    dateTo: z.iso.date().optional(),
  });
}
