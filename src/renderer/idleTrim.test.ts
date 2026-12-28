import { afterEach, describe, expect, test, vi } from 'vitest';
import { idleTrim } from './idleTrim';

afterEach(() => {
  vi.useRealTimers();
});

describe('idleTrim', () => {
  test('stays dormant below threshold and trims once idle past delayMs after crossing threshold', () => {
    vi.useFakeTimers();
    const trim = vi.fn<() => void>();
    const trimmer = idleTrim({ threshold: 1000, delayMs: 1500, trim });

    trimmer.evicted(400);
    trimmer.evicted(500);
    vi.advanceTimersByTime(5000);
    expect(trim).not.toHaveBeenCalled();

    // Crossing threshold schedules a single idle trim after delayMs.
    trimmer.evicted(100);
    vi.advanceTimersByTime(1499);
    expect(trim).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(trim).toHaveBeenCalledTimes(1);

    // Once trimmed, counter resets and future activity does not re-trigger.
    trimmer.activity();
    vi.advanceTimersByTime(5000);
    expect(trim).toHaveBeenCalledTimes(1);
  });

  test('debounces repeated evictions and postpones on user activity', () => {
    vi.useFakeTimers();
    const trim = vi.fn<() => void>();
    const trimmer = idleTrim({ threshold: 100, delayMs: 1500, trim });

    trimmer.evicted(200);
    vi.advanceTimersByTime(1000);
    trimmer.evicted(200); // debounce
    vi.advanceTimersByTime(1000);
    expect(trim).not.toHaveBeenCalled();

    // Activity resets the quiet window so typing/scrolling is never interrupted.
    trimmer.activity();
    vi.advanceTimersByTime(1400);
    expect(trim).not.toHaveBeenCalled();

    trimmer.activity();
    vi.advanceTimersByTime(1499);
    expect(trim).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(trim).toHaveBeenCalledTimes(1);
  });

  test('cancels a queued idle callback when user activity arrives before it runs', () => {
    vi.useFakeTimers();
    const trim = vi.fn<() => void>();
    let queued: (() => void) | null = null;
    const cancel = vi.fn<() => void>(() => {
      queued = null;
    });
    const trimmer = idleTrim({
      threshold: 100,
      delayMs: 1500,
      trim,
      whenIdle: (run) => {
        queued = run;
        return cancel;
      },
    });

    trimmer.evicted(500);
    vi.advanceTimersByTime(1500);
    expect(queued).not.toBeNull();
    expect(trim).not.toHaveBeenCalled();

    // User starts typing before the idle callback fires: cancel it and wait another quiet window.
    trimmer.activity();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(queued).toBeNull();

    vi.advanceTimersByTime(1500);
    expect(queued).not.toBeNull();
    queued!();
    expect(trim).toHaveBeenCalledTimes(1);
  });

  test('dispose cancels pending timers and idle callbacks', () => {
    vi.useFakeTimers();
    const trim = vi.fn<() => void>();
    const cancel = vi.fn<() => void>();
    const trimmer = idleTrim({
      threshold: 100,
      delayMs: 1500,
      trim,
      whenIdle: () => cancel,
    });

    trimmer.evicted(500);
    trimmer.dispose();
    vi.advanceTimersByTime(5000);
    expect(trim).not.toHaveBeenCalled();

    // Also cancels if already waiting on whenIdle.
    const trimmer2 = idleTrim({
      threshold: 100,
      delayMs: 1500,
      trim,
      whenIdle: () => cancel,
    });
    trimmer2.evicted(500);
    vi.advanceTimersByTime(1500);
    trimmer2.dispose();
    expect(cancel).toHaveBeenCalledTimes(1);

    // Works again if re-used after StrictMode effect cleanup/remount.
    const trim3 = vi.fn<() => void>();
    const trimmer3 = idleTrim({ threshold: 100, delayMs: 1500, trim: trim3 });
    trimmer3.evicted(500);
    trimmer3.dispose();
    trimmer3.evicted(500);
    vi.advanceTimersByTime(1500);
    expect(trim3).toHaveBeenCalledTimes(1);
  });

  test('continuous activity does not churn setTimeout while armed and trims after remaining quiet time', () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    const trim = vi.fn<() => void>();
    const trimmer = idleTrim({ threshold: 100, delayMs: 1500, trim });

    trimmer.evicted(200);
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);

    // Simulate 100 scroll/drag events over 1000 ms: zero extra setTimeout calls during the burst.
    for (let i = 0; i < 100; i++) {
      vi.advanceTimersByTime(10);
      trimmer.activity();
    }
    expect(setTimeoutSpy).toHaveBeenCalledTimes(1);

    // At 1500 ms the single timer fires, sees only 500 ms elapsed since last activity, and re-arms once for 1000 ms.
    vi.advanceTimersByTime(500);
    expect(trim).not.toHaveBeenCalled();
    expect(setTimeoutSpy).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(999);
    expect(trim).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(trim).toHaveBeenCalledTimes(1);
  });

  test('synchronous whenIdle does not leave a stale canceller behind', () => {
    vi.useFakeTimers();
    const trim = vi.fn<() => void>();
    const cancel = vi.fn<() => void>();
    const trimmer = idleTrim({
      threshold: 100,
      delayMs: 1500,
      trim,
      whenIdle: (run) => {
        run();
        return cancel;
      },
    });

    trimmer.evicted(200);
    vi.advanceTimersByTime(1500);
    expect(trim).toHaveBeenCalledTimes(1);
    // Because whenIdle ran synchronously, dispose() must not invoke the stale returned canceller.
    trimmer.dispose();
    expect(cancel).not.toHaveBeenCalled();
  });

  test('evicted cancels an already-queued whenIdle callback and waits another quiet window', () => {
    vi.useFakeTimers();
    const trim = vi.fn<() => void>();
    let queued: (() => void) | null = null;
    const cancel = vi.fn<() => void>(() => {
      queued = null;
    });
    const trimmer = idleTrim({
      threshold: 100,
      delayMs: 1500,
      trim,
      whenIdle: (run) => {
        queued = run;
        return cancel;
      },
    });

    trimmer.evicted(500);
    vi.advanceTimersByTime(1500);
    expect(queued).not.toBeNull();
    expect(trim).not.toHaveBeenCalled();

    // Another eviction arrives while waiting on whenIdle: cancels the queued callback and re-arms delayMs.
    trimmer.evicted(200);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(queued).toBeNull();

    vi.advanceTimersByTime(1499);
    expect(queued).toBeNull();
    vi.advanceTimersByTime(1);
    expect(queued).not.toBeNull();
    queued!();
    expect(trim).toHaveBeenCalledTimes(1);
  });
});
