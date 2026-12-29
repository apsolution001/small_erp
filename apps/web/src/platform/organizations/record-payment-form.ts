/**
 * Record payment form values ↔ API input, and the amount prefill rule. Pure.
 *
 * No setup fee anywhere (owner 2026-12-15): a payment is either a SUBSCRIPTION for 1–12 months or
 * EXTRA_SEATS (pro-rata for the rest of the current period). The period it covers is worked out by
 * the API, never typed. The amount is typed, prefilled from the API's quote, because the receipt
 * must show the money actually received.
 */
import {
  manualPaymentModeSchema,
  MAX_PERIOD_MONTHS,
  SUBSCRIPTION_PAYMENT_KINDS,
  SUBSCRIPTION_PAYMENT_MODES,
  type PlatformPaymentQuote,
  type SubscriptionPaymentInput,
  type SubscriptionPaymentKind,
} from '@erp/shared';
import { formatAmount, formatDate } from '@/components/document/document-format';
import { recordOptions, type SelectOption } from '@/core/forms/select-options';
import { formatRupees } from '../platform-format';

/** How the team can say it was paid (`CARD` only comes from Razorpay). */
type ManualPaymentMode = SubscriptionPaymentInput['mode'];

export interface RecordPaymentValues {
  kind: SubscriptionPaymentKind;
  /** SUBSCRIPTION: seats paid for. EXTRA_SEATS: the NEW total seat count. */
  seats: string;
  /** SUBSCRIPTION only (1 = monthly, 12 = yearly). */
  months: string;
  amount: string;
  receivedOn: string;
  /** `''` until chosen. */
  mode: ManualPaymentMode | '';
  reference: string;
  note: string;
}

export const RECORD_PAYMENT_FIELDS = [
  'kind',
  'seats',
  'months',
  'amount',
  'receivedOn',
  'mode',
  'reference',
  'note',
] as const;

export const PAYMENT_KIND_OPTIONS = recordOptions(SUBSCRIPTION_PAYMENT_KINDS);
export const PAYMENT_MODE_OPTIONS: readonly SelectOption[] = manualPaymentModeSchema.options.map(
  (mode) => ({ value: mode, label: SUBSCRIPTION_PAYMENT_MODES[mode] }),
);

/** 1 … 12 months; 1 reads "1 month (monthly)", 12 "12 months (yearly)". */
export const MONTH_OPTIONS: readonly SelectOption[] = Array.from(
  { length: MAX_PERIOD_MONTHS },
  (_, index) => {
    const months = index + 1;
    const label = months === 1 ? '1 month (monthly)' : `${String(months)} months`;
    return {
      value: String(months),
      label: months === MAX_PERIOD_MONTHS ? `${label} (yearly)` : label,
    };
  },
);

/** A new payment: a monthly subscription for the organization's current seats, received today. */
export function emptyRecordPaymentValues(seats: number, today: string): RecordPaymentValues {
  return {
    kind: 'SUBSCRIPTION',
    seats: String(seats),
    months: '1',
    amount: '',
    receivedOn: today,
    mode: '',
    reference: '',
    note: '',
  };
}

/** The API input. Months only mean something for a subscription; extra seats always send 1. */
export function toRecordPaymentInput(values: RecordPaymentValues): SubscriptionPaymentInput {
  return {
    kind: values.kind,
    seats: values.seats,
    months: values.kind === 'SUBSCRIPTION' ? values.months : '1',
    amount: values.amount,
    receivedOn: values.receivedOn,
    // An unchosen mode is sent as '' and refused by the API with its own message.
    mode: values.mode as ManualPaymentMode,
    reference: values.reference,
    note: values.note,
  };
}

/**
 * One line about a quote, shown under the amount:
 * - both: price + GST = total;
 * - subscription: price and period, and that it starts a new period when it does;
 * - extra users: how the pro-rata amount was worked out (difference per month × days charged).
 */
export function describeQuote(quote: PlatformPaymentQuote): string {
  const period = `${formatDate(quote.periodFrom)} – ${formatDate(quote.periodTo)}`;
  const price = `${formatAmount(quote.taxableAmount)} + ${formatAmount(quote.gstAmount)} GST = ${formatAmount(quote.amount)}`;
  if (quote.kind === 'EXTRA_SEATS' && quote.proRata !== null) {
    const { monthlyDifference, days, periodDays } = quote.proRata;
    return `${price}: ${formatRupees(monthlyDifference)} more per month for ${String(quote.currentSeats)} → ${String(quote.seats)} users, ${String(days)} of ${String(periodDays)} days (${period}).`;
  }
  const start = quote.startsNewPeriod ? ' Starts a new period on the received date.' : '';
  return `${price} for ${period}.${start}`;
}

/**
 * The amount after a new quote arrived: the quoted amount, unless the user typed their own
 * amount since the last prefill (then their amount stays). `lastPrefill` is the amount this form
 * last filled in (`null` before the first quote).
 */
export function prefilledAmount(
  current: string,
  lastPrefill: string | null,
  quoted: string,
): string {
  const untouched = current.trim() === '' || current === lastPrefill;
  return untouched ? quoted : current;
}
