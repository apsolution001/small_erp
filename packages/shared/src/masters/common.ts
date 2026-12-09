/**
 * Building blocks every master shares: codes, contact fields, addresses and decimal amounts.
 * Codes are auto-suggested (`GET …/next-code`) but editable, and unique per company.
 */
import { z } from 'zod';
import { mobileSchema } from '../auth/auth.js';
import { pincodeSchema, stateCodeSchema } from '../core/india.js';

/** Master code: 1–20 characters A–Z, 0–9, `-`, `/`, `_`, upper-cased. Unique per company. */
export const masterCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(
    z
      .string()
      .min(1, 'Enter a code.')
      .max(20, 'Use at most 20 characters.')
      .regex(/^[A-Z0-9][A-Z0-9\-/_]*$/, 'Use letters, digits, -, / or _ only.'),
  );

export const masterNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter the name.')
  .max(150, 'Name is too long.');

const blankToNull = (value: string) => (value === '' ? null : value);

/** Optional free text: trimmed, empty → null. */
export function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max, `Use at most ${String(max)} characters.`)
    .transform(blankToNull)
    .prefault('');
}

export const optionalEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform(blankToNull)
  .pipe(z.email('Enter a valid email address.').max(254).nullable())
  .prefault('');

export const optionalMobileSchema = mobileSchema.prefault('');

/** Address block. A state is required whenever the address is used for GST (customer, supplier). */
export const addressInputSchema = z.object({
  address: optionalText(250),
  city: optionalText(80),
  stateCode: stateCodeSchema,
  pincode: pincodeSchema.prefault(''),
});
export type AddressInput = z.input<typeof addressInputSchema>;

export const addressSchema = z.object({
  address: z.string().nullable(),
  city: z.string().nullable(),
  stateCode: z.string(),
  pincode: z.string().nullable(),
});
export type Address = z.infer<typeof addressSchema>;

/**
 * Decimal amounts travel as strings ("1234.50") so no precision is lost in JSON; the database
 * stores `numeric`. Money: up to 2 decimals. Quantity: up to 3 decimals. Never negative.
 */
export const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,13}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals.');

export const quantitySchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,3})?$/, 'Enter a quantity with up to 3 decimals.');

/**
 * A required number typed in a form. Empty text, null or a missing value is an error with
 * `message` — never silently 0 (z.coerce.number would turn '' into 0, e.g. "0% GST").
 */
export function requiredNumber(message: string) {
  return z.preprocess(
    (value) => {
      if (value === null || value === undefined) return undefined;
      if (typeof value === 'string') {
        const text = value.trim();
        return text === '' ? undefined : Number(text);
      }
      return value;
    },
    z.number({ error: message }),
  );
}

/** Audit fields shown on a record. */
export const recordMetaSchema = z.object({
  isActive: z.boolean(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
