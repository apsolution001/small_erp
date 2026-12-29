/**
 * Helpers of the online payment tests (checkout, billing details, auto-renewal, Razorpay webhook):
 * a fake `RazorpayClient` (injected as `AppDependencies.razorpay`, so nothing calls out), an
 * organization ready to pay, and signed webhook deliveries. No test framework imports.
 *
 * The fake checks signatures with the real functions; the helpers here sign with `node:crypto`
 * directly, so a test never asks the code under test what the right signature is.
 */
import { createHmac } from 'node:crypto';
import { checkoutSessionSchema, type CheckoutSession } from '@erp/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createPlatformTestUser } from '../../../core/platform/test-support.js';
import {
  RazorpayError,
  type CreatePlanInput,
  type CreateSubscriptionInput,
  type RazorpayClient,
  type RazorpaySubscription,
} from '../../../core/razorpay/razorpay-client.js';
import {
  isValidCheckoutSignature,
  isValidWebhookSignature,
  type CheckoutSignatureInput,
} from '../../../core/razorpay/razorpay-signature.js';
import {
  auditLog,
  billingEmails,
  companySubscriptions,
  gatewayEvents,
  gatewaySubscriptions,
  subscriptionPayments,
} from '../../../db/schema/index.js';
import { saveTestBillingSettings } from '../../platform/billing-settings/test-support.js';
import { signUpAdmin, type SignedInUser } from '../users/test-support.js';

export const FAKE_KEY_ID = 'rzp_test_FakeKeyId';
export const FAKE_KEY_SECRET = 'fake-key-secret-never-logged';
export const FAKE_WEBHOOK_SECRET = 'fake-webhook-secret-never-logged';

export const CHECKOUT_URL = '/api/settings/subscription/checkout';
export const QUOTE_URL = `${CHECKOUT_URL}/quote`;
export const CONFIRM_URL = `${CHECKOUT_URL}/confirm`;
export const DETAILS_URL = '/api/settings/subscription/billing-details';
export const CANCEL_URL = '/api/settings/subscription/auto-renewal/cancel';
export const WEBHOOK_URL = '/api/webhooks/razorpay';

type FakeCall =
  | 'createPlan'
  | 'createSubscription'
  | 'fetchSubscription'
  | 'findTakenPaymentIds'
  | 'cancelSubscription';

/** Shared by every fake, so ids never repeat inside one test database. */
let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_Fake${String(idCounter)}`;
}

export class FakeRazorpay implements RazorpayClient {
  readonly keyId = FAKE_KEY_ID;
  readonly plans: (CreatePlanInput & { id: string })[] = [];
  readonly subscriptions: (CreateSubscriptionInput & { id: string })[] = [];
  readonly fetched: string[] = [];
  readonly cancelled: string[] = [];
  /** What `fetchSubscription` answers; `created` when not set. */
  readonly statuses = new Map<string, string>();
  /** What `findTakenPaymentIds` answers; none when not set. */
  readonly taken = new Map<string, string[]>();
  /** Calls that fail as if Razorpay did not answer. */
  readonly down = new Set<FakeCall>();
  /** Awaited inside `createSubscription`: lets a test hold two checkouts at the same point. */
  beforeSubscription: (() => Promise<void>) | null = null;

  private assertUp(call: FakeCall): void {
    if (this.down.has(call)) {
      throw new RazorpayError(`Razorpay ${call}: no answer (TimeoutError)`, null);
    }
  }

  createPlan(input: CreatePlanInput): Promise<{ id: string }> {
    return Promise.resolve().then(() => {
      this.assertUp('createPlan');
      const id = nextId('plan');
      this.plans.push({ ...input, id });
      return { id };
    });
  }

  async createSubscription(input: CreateSubscriptionInput): Promise<RazorpaySubscription> {
    this.assertUp('createSubscription');
    const id = nextId('sub');
    this.subscriptions.push({ ...input, id });
    await this.beforeSubscription?.();
    return { id, status: 'created' };
  }

  fetchSubscription(id: string): Promise<RazorpaySubscription> {
    return Promise.resolve().then(() => {
      this.assertUp('fetchSubscription');
      this.fetched.push(id);
      return { id, status: this.statuses.get(id) ?? 'created' };
    });
  }

  findTakenPaymentIds(id: string): Promise<string[]> {
    return Promise.resolve().then(() => {
      this.assertUp('findTakenPaymentIds');
      return this.taken.get(id) ?? [];
    });
  }

  cancelSubscription(id: string): Promise<void> {
    return Promise.resolve().then(() => {
      this.assertUp('cancelSubscription');
      this.cancelled.push(id);
    });
  }

  verifyCheckoutSignature(input: CheckoutSignatureInput): boolean {
    return isValidCheckoutSignature(FAKE_KEY_SECRET, input);
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
    return isValidWebhookSignature(FAKE_WEBHOOK_SECRET, rawBody, signature);
  }
}

export function hmacHex(secret: string, message: string): string {
  return createHmac('sha256', secret).update(message).digest('hex');
}

/** The signature Razorpay Checkout gives the browser. */
export function checkoutSignature(paymentId: string, subscriptionId: string): string {
  return hmacHex(FAKE_KEY_SECRET, `${paymentId}|${subscriptionId}`);
}

/** Saves the seller's GST details (Gujarat, state 24), as the Cipherverse team would. */
export async function saveSellerSettings(app: FastifyInstance): Promise<void> {
  const team = await createPlatformTestUser(app.db);
  await saveTestBillingSettings(app.db, team.id);
}

/** Billing details of a customer in `stateCode` without a GSTIN. */
export function billingDetails(stateCode = '24', email = 'accounts@customer.example.com') {
  return {
    name: 'Customer Traders',
    email,
    gstin: '',
    address: '2 Buyer Street',
    city: 'Surat',
    stateCode,
    pincode: '395001',
  };
}

export interface PayingOrg extends SignedInUser {
  companyId: string;
}

/** A new organization (1-day-old trial, 1 active user) with saved billing details. */
export async function newPayingOrg(
  app: FastifyInstance,
  options: { name?: string; stateCode?: string; details?: boolean } = {},
): Promise<PayingOrg> {
  const admin = await signUpAdmin(app, options.name ?? 'Paying Company');
  if (options.details !== false) {
    const saved = await admin.browser.request({
      method: 'PUT',
      url: DETAILS_URL,
      payload: billingDetails(options.stateCode),
    });
    if (saved.statusCode !== 200) throw new Error(saved.body);
  }
  return { ...admin, companyId: admin.session.company.id };
}

/** Starts a checkout through the real route; throws unless 200. */
export async function startTestCheckout(
  org: PayingOrg,
  seats = 1,
  interval: 'MONTHLY' | 'YEARLY' = 'MONTHLY',
): Promise<CheckoutSession> {
  const response = await org.browser.post(CHECKOUT_URL, { seats, interval });
  if (response.statusCode !== 200) throw new Error(response.body);
  return checkoutSessionSchema.parse(response.json());
}

type Facts = Partial<typeof companySubscriptions.$inferInsert>;

export async function setFacts(app: FastifyInstance, companyId: string, facts: Facts) {
  await app.db
    .update(companySubscriptions)
    .set(facts)
    .where(eq(companySubscriptions.companyId, companyId));
}

export async function factsOf(app: FastifyInstance, companyId: string) {
  const [row] = await app.db
    .select()
    .from(companySubscriptions)
    .where(eq(companySubscriptions.companyId, companyId));
  if (!row) throw new Error('no subscription row');
  return row;
}

export function gatewayRowsOf(app: FastifyInstance, companyId: string) {
  return app.db
    .select()
    .from(gatewaySubscriptions)
    .where(eq(gatewaySubscriptions.companyId, companyId))
    .orderBy(gatewaySubscriptions.createdAt);
}

export async function gatewayRow(app: FastifyInstance, subscriptionId: string) {
  const [row] = await app.db
    .select()
    .from(gatewaySubscriptions)
    .where(eq(gatewaySubscriptions.gatewaySubscriptionId, subscriptionId));
  if (!row) throw new Error(`no gateway subscription ${subscriptionId}`);
  return row;
}

export async function setGatewayStatus(
  app: FastifyInstance,
  subscriptionId: string,
  status: string,
) {
  await app.db
    .update(gatewaySubscriptions)
    .set({ status })
    .where(eq(gatewaySubscriptions.gatewaySubscriptionId, subscriptionId));
}

export function paymentsOf(app: FastifyInstance, companyId: string) {
  return app.db
    .select()
    .from(subscriptionPayments)
    .where(eq(subscriptionPayments.companyId, companyId));
}

export function emailsOf(app: FastifyInstance, companyId: string) {
  return app.db.select().from(billingEmails).where(eq(billingEmails.companyId, companyId));
}

export async function eventOf(app: FastifyInstance, eventId: string) {
  const [row] = await app.db.select().from(gatewayEvents).where(eq(gatewayEvents.eventId, eventId));
  return row;
}

export async function auditActionsOf(app: FastifyInstance, companyId: string): Promise<string[]> {
  const rows = await app.db
    .select({ action: auditLog.action })
    .from(auditLog)
    .where(eq(auditLog.companyId, companyId));
  return rows.map((row) => row.action);
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export interface ChargeOptions {
  subscriptionId: string;
  paymentId: string;
  /** Paise; ₹236.00 (1 user, monthly, GST included) by default. */
  paise?: number;
  currency?: string;
  method?: string;
  /** Seconds: when the event happened and when the money was taken. */
  at?: number;
  paidAt?: number;
}

export function subscriptionEvent(type: string, subscriptionId: string, at = nowSeconds()) {
  return {
    entity: 'event',
    event: type,
    created_at: at,
    payload: { subscription: { entity: { id: subscriptionId } } },
  };
}

export function chargedEvent(options: ChargeOptions) {
  const at = options.at ?? nowSeconds();
  const event = subscriptionEvent('subscription.charged', options.subscriptionId, at);
  const payment = {
    entity: {
      id: options.paymentId,
      amount: options.paise ?? 23_600,
      currency: options.currency ?? 'INR',
      method: options.method ?? 'upi',
      created_at: options.paidAt ?? at,
    },
  };
  return { ...event, payload: { ...event.payload, payment } };
}

/** Posts `body` to the webhook as Razorpay would; `signature: null` leaves the header out. */
export function deliver(
  app: FastifyInstance,
  eventId: string,
  body: object | string,
  options: { signature?: string | null } = {},
): Promise<LightMyRequestResponse> {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const signature =
    options.signature === undefined ? hmacHex(FAKE_WEBHOOK_SECRET, raw) : options.signature;
  return app.inject({
    method: 'POST',
    url: WEBHOOK_URL,
    headers: {
      'content-type': 'application/json',
      'x-razorpay-event-id': eventId,
      ...(signature === null ? {} : { 'x-razorpay-signature': signature }),
    },
    payload: raw,
  });
}
