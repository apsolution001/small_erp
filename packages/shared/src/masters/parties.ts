/**
 * Customers and suppliers. Each has an auto-suggested, editable code, contact details, GSTIN, an
 * address (state required, for GST) and an optional default payment term.
 *
 * Accounts (owner, 2026-12-11): both carry an optional OPENING BALANCE (what the party owed us /
 * we owed the party when the company started using the app) with its date; a supplier also
 * carries its TDS % (deducted on payments, on the bills' taxable value).
 */
import { z } from 'zod';
import { contactPersonSchema, partyContactPersonsInputSchema } from '../crm/contact-persons.js';
import { optionalDateSchema, percentSchema } from '../core/documents.js';
import { gstinSchema } from '../core/india.js';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import {
  addressInputSchema,
  addressSchema,
  masterCodeSchema,
  masterNameSchema,
  moneySchema,
  optionalEmailSchema,
  optionalMobileSchema,
  recordMetaSchema,
} from './common.js';

const partyBaseInput = {
  code: masterCodeSchema,
  name: masterNameSchema,
  /** The party's contact persons, typed here once (see `crm/contact-persons.ts`). */
  contactPersons: partyContactPersonsInputSchema,
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
  gstin: gstinSchema.prefault(''),
  paymentTermId: z.uuid().nullable().prefault(null),
  /**
   * Amount outstanding when the company started (customer: owes us; supplier: we owe), never
   * negative; empty → 0. A date is required when it is above 0 (ledger and ageing use it).
   */
  openingBalance: z
    .string()
    .trim()
    .transform((value) => (value === '' ? '0' : value))
    .pipe(moneySchema)
    .prefault(''),
  openingBalanceDate: optionalDateSchema,
};

/** An opening balance above 0 needs its date (the date is ignored when the balance is 0). */
function requireOpeningBalanceDate(
  value: { openingBalance: string; openingBalanceDate: string | null },
  ctx: z.RefinementCtx,
): void {
  if (Number(value.openingBalance) > 0 && value.openingBalanceDate === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['openingBalanceDate'],
      message: 'Enter the date of the opening balance.',
    });
  }
}

const refSchema = z.object({ id: z.uuid(), name: z.string() });

const partyBase = {
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  /** Name of the active primary contact person, or null (lists and dropdown labels). */
  primaryContact: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  paymentTerm: refSchema.nullable(),
  openingBalance: z.string().default('0.00'),
  openingBalanceDate: z.iso.date().nullable().default(null),
  ...recordMetaSchema.shape,
};

// ---------- customer ----------

export const customerInputSchema = z
  .object({
    ...partyBaseInput,
    billing: addressInputSchema,
    /** True: shipping = billing (shipping is then ignored and stored as null). */
    shippingSameAsBilling: z.boolean().prefault(true),
    shipping: addressInputSchema.nullable().prefault(null),
  })
  .superRefine(requireOpeningBalanceDate);
export type CustomerInput = z.input<typeof customerInputSchema>;

export const customerSchema = z.object({
  ...partyBase,
  billing: addressSchema,
  shippingSameAsBilling: z.boolean(),
  shipping: addressSchema.nullable(),
});
export type Customer = z.infer<typeof customerSchema>;

/** One customer with its active contact persons (GET /:id, create, update, lead conversion). */
export const customerDetailSchema = customerSchema.extend({
  contactPersons: z.array(contactPersonSchema),
});
export type CustomerDetail = z.infer<typeof customerDetailSchema>;

export const customerListQuerySchema = listQuerySchema(['code', 'name', 'city']);
export const customerListResponseSchema = listResponseSchema(customerSchema);

// ---------- supplier ----------

export const supplierInputSchema = z
  .object({
    ...partyBaseInput,
    address: addressInputSchema,
    /** TDS % deducted when paying this supplier (0 = no TDS); prefilled on payments. */
    tdsPct: percentSchema,
  })
  .superRefine(requireOpeningBalanceDate);
export type SupplierInput = z.input<typeof supplierInputSchema>;

export const supplierSchema = z.object({
  ...partyBase,
  address: addressSchema,
  tdsPct: z.string().default('0.00'),
});
export type Supplier = z.infer<typeof supplierSchema>;

/** One supplier with its active contact persons (GET /:id, create, update). */
export const supplierDetailSchema = supplierSchema.extend({
  contactPersons: z.array(contactPersonSchema),
});
export type SupplierDetail = z.infer<typeof supplierDetailSchema>;

export const supplierListQuerySchema = listQuerySchema(['code', 'name', 'city']);
export const supplierListResponseSchema = listResponseSchema(supplierSchema);
