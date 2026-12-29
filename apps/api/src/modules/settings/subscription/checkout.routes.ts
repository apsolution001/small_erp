/**
 * Online subscription payment (contract `billing/checkout.ts`, `CHECKOUT_ROUTES`). The company is
 * always the signed-in user's own; no company id and no amount is accepted from the browser.
 *
 * The writes declare `allowWhenReadOnly`: an expired organization must be able to pay. Each has its
 * own rate limit because it calls Razorpay or is asked repeatedly by the screen (`confirm` every 3
 * seconds while it waits for the webhook, possibly from several people behind one office IP).
 * Saving the billing details and turning auto-renewal off answer the fresh `CheckoutOptions`.
 */
import {
  API_BASE_PATH,
  billingDetailsInputSchema,
  CHECKOUT_ROUTES,
  checkoutConfirmInputSchema,
  checkoutConfirmSchema,
  checkoutOptionsSchema,
  checkoutQuoteRequestSchema,
  checkoutQuoteSchema,
  checkoutSessionSchema,
} from '@erp/shared';
import type { FastifyPluginCallback } from 'fastify';
import { requireAuth } from '../../../core/auth/guard.js';
import type { ZodTypeProvider } from '../../../core/http/validation.js';
import { cancelAutoRenewal } from './auto-renewal.service.js';
import { getCheckoutOptions, saveBillingDetails } from './billing-details.service.js';
import { checkoutContext } from './checkout-context.js';
import { quoteCheckout } from './checkout-quote.js';
import { confirmCheckout, startCheckout } from './checkout.service.js';

/** Config of a write: `perMinute` requests per client IP. */
function writeConfig(perMinute: number) {
  return {
    access: { permission: 'masters.company.edit' },
    allowWhenReadOnly: true,
    rateLimit: { max: perMinute, timeWindow: 60_000 },
  } as const;
}

export const checkoutRoutes: FastifyPluginCallback = (app, _options, done) => {
  const routes = app.withTypeProvider<ZodTypeProvider>();

  routes.get(
    `${API_BASE_PATH}${CHECKOUT_ROUTES.options}`,
    {
      config: { access: { permission: 'masters.company.view' } },
      schema: { response: { 200: checkoutOptionsSchema } },
    },
    (request) => getCheckoutOptions(checkoutContext(request)),
  );

  routes.put(
    `${API_BASE_PATH}${CHECKOUT_ROUTES.billingDetails}`,
    {
      config: writeConfig(30),
      schema: { body: billingDetailsInputSchema, response: { 200: checkoutOptionsSchema } },
    },
    (request) => saveBillingDetails(checkoutContext(request), request.body),
  );

  routes.post(
    `${API_BASE_PATH}${CHECKOUT_ROUTES.quote}`,
    {
      config: writeConfig(120),
      schema: { body: checkoutQuoteRequestSchema, response: { 200: checkoutQuoteSchema } },
    },
    (request) => quoteCheckout(checkoutContext(request), request.body),
  );

  routes.post(
    `${API_BASE_PATH}${CHECKOUT_ROUTES.checkout}`,
    {
      config: writeConfig(20),
      schema: { body: checkoutQuoteRequestSchema, response: { 200: checkoutSessionSchema } },
    },
    (request) => {
      const { name, mobile } = requireAuth(request).user;
      return startCheckout(checkoutContext(request), request.body, { name, mobile }, request.log);
    },
  );

  routes.post(
    `${API_BASE_PATH}${CHECKOUT_ROUTES.confirm}`,
    {
      config: writeConfig(120),
      schema: { body: checkoutConfirmInputSchema, response: { 200: checkoutConfirmSchema } },
    },
    (request) => confirmCheckout(checkoutContext(request), request.body),
  );

  routes.post(
    `${API_BASE_PATH}${CHECKOUT_ROUTES.cancelAutoRenewal}`,
    {
      config: writeConfig(20),
      schema: { response: { 200: checkoutOptionsSchema } },
    },
    (request) => cancelAutoRenewal(checkoutContext(request)),
  );

  done();
};
