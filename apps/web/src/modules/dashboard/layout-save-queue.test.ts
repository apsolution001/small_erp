import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaveQueue } from './layout-save-queue';

const DELAY = 800;

interface Call {
  value: string;
  resolve: () => void;
  reject: (error: Error) => void;
}

/** A queue whose saves stay pending until the test resolves or rejects them. */
function setUp() {
  const calls: Call[] = [];
  const failed: boolean[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const queue = createSaveQueue<string>({
    delayMs: DELAY,
    onFailedChange: (value) => failed.push(value),
    save: (value) =>
      new Promise<void>((resolve, reject) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const done = () => {
          inFlight -= 1;
        };
        calls.push({
          value,
          resolve: () => {
            done();
            resolve();
          },
          reject: (error) => {
            done();
            reject(error);
          },
        });
      }),
  });
  return {
    queue,
    calls,
    failed,
    maxInFlight: () => maxInFlight,
    sent: () => calls.map((call) => call.value),
  };
}

/** Lets the queue's promise callbacks run. */
const settleMicrotasks = () => vi.advanceTimersByTimeAsync(0);

describe('createSaveQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces: sends once, with the latest value, after the pause', async () => {
    const q = setUp();
    q.queue.schedule('a');
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    q.queue.schedule('b');
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    q.queue.schedule('c');
    expect(q.sent()).toEqual([]);
    expect(q.queue.hasWaiting()).toBe(true);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(q.sent()).toEqual(['c']);
    expect(q.queue.hasWaiting()).toBe(false);
  });

  it('one request at a time: a layout scheduled during a save goes right after it', async () => {
    const q = setUp();
    q.queue.schedule('first');
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(q.sent()).toEqual(['first']);

    q.queue.schedule('second');
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    // Still only one request: 'second' waits for 'first' to finish.
    expect(q.sent()).toEqual(['first']);

    q.calls[0]?.resolve();
    await settleMicrotasks();
    expect(q.sent()).toEqual(['first', 'second']);
    expect(q.maxInFlight()).toBe(1);
  });

  it('newest wins: of several layouts scheduled during a save only the last is sent', async () => {
    const q = setUp();
    q.queue.schedule('v1');
    await vi.advanceTimersByTimeAsync(DELAY);
    q.queue.schedule('v2');
    q.queue.schedule('v3');
    await vi.advanceTimersByTimeAsync(DELAY);
    q.queue.schedule('v4');
    q.calls[0]?.resolve();
    await settleMicrotasks();
    expect(q.sent()).toEqual(['v1', 'v4']);
    q.calls[1]?.resolve();
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(q.sent()).toEqual(['v1', 'v4']);
  });

  it('flush sends a waiting layout now; with nothing waiting it sends nothing', async () => {
    const q = setUp();
    q.queue.flush();
    expect(q.sent()).toEqual([]);
    q.queue.schedule('now');
    q.queue.flush();
    expect(q.sent()).toEqual(['now']);
    expect(q.queue.hasWaiting()).toBe(false);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(q.sent()).toEqual(['now']);
  });

  it('a failed save is reported and retry sends it again; success clears the failure', async () => {
    const q = setUp();
    q.queue.schedule('layout');
    await vi.advanceTimersByTimeAsync(DELAY);
    q.calls[0]?.reject(new Error('offline'));
    await settleMicrotasks();
    expect(q.failed).toEqual([true]);

    q.queue.retry();
    expect(q.sent()).toEqual(['layout', 'layout']);
    q.calls[1]?.resolve();
    await settleMicrotasks();
    expect(q.failed).toEqual([true, false]);
  });

  it('retry prefers a newer waiting layout over the failed one', async () => {
    const q = setUp();
    q.queue.schedule('old');
    await vi.advanceTimersByTimeAsync(DELAY);
    q.calls[0]?.reject(new Error('offline'));
    await settleMicrotasks();
    q.queue.schedule('new');
    q.queue.retry();
    expect(q.sent()).toEqual(['old', 'new']);
  });

  it('retry with nothing failed and nothing waiting sends nothing', async () => {
    const q = setUp();
    q.queue.retry();
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(q.sent()).toEqual([]);
  });

  it('settle drops a waiting layout and resolves only once the running save ends', async () => {
    const q = setUp();
    q.queue.schedule('running');
    await vi.advanceTimersByTimeAsync(DELAY);
    q.queue.schedule('dropped');

    let settled = false;
    const settling = q.queue.settle().then(() => {
      settled = true;
    });
    await settleMicrotasks();
    expect(settled).toBe(false);

    q.calls[0]?.resolve();
    await settling;
    expect(settled).toBe(true);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(q.sent()).toEqual(['running']);
    expect(q.queue.hasWaiting()).toBe(false);
  });

  it('settle with nothing running resolves at once and clears a failure', async () => {
    const q = setUp();
    q.queue.schedule('x');
    await vi.advanceTimersByTimeAsync(DELAY);
    q.calls[0]?.reject(new Error('offline'));
    await settleMicrotasks();
    await q.queue.settle();
    expect(q.failed.at(-1)).toBe(false);
    q.queue.retry();
    expect(q.sent()).toEqual(['x']);
  });

  it('a save that fails while settle waits is not retried afterwards (a reset follows settle)', async () => {
    const q = setUp();
    q.queue.schedule('before-reset');
    await vi.advanceTimersByTimeAsync(DELAY);
    const settling = q.queue.settle();
    q.calls[0]?.reject(new Error('offline'));
    await settling;
    // After settle the caller resets the layout; Retry must never send the pre-reset layout.
    expect(q.failed.at(-1)).toBe(false);
    q.queue.retry();
    expect(q.sent()).toEqual(['before-reset']);
  });
});
