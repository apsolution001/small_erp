import { z } from 'zod';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import {
  masterCodeSchema,
  masterNameSchema,
  optionalText,
  recordMetaSchema,
  requiredNumber,
} from './common.js';

// ---------- warehouse ----------

/**
 * Stock location. When a company has only one active warehouse, screens pick it automatically.
 * `usesBins` (off by default): stock is kept per bin and every stock line must name a bin. It can be
 * turned on only while the warehouse holds no stock, and off only while none of its bins holds
 * stock (checked by the API).
 */
export const warehouseInputSchema = z.object({
  code: masterCodeSchema,
  name: masterNameSchema,
  address: optionalText(250),
  usesBins: z.boolean().prefault(false),
});
export type WarehouseInput = z.input<typeof warehouseInputSchema>;

export const warehouseSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  usesBins: z.boolean(),
  ...recordMetaSchema.shape,
});
export type Warehouse = z.infer<typeof warehouseSchema>;

export const warehouseListQuerySchema = listQuerySchema(['code', 'name']);
export const warehouseListResponseSchema = listResponseSchema(warehouseSchema);

// ---------- payment term ----------

/** E.g. "Net 30" = 30 days. No code (owner-approved field list). Name unique per company. */
export const paymentTermInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter the name.').max(60, 'Name is too long.'),
  days: requiredNumber('Enter the number of days.').pipe(
    z.int('Use whole days.').min(0, 'Use 0 to 365 days.').max(365, 'Use 0 to 365 days.'),
  ),
});
export type PaymentTermInput = z.input<typeof paymentTermInputSchema>;

export const paymentTermSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  days: z.int(),
  ...recordMetaSchema.shape,
});
export type PaymentTerm = z.infer<typeof paymentTermSchema>;

export const paymentTermListQuerySchema = listQuerySchema(['name', 'days']);
export const paymentTermListResponseSchema = listResponseSchema(paymentTermSchema);
