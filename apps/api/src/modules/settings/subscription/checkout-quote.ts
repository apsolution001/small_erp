/**
 * The price and period of a plan (owner 2026-12-29): plan price + 18% GST, worked out here from the
 * seats and the interval only; the browser never sends an amount.
 *
 * When it is charged:
 * - `active` with paid time left: on the day after `paidUntil`, so no paid day is lost;
 * - trial, free, grace, expired: at once.
 * The period shown follows the same rule the first charge will (`firstOnlinePeriod`): paid in grace it
 * starts on the payment date.
 */
import {
  addDaysIso,
  addSubscriptionGst,
  BILLING_INTERVAL_MONTHS,
  indiaToday,
  monthlyPrice,
  periodPrice,
  planName,
  SUBSCRIPTION_GST_RATE,
  type BillingInterval,
  type CheckoutQuote,
} from '@erp/shared';
import {
  countActiveUsers,
  loadSubscriptionState,
  type SubscriptionState,
} from '../../../core/billing/company-subscription.js';
import { loadInvoiceCustomer, loadSellerSettings } from '../../../core/billing/invoice-parties.js';
import { firstOnlinePeriod } from '../../../core/billing/online-period.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';
import { requireRazorpay, type CheckoutContext } from './checkout-context.js';

export interface PlanChoice {
  seats: number;
  interval: BillingInterval;
}

/** The first charge date when paid time is left, else null (charged at once). Pure. */
export function chargeStartsOn(state: Pick<SubscriptionState, 'status' | 'facts'>): string | null {
  const { paidUntil } = state.facts;
  return state.status === 'active' && paidUntil !== null ? addDaysIso(paidUntil, 1) : null;
}

/** Prices `choice` for a company in `state`. Pure. */
export function buildQuote(
  choice: PlanChoice,
  state: SubscriptionState,
  states: { seller: string; customer: string | null },
  now: Date,
): CheckoutQuote {
  const months = BILLING_INTERVAL_MONTHS[choice.interval];
  const startsOn = chargeStartsOn(state);
  const { period } = firstOnlinePeriod({
    receivedOn: startsOn ?? indiaToday(now),
    paidUntil: state.facts.paidUntil,
    billingAnchorDay: state.facts.billingAnchorDay,
    months,
  });
  const price = `${String(periodPrice(choice.seats, months))}.00`;
  return {
    seats: choice.seats,
    interval: choice.interval,
    planName: planName(choice.seats),
    monthlyPrice: monthlyPrice(choice.seats),
    gstRate: SUBSCRIPTION_GST_RATE,
    ...addSubscriptionGst(price, states.seller, states.customer),
    periodFrom: period.from,
    periodTo: period.to,
    startsOn,
  };
}

function assertEnoughSeats(seats: number, seatsUsed: number): void {
  if (seats >= seatsUsed) return;
  const users = seatsUsed === 1 ? '1 active user' : `${String(seatsUsed)} active users`;
  throw fieldErrors([
    {
      path: 'seats',
      code: 'too_few_seats',
      message: `You have ${users}. Choose at least ${String(seatsUsed)}, or deactivate users first.`,
    },
  ]);
}

/** The quote for the session's company. Writes nothing. */
export async function quoteCheckout(
  ctx: CheckoutContext,
  choice: PlanChoice,
  now: Date = new Date(),
): Promise<CheckoutQuote> {
  requireRazorpay(ctx);
  const { companyId } = ctx.scope;
  const [seller, customer, state, seatsUsed] = await Promise.all([
    loadSellerSettings(ctx.db),
    loadInvoiceCustomer(ctx.db, companyId),
    loadSubscriptionState(ctx.db, companyId, now),
    countActiveUsers(ctx.db, companyId),
  ]);
  if (!seller) throw new AppError('payments_not_configured');
  assertEnoughSeats(choice.seats, seatsUsed);
  return buildQuote(choice, state, { seller: seller.stateCode, customer: customer.stateCode }, now);
}
