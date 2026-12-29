/** The pure rules that turn Razorpay's events and payment methods into our own values. */
import { describe, expect, it } from 'vitest';
import {
  gatewayEnvelopeSchema,
  nextStatus,
  paymentModeOf,
  paymentPartSchema,
  statusOfEvent,
} from './gateway-event.schema.js';

const payment = { id: 'pay_1', amount: 23_600, currency: 'INR', method: 'upi', created_at: 1 };
const partOf = (change: object) => ({
  payload: { payment: { entity: { ...payment, ...change } } },
});

describe('positive cases', () => {
  it('maps UPI to UPI, card to CARD and every other method to BANK', () => {
    expect(paymentModeOf('upi')).toBe('UPI');
    expect(paymentModeOf('card')).toBe('CARD');
    for (const method of ['netbanking', 'emandate', 'wallet', 'nach', '']) {
      expect(paymentModeOf(method)).toBe('BANK');
    }
  });

  it('gives each subscription event its state', () => {
    expect(
      ['authenticated', 'activated', 'charged', 'pending', 'halted', 'cancelled', 'completed'].map(
        (name) => statusOfEvent(`subscription.${name}`),
      ),
    ).toEqual(['AUTHENTICATED', 'ACTIVE', 'ACTIVE', 'PENDING', 'HALTED', 'CANCELLED', 'COMPLETED']);
  });
});

describe('negative cases', () => {
  it('has no state for other events', () => {
    for (const type of ['subscription.updated', 'payment.captured', 'constructor', '']) {
      expect(statusOfEvent(type)).toBeUndefined();
    }
  });

  it('refuses a payment with a zero or fractional amount or a wrong id', () => {
    expect(paymentPartSchema.safeParse(partOf({})).success).toBe(true);
    for (const change of [{ amount: 0 }, { amount: 236.5 }, { id: 'order_1' }]) {
      expect(paymentPartSchema.safeParse(partOf(change)).success).toBe(false);
    }
  });

  it('refuses an envelope without a name or a time', () => {
    expect(gatewayEnvelopeSchema.safeParse({ created_at: 1 }).success).toBe(false);
    expect(gatewayEnvelopeSchema.safeParse({ event: 'subscription.charged' }).success).toBe(false);
  });
});

describe('edge cases', () => {
  it('never brings a cancelled or completed subscription back', () => {
    for (const done of ['CANCELLED', 'COMPLETED'] as const) {
      expect(nextStatus(done, 'ACTIVE')).toBe(done);
      expect(nextStatus(done, 'PENDING')).toBe(done);
    }
  });

  it('counts an approval only while the subscription is still waiting', () => {
    expect(nextStatus('CREATED', 'AUTHENTICATED')).toBe('AUTHENTICATED');
    for (const current of ['ACTIVE', 'PENDING', 'HALTED'] as const) {
      expect(nextStatus(current, 'AUTHENTICATED')).toBe(current);
    }
  });

  it('lets a halted subscription become active again', () => {
    expect(nextStatus('HALTED', 'ACTIVE')).toBe('ACTIVE');
  });
});
