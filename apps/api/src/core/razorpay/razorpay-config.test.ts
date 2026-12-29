/** RAZORPAY_* in the config (all three or none) and what `app.razorpay` becomes from it. */
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ConfigError, loadConfig } from '../config/env.js';
import { buildTestApp, TEST_ENV } from '../testing.js';

const KEYS = {
  RAZORPAY_KEY_ID: 'rzp_test_Key1',
  RAZORPAY_KEY_SECRET: 'key-secret-never-shown',
  RAZORPAY_WEBHOOK_SECRET: 'webhook-secret-never-shown',
};
const NAMES = Object.keys(KEYS) as (keyof typeof KEYS)[];

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

function configFailure(env: Record<string, string>): string {
  try {
    loadConfig({ ...TEST_ENV, ...env });
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as ConfigError).message;
  }
  throw new Error('expected a config error');
}

describe('positive cases', () => {
  it('accepts all three keys and builds a client that exposes only the key id', async () => {
    app = await buildTestApp({ env: KEYS });
    expect(app.razorpay?.keyId).toBe('rzp_test_Key1');
    expect(JSON.stringify(app.razorpay)).not.toContain('never-shown');
  });

  it('accepts no keys at all and switches online payment off', async () => {
    app = await buildTestApp();
    expect(app.razorpay).toBeNull();
  });
});

describe('negative cases', () => {
  it('stops the boot when any one of the three keys is missing, naming it', () => {
    for (const missing of NAMES) {
      const env: Record<string, string> = { ...KEYS };
      env[missing] = '';
      const message = configFailure(env);
      expect(message).toContain(`${missing}: set all three RAZORPAY_* values, or none`);
      expect(message).not.toContain('never-shown');
    }
  });

  it('stops the boot when only one key is set', () => {
    for (const only of NAMES) {
      expect(configFailure({ [only]: KEYS[only] })).toContain('set all three RAZORPAY_* values');
    }
  });
});

describe('edge cases', () => {
  it('counts empty and blank values as not set', async () => {
    app = await buildTestApp({
      env: { RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '  ', RAZORPAY_WEBHOOK_SECRET: '' },
    });
    expect(app.razorpay).toBeNull();
  });

  it('keeps an injected null even when the keys are set', async () => {
    app = await buildTestApp({ env: KEYS, deps: { razorpay: null } });
    expect(app.razorpay).toBeNull();
  });
});
