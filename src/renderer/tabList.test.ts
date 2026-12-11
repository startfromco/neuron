import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { commandHold, HOLD } from './tabList';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const meta = { key: 'Meta', repeat: false };

test('holding ⌘ alone shows the Tab list, and letting go hides it', () => {
  const show = vi.fn<(on: boolean) => void>();
  const hold = commandHold(show);
  hold.keydown(meta);
  vi.advanceTimersByTime(HOLD - 1);
  expect(show).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(show).toHaveBeenLastCalledWith(true);
  // Go to Tab n while it shows keeps it showing.
  hold.keydown({ key: '2', repeat: false });
  expect(show).toHaveBeenCalledTimes(1);
  hold.keyup(meta);
  expect(show).toHaveBeenLastCalledWith(false);
});

test('a Shortcut, a ⌘-click or leaving the window calls it off', () => {
  for (const stop of ['key', 'mouse', 'blur'] as const) {
    const show = vi.fn<(on: boolean) => void>();
    const hold = commandHold(show);
    hold.keydown(meta);
    if (stop === 'key') hold.keydown({ key: 's', repeat: false });
    else if (stop === 'mouse') hold.mousedown();
    else hold.blur();
    vi.advanceTimersByTime(HOLD * 2);
    expect(show).not.toHaveBeenCalledWith(true);
  }
});
