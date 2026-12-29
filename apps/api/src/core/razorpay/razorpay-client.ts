/**
 * The few Razorpay calls the subscription checkout needs, over plain `fetch` (stack lock: no SDK).
 * Docs: razorpay.com/docs/api/payments/subscriptions (checked 2026-12-29).
 *
 * - Basic auth with the key id and secret; every call gives up after 15 seconds.
 * - Every answer is checked with zod: only the fields we use, extra ones are ignored.
 * - A failure is always a `RazorpayError`. It carries the HTTP status and Razorpay's own
 *   description, never the request headers, the keys or the body we sent, so it is safe to log.
 * - Nothing is retried here: a repeated "create" could make two subscriptions.
 */
import type { BillingInterval } from '@erp/shared';
import { z } from 'zod';
import {
  isValidCheckoutSignature,
  isValidWebhookSignature,
  type CheckoutSignatureInput,
} from './razorpay-signature.js';

const API_URL = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 15_000;
const DESCRIPTION_MAX = 300;

/** Razorpay's plan `period` for our intervals (`interval` is always 1). */
const PLAN_PERIODS: Readonly<Record<BillingInterval, string>> = {
  MONTHLY: 'monthly',
  YEARLY: 'yearly',
};

/** States after which a subscription never charges again. */
const FINISHED_STATUSES: ReadonlySet<string> = new Set(['cancelled', 'completed', 'expired']);

export function isFinishedAtRazorpay(status: string): boolean {
  return FINISHED_STATUSES.has(status);
}

const planSchema = z.object({ id: z.string().startsWith('plan_') });
const subscriptionSchema = z.object({
  id: z.string().startsWith('sub_'),
  /** created / authenticated / active / pending / halted / cancelled / completed / expired … */
  status: z.string().min(1),
});
/** Only what tells whether money was taken. */
const invoicesSchema = z.object({
  items: z.array(
    z.object({
      status: z.string(),
      payment_id: z.string().nullish(),
      order_id: z.string().nullish(),
    }),
  ),
});
const paymentsSchema = z.object({
  items: z.array(z.object({ id: z.string(), status: z.string() })),
});
/** The bank has said yes: captured, or about to be. */
const TAKEN_STATUSES: ReadonlySet<string> = new Set(['authorized', 'captured']);

const errorSchema = z.object({ error: z.object({ description: z.string() }) });

export type RazorpaySubscription = z.infer<typeof subscriptionSchema>;

export class RazorpayError extends Error {
  override readonly name = 'RazorpayError';

  constructor(
    message: string,
    /** HTTP status of the answer; null when there was none (network, timeout) or it was unusable. */
    readonly status: number | null,
  ) {
    super(message);
  }
}

export interface CreatePlanInput {
  interval: BillingInterval;
  amountPaise: number;
  name: string;
}

export interface CreateSubscriptionInput {
  gatewayPlanId: string;
  /** Number of charges before the subscription completes. */
  totalCount: number;
  /** First charge at this moment; null = charged at once, with the approval. */
  startAt: Date | null;
  notes: Readonly<Record<string, string>>;
}

export interface RazorpayClient {
  /** Public by design: the browser needs it to open Checkout. */
  readonly keyId: string;
  createPlan(input: CreatePlanInput): Promise<{ id: string }>;
  createSubscription(input: CreateSubscriptionInput): Promise<RazorpaySubscription>;
  fetchSubscription(gatewaySubscriptionId: string): Promise<RazorpaySubscription>;
  /**
   * The payments (`pay_…`) of a subscription that are authorized or captured. Razorpay has no
   * direct call for this: a subscription has invoices, an invoice has an order, an order has
   * payments. A paid invoice names its payment itself.
   */
  findTakenPaymentIds(gatewaySubscriptionId: string): Promise<string[]>;
  /** Cancels at once. Succeeds too when the subscription is already finished at Razorpay. */
  cancelSubscription(gatewaySubscriptionId: string): Promise<void>;
  verifyCheckoutSignature(input: CheckoutSignatureInput): boolean;
  verifyWebhookSignature(rawBody: Buffer, signature: string): boolean;
}

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

interface ApiRequest {
  method: 'GET' | 'POST';
  path: string;
  body?: object;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function send(
  authorization: string,
  { method, path, body }: ApiRequest,
): Promise<{ status: number; answer: unknown }> {
  try {
    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        authorization,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, answer: parseJson(await response.text()) };
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unknown error';
    throw new RazorpayError(`Razorpay ${method} ${path}: no answer (${reason})`, null);
  }
}

async function call<T>(
  authorization: string,
  schema: z.ZodType<T>,
  request: ApiRequest,
): Promise<T> {
  const label = `Razorpay ${request.method} ${request.path}`;
  const { status, answer } = await send(authorization, request);
  if (status < 200 || status > 299) {
    const failure = errorSchema.safeParse(answer);
    const description = failure.success ? failure.data.error.description : 'no description';
    throw new RazorpayError(
      `${label}: HTTP ${String(status)}, ${description.slice(0, DESCRIPTION_MAX)}`,
      status,
    );
  }
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw new RazorpayError(`${label}: unexpected answer`, null);
  return parsed.data;
}

async function findTakenPaymentIds(authorization: string, id: string): Promise<string[]> {
  const invoices = await call(authorization, invoicesSchema, {
    method: 'GET',
    path: `/invoices?subscription_id=${encodeURIComponent(id)}`,
  });
  const taken = await Promise.all(
    invoices.items.map(async (invoice) => {
      if (invoice.status === 'paid' && invoice.payment_id) return [invoice.payment_id];
      if (!invoice.order_id) return [];
      const payments = await call(authorization, paymentsSchema, {
        method: 'GET',
        path: `/orders/${encodeURIComponent(invoice.order_id)}/payments`,
      });
      return payments.items.filter((one) => TAKEN_STATUSES.has(one.status)).map((one) => one.id);
    }),
  );
  return taken.flat();
}

export function createRazorpayClient(keys: RazorpayKeys): RazorpayClient {
  const authorization = `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`;
  const pathOf = (id: string) => `/subscriptions/${encodeURIComponent(id)}`;
  const post = <T>(schema: z.ZodType<T>, path: string, body: object) =>
    call(authorization, schema, { method: 'POST', path, body });
  const fetchSubscription = (id: string) =>
    call(authorization, subscriptionSchema, { method: 'GET', path: pathOf(id) });

  return {
    keyId: keys.keyId,
    createPlan: ({ interval, amountPaise, name }) =>
      post(planSchema, '/plans', {
        period: PLAN_PERIODS[interval],
        interval: 1,
        item: { name, amount: amountPaise, currency: 'INR' },
      }),
    createSubscription: ({ gatewayPlanId, totalCount, startAt, notes }) =>
      post(subscriptionSchema, '/subscriptions', {
        plan_id: gatewayPlanId,
        total_count: totalCount,
        quantity: 1,
        // Razorpay tells the customer about coming and failed charges and how to change the card.
        customer_notify: true,
        ...(startAt ? { start_at: Math.floor(startAt.getTime() / 1000) } : {}),
        notes,
      }),
    fetchSubscription,
    findTakenPaymentIds: (id) => findTakenPaymentIds(authorization, id),
    cancelSubscription: async (id) => {
      try {
        await post(subscriptionSchema, `${pathOf(id)}/cancel`, { cancel_at_cycle_end: false });
      } catch (error) {
        // Razorpay answers 400 when it is already finished. Ask for the real state instead of
        // matching the error text, which may change.
        if (!(error instanceof RazorpayError) || error.status !== 400) throw error;
        const current = await fetchSubscription(id);
        if (!isFinishedAtRazorpay(current.status)) throw error;
      }
    },
    verifyCheckoutSignature: (input) => isValidCheckoutSignature(keys.keySecret, input),
    verifyWebhookSignature: (rawBody, signature) =>
      isValidWebhookSignature(keys.webhookSecret, rawBody, signature),
  };
}
