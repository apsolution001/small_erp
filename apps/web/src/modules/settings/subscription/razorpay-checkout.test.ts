/** Loading Razorpay's script: once, only when asked, and a clear message when it is blocked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeScript {
  src?: string;
  async?: boolean;
  onload?: () => void;
  onerror?: () => void;
  remove: () => void;
}

const Checkout = function Checkout() {
  return undefined;
};
let scripts: FakeScript[];
let removed: number;
let fakeWindow: { Razorpay?: unknown };

beforeEach(() => {
  vi.resetModules();
  scripts = [];
  removed = 0;
  fakeWindow = {};
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', {
    createElement: (): FakeScript => ({
      remove: () => {
        removed += 1;
      },
    }),
    head: { append: (script: FakeScript) => scripts.push(script) },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const load = () => import('./razorpay-checkout');

describe('positive cases', () => {
  it("adds Razorpay's own script and gives its constructor", async () => {
    const { loadRazorpay } = await load();
    const loading = loadRazorpay();
    expect(scripts.map((s) => s.src)).toEqual(['https://checkout.razorpay.com/v1/checkout.js']);
    fakeWindow.Razorpay = Checkout;
    scripts[0]?.onload?.();
    await expect(loading).resolves.toBe(Checkout);
  });

  it('adds nothing when the script is already there', async () => {
    fakeWindow.Razorpay = Checkout;
    const { loadRazorpay } = await load();
    await expect(loadRazorpay()).resolves.toBe(Checkout);
    expect(scripts).toHaveLength(0);
  });
});

describe('negative cases', () => {
  it('says the script is blocked and removes it', async () => {
    const { loadRazorpay, CHECKOUT_BLOCKED_MESSAGE } = await load();
    const loading = loadRazorpay();
    scripts[0]?.onerror?.();
    await expect(loading).rejects.toThrow(CHECKOUT_BLOCKED_MESSAGE);
    expect(removed).toBe(1);
  });

  it('fails when the script loads without giving Razorpay', async () => {
    const { loadRazorpay, CHECKOUT_BLOCKED_MESSAGE } = await load();
    const loading = loadRazorpay();
    scripts[0]?.onload?.();
    await expect(loading).rejects.toThrow(CHECKOUT_BLOCKED_MESSAGE);
  });
});

describe('edge cases', () => {
  it('adds one script for two calls made while it loads', async () => {
    const { loadRazorpay } = await load();
    const first = loadRazorpay();
    const second = loadRazorpay();
    expect(scripts).toHaveLength(1);
    fakeWindow.Razorpay = Checkout;
    scripts[0]?.onload?.();
    await expect(Promise.all([first, second])).resolves.toEqual([Checkout, Checkout]);
  });

  it('tries again on the next press after a failure', async () => {
    const { loadRazorpay } = await load();
    const first = loadRazorpay();
    scripts[0]?.onerror?.();
    await expect(first).rejects.toThrow();
    const second = loadRazorpay();
    expect(scripts).toHaveLength(2);
    fakeWindow.Razorpay = Checkout;
    scripts[1]?.onload?.();
    await expect(second).resolves.toBe(Checkout);
  });
});
