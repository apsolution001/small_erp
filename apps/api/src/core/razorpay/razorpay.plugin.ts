/**
 * `app.razorpay`: the process's one Razorpay client, registered once by `buildApp`; null while the
 * RAZORPAY_* keys are not set (online payment is off, everything else works). Like the email
 * sender it can be injected (`AppDependencies.razorpay`), so tests use a fake and never call out.
 */
import type { FastifyPluginCallback } from 'fastify';
import fp from 'fastify-plugin';
import type { AppConfig } from '../config/env.js';
import { createRazorpayClient, type RazorpayClient } from './razorpay-client.js';

declare module 'fastify' {
  interface FastifyInstance {
    readonly razorpay: RazorpayClient | null;
  }
}

type RazorpayConfig = Pick<
  AppConfig,
  'RAZORPAY_KEY_ID' | 'RAZORPAY_KEY_SECRET' | 'RAZORPAY_WEBHOOK_SECRET'
>;

export interface RazorpayPluginOptions {
  /** `undefined` = create it from the config; a value or null = use it as is. */
  client: RazorpayClient | null | undefined;
  config: RazorpayConfig;
}

function clientFromConfig(config: RazorpayConfig): RazorpayClient | null {
  const {
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    RAZORPAY_WEBHOOK_SECRET: webhookSecret,
  } = config;
  // The config allows all three or none.
  if (!keyId || !keySecret || !webhookSecret) return null;
  return createRazorpayClient({ keyId, keySecret, webhookSecret });
}

const razorpayPlugin: FastifyPluginCallback<RazorpayPluginOptions> = (app, options, done) => {
  app.decorate(
    'razorpay',
    options.client === undefined ? clientFromConfig(options.config) : options.client,
  );
  done();
};

export default fp(razorpayPlugin, { name: 'erp-razorpay', fastify: '5.x' });
