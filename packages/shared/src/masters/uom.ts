import { z } from 'zod';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import { masterCodeSchema, recordMetaSchema } from './common.js';

/**
 * Unit of measure (KG, NOS, MTR…). The code IS the unit symbol, so it is typed by the user (no
 * auto code). `decimals` = how many decimals a quantity in this unit may have (NOS 0, KG 3).
 */
export const uomInputSchema = z.object({
  code: masterCodeSchema.pipe(z.string().max(10, 'Use at most 10 characters.')),
  name: z.string().trim().min(1, 'Enter the name.').max(60, 'Name is too long.'),
  decimals: z.coerce.number().int().min(0, 'Use 0 to 3.').max(3, 'Use 0 to 3.'),
});
export type UomInput = z.input<typeof uomInputSchema>;

export const uomSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  decimals: z.int(),
  ...recordMetaSchema.shape,
});
export type Uom = z.infer<typeof uomSchema>;

export const uomListQuerySchema = listQuerySchema(['code', 'name']);
export const uomListResponseSchema = listResponseSchema(uomSchema);
