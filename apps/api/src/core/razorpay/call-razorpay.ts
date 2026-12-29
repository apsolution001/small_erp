/** How features call Razorpay: one place that turns its failures into an answer for the user. */
import { AppError } from '../http/app-error.js';
import { RazorpayError } from './razorpay-client.js';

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
