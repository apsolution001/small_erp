/**
 * Fixed Indian reference data and formats, owned by the backend (users pick, never add):
 * states / union territories with their GST state code, GST rates, GSTIN, PAN and pincode.
 */
import { z } from 'zod';

/** States and union territories, keyed by GST state code (first two digits of a GSTIN). */
export const INDIAN_STATES = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
} as const;
export type StateCode = keyof typeof INDIAN_STATES;

export const stateCodeSchema = z.enum(Object.keys(INDIAN_STATES) as [StateCode, ...StateCode[]], {
  error: 'Choose a state.',
});

/**
 * GST rates (percent) a saved item or document line can carry. Owner-approved list. 12 and 28 were
 * replaced on 2025-09-22; they stay valid for records that already use them.
 */
export const GST_RATES = [0, 5, 12, 18, 28, 40] as const;
/** The rates a new item, or an item whose rate changes, can choose (owner, 2026-12-23). */
export const CURRENT_GST_RATES = [0, 5, 18, 40] as const satisfies readonly GstRate[];
export type GstRate = (typeof GST_RATES)[number];
export const gstRateSchema = z.union(
  GST_RATES.map((rate) => z.literal(rate)),
  {
    error: 'Choose a GST rate.',
  },
);

const blankToNull = (value: string) => (value === '' ? null : value);

/** GSTIN: 15 characters, upper-cased; optional (empty → null). */
export const gstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .transform(blankToNull)
  .pipe(
    z
      .string()
      .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN.')
      .nullable(),
  );

/** PAN: 10 characters, upper-cased; optional (empty → null). */
export const panSchema = z
  .string()
  .trim()
  .toUpperCase()
  .transform(blankToNull)
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{5}\d{4}[A-Z]$/, 'Enter a valid 10-character PAN.')
      .nullable(),
  );

/**
 * TAN (Tax deduction Account Number, for TDS): 10 characters `AAAA99999A`, upper-cased; optional
 * (empty → null).
 */
export const tanSchema = z
  .string()
  .trim()
  .toUpperCase()
  .transform(blankToNull)
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{4}\d{5}[A-Z]$/, 'Enter a valid 10-character TAN (like ABCD12345E).')
      .nullable(),
  );

/** Pincode: 6 digits, not starting with 0; optional (empty → null). */
export const pincodeSchema = z
  .string()
  .trim()
  .transform(blankToNull)
  .pipe(
    z
      .string()
      .regex(/^[1-9]\d{5}$/, 'Enter a 6-digit pincode.')
      .nullable(),
  );

/** HSN / SAC code: 4, 6 or 8 digits; optional (empty → null). */
export const hsnSchema = z
  .string()
  .trim()
  .transform(blankToNull)
  .pipe(
    z
      .string()
      .regex(/^(\d{4}|\d{6}|\d{8})$/, 'Enter a 4, 6 or 8-digit HSN code.')
      .nullable(),
  );
