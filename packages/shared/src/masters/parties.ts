/**
 * Customers and suppliers. Each has an auto-suggested, editable code, contact details, GSTIN, an
 * address (state required, for GST) and an optional default payment term.
 */
import { z } from 'zod';
import { gstinSchema } from '../core/india.js';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import {
  addressInputSchema,
  addressSchema,
  masterCodeSchema,
  masterNameSchema,
  optionalEmailSchema,
  optionalMobileSchema,
  optionalText,
  recordMetaSchema,
} from './common.js';

const partyBaseInput = {
  code: masterCodeSchema,
  name: masterNameSchema,
  contactPerson: optionalText(100),
  mobile: optionalMobileSchema,
  email: optionalEmailSchema,
  gstin: gstinSchema.prefault(''),
  paymentTermId: z.uuid().nullable().prefault(null),
};

const refSchema = z.object({ id: z.uuid(), name: z.string() });

const partyBase = {
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  contactPerson: z.string().nullable(),
  mobile: z.string().nullable(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  paymentTerm: refSchema.nullable(),
  ...recordMetaSchema.shape,
};

// ---------- customer ----------

export const customerInputSchema = z.object({
  ...partyBaseInput,
  billing: addressInputSchema,
  /** True: shipping = billing (shipping is then ignored and stored as null). */
  shippingSameAsBilling: z.boolean().prefault(true),
  shipping: addressInputSchema.nullable().prefault(null),
});
export type CustomerInput = z.input<typeof customerInputSchema>;

export const customerSchema = z.object({
  ...partyBase,
  billing: addressSchema,
  shippingSameAsBilling: z.boolean(),
  shipping: addressSchema.nullable(),
});
export type Customer = z.infer<typeof customerSchema>;

export const customerListQuerySchema = listQuerySchema(['code', 'name', 'city']);
export const customerListResponseSchema = listResponseSchema(customerSchema);

// ---------- supplier ----------

export const supplierInputSchema = z.object({
  ...partyBaseInput,
  address: addressInputSchema,
});
export type SupplierInput = z.input<typeof supplierInputSchema>;

export const supplierSchema = z.object({
  ...partyBase,
  address: addressSchema,
});
export type Supplier = z.infer<typeof supplierSchema>;

export const supplierListQuerySchema = listQuerySchema(['code', 'name', 'city']);
export const supplierListResponseSchema = listResponseSchema(supplierSchema);
