/** Choose plan: form values, the seat rule and the billing details prefill. Pure. */
import {
  MAX_SEATS,
  BILLING_INTERVALS,
  INDIAN_STATES,
  type BillingDetails,
  type BillingDetailsInput,
  type BillingInterval,
} from '@erp/shared';
import { recordOptions } from '@/core/forms/select-options';

export const INTERVAL_OPTIONS = recordOptions(BILLING_INTERVALS);
export const STATE_OPTIONS = recordOptions(INDIAN_STATES, { withKey: true });

export interface Plan {
  seats: number;
  interval: BillingInterval;
}

export const BILLING_FIELDS = [
  'name',
  'email',
  'address',
  'city',
  'stateCode',
  'pincode',
  'gstin',
] as const;

/** The fewest users a plan can have: everyone active now, and at least one. */
export function minimumSeats(seatsUsed: number): number {
  return Math.max(1, seatsUsed);
}

/** The typed number of users, or `null` when it is not a whole number a plan can have. */
export function parseSeats(text: string): number | null {
  const value = text.trim();
  if (!/^\d+$/.test(value)) return null;
  const seats = Number(value);
  return seats >= 1 && seats <= MAX_SEATS ? seats : null;
}

/** Why this number of users can't be chosen, or `null` when it can. */
export function seatsError(text: string, seatsUsed: number): string | null {
  const seats = parseSeats(text);
  if (seats === null) return `Enter a whole number of users from 1 to ${String(MAX_SEATS)}.`;
  const minimum = minimumSeats(seatsUsed);
  if (seats >= minimum) return null;
  return `You have ${String(seatsUsed)} active users. Choose at least ${String(minimum)}, or deactivate users first.`;
}

/** Saved (or prefilled) billing details as form values; a missing value is an empty field. */
export function toBillingValues(details: BillingDetails) {
  return {
    name: details.name,
    email: details.email ?? '',
    address: details.address ?? '',
    city: details.city ?? '',
    stateCode: details.stateCode ?? '',
    pincode: details.pincode ?? '',
    gstin: details.gstin ?? '',
  };
}

/** The API input. An unchosen state is sent as `''` and refused with the API's own message. */
export function toBillingInput(values: ReturnType<typeof toBillingValues>): BillingDetailsInput {
  return { ...values, stateCode: values.stateCode as BillingDetailsInput['stateCode'] };
}
