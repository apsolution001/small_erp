/**
 * The save queue of the dashboard layout (no React, unit-testable with fake timers):
 * - debounced: `schedule` sends once the user paused for `delayMs`, not once per drag;
 * - one request at a time, newest wins: a layout scheduled while a save runs is sent right after
 *   it, so an older layout can never land after a newer one;
 * - `flush` sends a waiting layout now (Done, leaving the page);
 * - `settle` drops a waiting layout and resolves once no save runs (a reset must come after it);
 * - a failed save is kept for `retry` and reported through `onFailedChange`.
 */
export interface SaveQueueOptions<T> {
  save: (value: T) => Promise<unknown>;
  delayMs: number;
  onFailedChange: (failed: boolean) => void;
}

export interface SaveQueue<T> {
  schedule: (value: T) => void;
  flush: () => void;
  settle: () => Promise<void>;
  retry: () => void;
  /** True while a layout waits for the pause to end. */
  hasWaiting: () => boolean;
}

export function createSaveQueue<T>(options: SaveQueueOptions<T>): SaveQueue<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { value: T } | null = null;
  let lastFailed: { value: T } | null = null;
  let running: Promise<void> | null = null;

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const markFailed = (entry: { value: T } | null) => {
    lastFailed = entry;
    options.onFailedChange(entry !== null);
  };

  function flush(): void {
    clearTimer();
    if (running !== null || waiting === null) return;
    const entry = waiting;
    waiting = null;
    running = options
      .save(entry.value)
      .then(
        () => {
          markFailed(null);
        },
        () => {
          markFailed(entry);
        },
      )
      .finally(() => {
        running = null;
        if (waiting !== null) flush();
      });
  }

  return {
    schedule(value) {
      waiting = { value };
      clearTimer();
      timer = setTimeout(flush, options.delayMs);
    },
    flush,
    async settle() {
      clearTimer();
      waiting = null;
      markFailed(null);
      while (running !== null) await running;
    },
    retry() {
      if (waiting === null && lastFailed !== null) waiting = lastFailed;
      flush();
    },
    hasWaiting: () => timer !== null,
  };
}
