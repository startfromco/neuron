import { CLEAN_BYTES } from './noteStates';

/** Quiet time (ms) without user activity before reclaiming evicted Note memory. */
export const IDLE_TRIM_DELAY_MS = 1500;

export type IdleTrimOptions = {
  /** Minimum cumulative evicted Note size (chars) before scheduling a trim. */
  threshold?: number;
  /** Quiet window (ms) after the last eviction or user interaction before trimming. */
  delayMs?: number;
  /** Reclaims cached/unreferenced renderer memory once idle. */
  trim: () => void;
  /** Runs `run` during browser idle time and returns a canceller; defaults to `requestIdleCallback`. */
  whenIdle?: (run: () => void) => () => void;
};

const defaultWhenIdle = (run: () => void): (() => void) => {
  if (typeof globalThis.requestIdleCallback === 'function') {
    const id = globalThis.requestIdleCallback(() => run(), { timeout: 500 });
    return () => globalThis.cancelIdleCallback(id);
  }
  run();
  return () => {};
};

/**
 * Schedules a single renderer memory trim once the page has been idle after evicting enough Note
 * state, postponing immediately on any user interaction so typing and scrolling never see a pause.
 */
export function idleTrim({
  threshold = CLEAN_BYTES,
  delayMs = IDLE_TRIM_DELAY_MS,
  trim,
  whenIdle = defaultWhenIdle,
}: IdleTrimOptions) {
  let pendingBytes = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelIdle: (() => void) | undefined;

  function clearScheduled() {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (cancelIdle) {
      cancelIdle();
      cancelIdle = undefined;
    }
  }

  function schedule() {
    clearScheduled();
    timer = setTimeout(() => {
      timer = undefined;
      cancelIdle = whenIdle(() => {
        cancelIdle = undefined;
        pendingBytes = 0;
        trim();
      });
    }, delayMs);
  }

  return {
    /** Records `bytes` evicted from Note states; arms or debounces the idle trim past `threshold`. */
    evicted(bytes: number) {
      if (bytes <= 0) return;
      pendingBytes += bytes;
      if (pendingBytes >= threshold) schedule();
    },
    /** Postpones any armed idle trim when the user types, clicks or scrolls. */
    activity() {
      if (pendingBytes < threshold) return;
      schedule();
    },
    /** Cancels any pending trim and clears accumulated bytes. */
    dispose() {
      pendingBytes = 0;
      clearScheduled();
    },
  };
}
