/**
 * Shift master (owner, 2026-12-23): the working shifts of the company ("Day", "Night"), chosen on a
 * Daily Production Entry. The name is unique per company in any case. The times are optional and
 * only for information; a night shift may end before it starts.
 */
import { z } from 'zod';
import { listQuerySchema, listResponseSchema } from '../core/list.js';
import { recordMetaSchema } from './common.js';

/** `"08:30"` (24-hour). Empty text or null → null. */
const optionalTimeSchema = z
  .string()
  .trim()
  .regex(/^(([01]\d|2[0-3]):[0-5]\d)?$/, 'Enter a time like 08:30.')
  .nullable()
  .transform((value) => (value === '' ? null : value))
  .prefault(null);

export const shiftInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter the name.').max(60, 'Name is too long.'),
  startTime: optionalTimeSchema,
  endTime: optionalTimeSchema,
});
export type ShiftInput = z.input<typeof shiftInputSchema>;

export const shiftSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  ...recordMetaSchema.shape,
});
export type Shift = z.infer<typeof shiftSchema>;

export const shiftListQuerySchema = listQuerySchema(['name', 'startTime']);
export const shiftListResponseSchema = listResponseSchema(shiftSchema);
