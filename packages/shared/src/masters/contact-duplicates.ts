/**
 * Duplicate mobile / email check (owner, 2026-12-23). While a user types a mobile or email on a
 * customer, supplier, lead or contact person, the screen shows who in the SAME company already
 * uses it, as a warning only: saving is never blocked (one person may run two businesses with two
 * GSTINs and the same mobile / email).
 *
 * `GET /api/masters/contact-duplicates?mobile=&email=&excludeType=&excludeId=`
 * - mobile / email are compared after the same normalisation the forms save with (10-digit Indian
 *   mobile; trimmed, lower-case email). An empty or invalid value matches nothing (no error);
 * - `excludeType` + `excludeId`: the record being edited is never its own duplicate; excluding a
 *   customer, supplier or lead also excludes its own contact persons;
 * - only record kinds the user may view are searched (the others are never named);
 * - at most `MAX_DUPLICATE_MATCHES` matches per field, active records first.
 */
import { z } from 'zod';
import { optionalEmailSchema, optionalMobileSchema } from './common.js';

export const duplicateRecordTypeSchema = z.enum(['CUSTOMER', 'SUPPLIER', 'LEAD', 'CONTACT_PERSON']);
export type DuplicateRecordType = z.infer<typeof duplicateRecordTypeSchema>;

export const DUPLICATE_RECORD_TYPES = {
  CUSTOMER: 'Customer',
  SUPPLIER: 'Supplier',
  LEAD: 'Lead',
  CONTACT_PERSON: 'Contact person',
} as const;

export const MAX_DUPLICATE_MATCHES = 5;

/** An invalid value is not an error here: it simply matches nothing. */
const lenient = (schema: z.ZodType<string | null>) =>
  z
    .string()
    .optional()
    .transform((value) => {
      const parsed = schema.safeParse(value ?? '');
      return parsed.success ? parsed.data : null;
    });

export const contactDuplicatesQuerySchema = z.object({
  mobile: lenient(optionalMobileSchema),
  email: lenient(optionalEmailSchema),
  excludeType: duplicateRecordTypeSchema.optional(),
  excludeId: z.uuid().optional(),
});
export type ContactDuplicatesQuery = z.input<typeof contactDuplicatesQuerySchema>;

export const duplicateMatchSchema = z.object({
  type: duplicateRecordTypeSchema,
  id: z.uuid(),
  /** Customer / supplier name, lead person name, or the contact person's name. */
  name: z.string(),
  /** Customer / supplier code; null for a lead or a contact person. */
  code: z.string().nullable(),
  /** A contact person's owner ("Contact person of Acme Traders"); null otherwise. */
  owner: z
    .object({ type: z.enum(['CUSTOMER', 'SUPPLIER', 'LEAD']), id: z.uuid(), name: z.string() })
    .nullable(),
  isActive: z.boolean(),
});
export type DuplicateMatch = z.infer<typeof duplicateMatchSchema>;

export const contactDuplicatesResponseSchema = z.object({
  mobile: z.array(duplicateMatchSchema),
  email: z.array(duplicateMatchSchema),
});
export type ContactDuplicatesResponse = z.infer<typeof contactDuplicatesResponseSchema>;
