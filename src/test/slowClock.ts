import { vi } from 'vitest';

/**
 * Runs `act` on a Mac so busy that every look at the clock comes 30 ms after the last: CodeMirror's
 * parse after a change, which gets 20 ms, is cut short.
 */
export function onSlowClock<T>(act: () => T): T {
  const started = Date.now();
  let looks = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => started + 30 * looks++);
  try {
    return act();
  } finally {
    clock.mockRestore();
  }
}
