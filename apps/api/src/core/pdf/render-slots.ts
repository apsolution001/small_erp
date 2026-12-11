/**
 * A small counting semaphore with a bounded wait list, used by the PDF renderer to cap how many
 * Chromium pages render at once (memory and CPU of the API container). When every slot is busy
 * AND the wait list is full, `acquire` refuses at once instead of letting requests pile up: the
 * caller answers 503 and the user tries again.
 *
 * Pure (no I/O), so it is unit-tested directly.
 */

export class RenderSlotsFullError extends Error {
  override readonly name = 'RenderSlotsFullError';
}

export class RenderSlots {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly maxActive: number,
    private readonly maxWaiting: number,
  ) {
    if (!Number.isInteger(maxActive) || maxActive < 1) throw new Error('maxActive must be >= 1');
    if (!Number.isInteger(maxWaiting) || maxWaiting < 0) throw new Error('maxWaiting must be >= 0');
  }

  /** Slots in use and requests waiting (logs, tests). */
  get load(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.waiting.length };
  }

  /** Runs `task` once a slot is free; the slot is released however `task` ends. */
  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.maxActive) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.waiting.length >= this.maxWaiting) {
      return Promise.reject(new RenderSlotsFullError('Every PDF render slot is busy'));
    }
    // The releasing task hands its slot straight to the next waiter (`active` stays the same).
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) {
      next();
      return;
    }
    this.active -= 1;
  }
}
