/**
 * What every online-payment service function receives, and the two checks they share.
 * `razorpay` is null while the server has no Razorpay keys.
 */
import type { FastifyRequest } from 'fastify';
import { AppError } from '../../../core/http/app-error.js';
import { RazorpayError, type RazorpayClient } from '../../../core/razorpay/razorpay-client.js';
import { serviceContext, type ServiceContext } from '../../../core/tenant/request-scope.js';

export interface CheckoutContext extends ServiceContext {
  razorpay: RazorpayClient | null;
}

export function checkoutContext(request: FastifyRequest): CheckoutContext {
  return { ...serviceContext(request), razorpay: request.server.razorpay };
}

export function requireRazorpay(ctx: CheckoutContext): RazorpayClient {
  if (!ctx.razorpay) throw new AppError('payments_not_configured');
  return ctx.razorpay;
}

/** Runs Razorpay calls; a failure becomes a clear 503 for the user, with the cause in the log. */
export async function callRazorpay<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof RazorpayError)) throw error;
    throw new AppError(
      'service_unavailable',
      'The payment service did not answer. Try again in a few minutes.',
      undefined,
      { cause: error },
    );
  }
}
