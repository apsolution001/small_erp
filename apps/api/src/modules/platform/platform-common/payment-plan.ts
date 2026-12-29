/**
 * The rules of recording, cancelling and seat changes for subscription payments. Pure (no IO), so
 * the quote, the save and the tests share one answer. Owner decisions 2026-12-15; invariants of
 * `company_subscriptions` from db/schema/billing.ts:
 *
 *   paid_until          = latest period_to of the POSTED SUBSCRIPTION payments (null: none)
 *   billing_anchor_day  = day of month the current chain of periods renews on (null with paid_until)
 *   seats               = seats of the period that runs today (+ extra users bought in it)
 *
 * Design decisions (and why):
 * - Seats change only when the period they belong to runs. A SUBSCRIPTION payment for a period that
 *   has not started (paid early) must keep today's seat count: the stored `seats` is what the
 *   organization may use NOW, and nothing would switch it on the renewal day (no scheduler, no
 *   stored "next seats"). So: fewer users = the renewal recorded once its period has started (the
 *   renewal day or grace); more users now = EXTRA_SEATS first. Nothing is lost: grace days are part
 *   of the next period (`renewalPeriod`).
 * - A Razorpay charge is money already taken, so no rule here refuses it (`charge`, owner
 *   2026-12-29). One for another number of users than now, for a period that has not started, is
 *   recorded for that period with the users it paid for, and the organization keeps the higher of
 *   the two numbers. The first charge of a Razorpay subscription has its own period rule
 *   (core/billing/online-period.ts).
 * - EXTRA_SEATS is refused when a later period is already paid: that payment was for the old count,
 *   and the new seats would carry into it unpaid.
 * - Only the latest payment of a chain can be cancelled (SUBSCRIPTION: the latest period, with no
 *   EXTRA_SEATS left inside it; EXTRA_SEATS: the latest in its period, with no later period paid),
 *   so the paid periods never get a hole and the facts can be worked out again from what is left.
 */
import {
  addDaysIso,
  isoDateParts,
  MAX_PERIOD_MONTHS,
  monthlyPrice,
  nextPeriod,
  paiseToMoney,
  periodPrice,
  proRataExtraSeats,
  renewalPeriod,
  TRIAL_SEATS,
  type SubscriptionPaymentKind,
} from '@erp/shared';
import { firstOnlinePeriod } from '../../../core/billing/online-period.js';
import { AppError, fieldErrors } from '../../../core/http/app-error.js';

/** A POSTED payment as the rules need it. */
export interface PostedPayment {
  id: string;
  number: string;
  kind: SubscriptionPaymentKind;
  seats: number;
  periodFrom: string;
  periodTo: string;
  createdAt: Date;
}

/** The stored facts payments change. */
export interface BillingFacts {
  paidUntil: string | null;
  billingAnchorDay: number | null;
  seats: number;
}

export interface PaymentPlan {
  kind: SubscriptionPaymentKind;
  seats: number;
  months: number;
  receivedOn: string;
  periodFrom: string;
  periodTo: string;
  /** The price the rules give, WITHOUT GST (2 decimals); payments/payment-gst.ts adds the GST. */
  suggestedAmount: string;
  currentSeats: number;
  startsNewPeriod: boolean;
  proRata: { monthlyDifference: number; days: number; periodDays: number } | null;
  /** The facts after the payment is recorded. */
  after: BillingFacts;
}

export interface PlanInput {
  facts: BillingFacts;
  /** Every POSTED payment of the organization. */
  posted: readonly PostedPayment[];
  /** Today in India. */
  today: string;
  kind: SubscriptionPaymentKind;
  seats: number;
  months: number;
  receivedOn: string;
  /** Set for a captured Razorpay charge; `first` = the first one of its Razorpay subscription. */
  charge?: { first: boolean } | undefined;
}

const refuse = (message: string): AppError => new AppError('not_allowed', message);

function rupees(amount: number): string {
  return paiseToMoney(BigInt(amount) * 100n);
}

function usersText(seats: number): string {
  return seats === 1 ? '1 user' : `${String(seats)} users`;
}

function assertReceivedOn(receivedOn: string, today: string): void {
  if (receivedOn > today) {
    throw fieldErrors([
      { path: 'receivedOn', message: 'The received date cannot be after today.' },
    ]);
  }
}

function subscriptions(posted: readonly PostedPayment[]): PostedPayment[] {
  return posted
    .filter((p) => p.kind === 'SUBSCRIPTION')
    .sort((a, b) => (a.periodFrom < b.periodFrom ? -1 : a.periodFrom > b.periodFrom ? 1 : 0));
}

/** Newest first: later start, then later entry. */
function byLatest(a: PostedPayment, b: PostedPayment): number {
  if (a.periodFrom !== b.periodFrom) return a.periodFrom < b.periodFrom ? 1 : -1;
  return b.createdAt.getTime() - a.createdAt.getTime();
}

/** The POSTED SUBSCRIPTION payment whose period contains `day`; null when none. */
export function periodPaymentOn(
  posted: readonly PostedPayment[],
  day: string,
): PostedPayment | null {
  const covering = subscriptions(posted).filter((p) => p.periodFrom <= day && day <= p.periodTo);
  return covering.at(-1) ?? null;
}

function wholeMonths(anchorDay: number, from: string, to: string): number | null {
  for (let months = 1; months <= MAX_PERIOD_MONTHS; months += 1) {
    if (nextPeriod({ anchorDay, from, months }).to === to) return months;
  }
  return null;
}

function endsOnRenewalDay(anchorDay: number, from: string, to: string): boolean {
  return wholeMonths(anchorDay, from, to) !== null;
}

/** Months the period `from`..`to` covers for `anchorDay` (1–12). */
export function periodMonths(anchorDay: number, from: string, to: string): number {
  const months = wholeMonths(anchorDay, from, to);
  if (months !== null) return months;
  throw new Error(`Period ${from} – ${to} is not 1–12 months for renewal day ${String(anchorDay)}`);
}

/** `paid_until` and the renewal day from the POSTED SUBSCRIPTION payments (the chain rule). */
export function chainFacts(
  posted: readonly PostedPayment[],
): Pick<BillingFacts, 'paidUntil' | 'billingAnchorDay'> {
  let paidUntil: string | null = null;
  let anchor: number | null = null;
  for (const payment of subscriptions(posted)) {
    // A period that starts the day after the previous one continues the chain (same renewal
    // day); any other start is a fresh start on its own day (renewalPeriod).
    // An online payment on the first day of grace starts afresh on that same day: its period then
    // does not end on the old renewal day.
    const continues =
      paidUntil !== null &&
      anchor !== null &&
      payment.periodFrom === addDaysIso(paidUntil, 1) &&
      endsOnRenewalDay(anchor, payment.periodFrom, payment.periodTo);
    if (!continues) anchor = isoDateParts(payment.periodFrom).day;
    paidUntil = payment.periodTo;
  }
  return { paidUntil, billingAnchorDay: anchor };
}

/** Seats of the latest period that has started by `today` (+ its extra users); trial seats if none. */
export function seatsFromPayments(posted: readonly PostedPayment[], today: string): number {
  const started = subscriptions(posted).filter((p) => p.periodFrom <= today);
  const period = started.at(-1);
  if (!period) return TRIAL_SEATS;
  const extra = posted
    .filter(
      (p) =>
        p.kind === 'EXTRA_SEATS' &&
        p.periodTo === period.periodTo &&
        p.periodFrom >= period.periodFrom &&
        p.periodFrom <= today,
    )
    .sort(byLatest)[0];
  return extra?.seats ?? period.seats;
}

function planSubscription(input: PlanInput): PaymentPlan {
  const { facts, today, seats, months, receivedOn, charge } = input;
  const periodRule = charge?.first === true ? firstOnlinePeriod : renewalPeriod;
  const renewal = periodRule({
    receivedOn,
    paidUntil: facts.paidUntil,
    billingAnchorDay: facts.billingAnchorDay,
    months,
  });
  const { period } = renewal;
  const started = period.from <= today;
  if (!started && seats !== facts.seats && !charge) {
    throw refuse(
      `This payment is for the period from ${period.from}, which has not started yet, so it must keep today's ${usersText(facts.seats)}. ` +
        `To add users now, record an Extra users payment first. To reduce users, record this payment on or after ${period.from}.`,
    );
  }
  return {
    kind: 'SUBSCRIPTION',
    seats,
    months,
    receivedOn,
    periodFrom: period.from,
    periodTo: period.to,
    suggestedAmount: rupees(periodPrice(seats, months)),
    currentSeats: facts.seats,
    startsNewPeriod: !renewal.continues,
    proRata: null,
    after: {
      paidUntil: period.to,
      billingAnchorDay: renewal.anchorDay,
      seats: started ? seats : Math.max(seats, facts.seats),
    },
  };
}

/** The running paid period for an extra-users change, or a refusal naming what to do instead. */
function runningPeriodFor(input: Pick<PlanInput, 'posted' | 'today' | 'seats'>): PostedPayment {
  const running = periodPaymentOn(input.posted, input.today);
  if (!running) {
    throw refuse(
      `No paid period is running today, so there is nothing to add users to. Record a Subscription payment for ${usersText(input.seats)} instead.`,
    );
  }
  const later = subscriptions(input.posted).find((p) => p.periodFrom > running.periodTo);
  if (later) {
    throw refuse(
      `The next period (from ${later.periodFrom}) is already paid for ${usersText(later.seats)} by ${later.number}. ` +
        `Cancel that payment first, add the users, then record it again for the new number of users.`,
    );
  }
  return running;
}

function assertMoreSeats(current: number, requested: number): void {
  if (requested === current) throw refuse(`The organization already has ${usersText(current)}.`);
  if (requested < current) {
    throw refuse(
      `Fewer users take effect from the next period: record the next Subscription payment for ${usersText(requested)} once that period has started.`,
    );
  }
}

function planExtraSeats(input: PlanInput): PaymentPlan {
  const { facts, seats, receivedOn } = input;
  assertMoreSeats(facts.seats, seats);
  const running = runningPeriodFor(input);
  if (receivedOn < running.periodFrom) {
    throw fieldErrors([
      {
        path: 'receivedOn',
        message: `Extra users are charged from the received date, which must be inside the running period (${running.periodFrom} – ${running.periodTo}).`,
      },
    ]);
  }
  const difference = monthlyPrice(seats) - monthlyPrice(facts.seats);
  if (difference === 0) {
    throw refuse(
      `${usersText(facts.seats)} and ${usersText(seats)} cost the same, so there is nothing to pay: change the number of users without a payment.`,
    );
  }
  if (facts.billingAnchorDay === null) {
    throw new Error('A running paid period without a renewal day (company_subscriptions)');
  }
  const months = periodMonths(facts.billingAnchorDay, running.periodFrom, running.periodTo);
  const charge = proRataExtraSeats({
    currentSeats: facts.seats,
    newSeats: seats,
    period: { from: running.periodFrom, to: running.periodTo },
    periodMonths: months,
    effectiveOn: receivedOn,
  });
  return {
    kind: 'EXTRA_SEATS',
    seats,
    months,
    receivedOn,
    periodFrom: receivedOn,
    periodTo: running.periodTo,
    suggestedAmount: charge.amount,
    currentSeats: facts.seats,
    startsNewPeriod: false,
    proRata: {
      monthlyDifference: charge.monthlyDifference,
      days: charge.days,
      periodDays: charge.periodDays,
    },
    after: { ...facts, seats },
  };
}

/** What a payment covers and costs, and the facts after it (quote and save). */
export function planPayment(input: PlanInput): PaymentPlan {
  assertReceivedOn(input.receivedOn, input.today);
  return input.kind === 'SUBSCRIPTION' ? planSubscription(input) : planExtraSeats(input);
}

export interface CancelInput {
  facts: BillingFacts;
  /** Every POSTED payment of the organization, `target` included. */
  posted: readonly PostedPayment[];
  target: PostedPayment;
  today: string;
}

function assertSubscriptionCancellable(input: CancelInput): void {
  const { posted, target } = input;
  const latest = subscriptions(posted).at(-1);
  if (latest && latest.id !== target.id) {
    throw refuse(
      `Only the latest subscription payment can be cancelled: ${latest.number} (period ${latest.periodFrom} – ${latest.periodTo}) comes after it. Cancel that one first.`,
    );
  }
  const extra = posted.find(
    (p) =>
      p.kind === 'EXTRA_SEATS' &&
      p.periodFrom >= target.periodFrom &&
      p.periodTo <= target.periodTo,
  );
  if (extra) {
    throw refuse(`${extra.number} added users in this period. Cancel it first.`);
  }
}

function assertExtraSeatsCancellable(input: CancelInput): void {
  const { posted, target } = input;
  const laterPeriod = subscriptions(posted).find((p) => p.periodFrom > target.periodTo);
  if (laterPeriod) {
    throw refuse(
      `A later period is already paid by ${laterPeriod.number}. Cancel that payment first.`,
    );
  }
  const laterExtra = posted
    .filter((p) => p.kind === 'EXTRA_SEATS' && p.id !== target.id && p.periodTo === target.periodTo)
    .find((p) => byLatest(p, target) < 0);
  if (laterExtra) {
    throw refuse(`${laterExtra.number} added users after this payment. Cancel it first.`);
  }
}

/**
 * The facts after cancelling `target`, worked out again from the payments that stay POSTED.
 * A SUBSCRIPTION payment whose period has not started never changed the seats, so they stay.
 */
export function planCancel(input: CancelInput): BillingFacts {
  const { target, today } = input;
  if (target.kind === 'SUBSCRIPTION') assertSubscriptionCancellable(input);
  else assertExtraSeatsCancellable(input);
  const remaining = input.posted.filter((p) => p.id !== target.id);
  const untouchedSeats = target.kind === 'SUBSCRIPTION' && target.periodFrom > today;
  return {
    ...chainFacts(remaining),
    seats: untouchedSeats ? input.facts.seats : seatsFromPayments(remaining, today),
  };
}

export interface SeatChangeInput {
  facts: BillingFacts;
  posted: readonly PostedPayment[];
  today: string;
  seats: number;
  /**
   * True while the organization runs on a FREE period the team gave it (status `free`, owner
   * 2026-12-16): nothing is paid, so any number of users is free too.
   */
  inFreePeriod: boolean;
}

/**
 * The seats without a payment:
 * - during a FREE period: any other number of users (1..MAX_SEATS, checked by the input schema);
 *   fewer users than are active is allowed, like a renewal for fewer users: nobody is switched off,
 *   the organization just cannot add or reactivate a user until it is under the limit;
 * - otherwise only more users at the same monthly price during a running paid period (4 → 5
 *   users). Everything else names the payment to record instead.
 */
export function planSeatChange(input: SeatChangeInput): BillingFacts {
  const { facts, seats } = input;
  if (input.inFreePeriod) {
    if (seats === facts.seats) throw refuse(`The organization already has ${usersText(seats)}.`);
    return { ...facts, seats };
  }
  assertMoreSeats(facts.seats, seats);
  runningPeriodFor(input);
  const difference = monthlyPrice(seats) - monthlyPrice(facts.seats);
  if (difference !== 0) {
    throw refuse(
      `Going from ${usersText(facts.seats)} to ${usersText(seats)} costs ₹${String(difference)} more a month: record an Extra users payment (charged for the rest of the period).`,
    );
  }
  return { ...facts, seats };
}
