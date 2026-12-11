import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { optionHold, HOLD } from './tabList';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const option = { key: 'Alt', repeat: false };

test('holding ⌥ alone shows the Tab list, and letting go hides it', () => {
  const show = vi.fn<(on: boolean) => void>();
  const hold = optionHold(show);
  hold.keydown(option);
  vi.advanceTimersByTime(HOLD - 1);
  expect(show).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(show).toHaveBeenLastCalledWith(true);
  // Another key while it shows keeps it showing.
  hold.keydown({ key: '2', repeat: false });
  expect(show).toHaveBeenCalledTimes(1);
  hold.keyup(option);
  expect(show).toHaveBeenLastCalledWith(false);
});

test('a Shortcut, a ⌥-click or leaving the window calls it off', () => {
  for (const stop of ['key', 'mouse', 'blur'] as const) {
    const show = vi.fn<(on: boolean) => void>();
    const hold = optionHold(show);
    hold.keydown(option);
    if (stop === 'key') hold.keydown({ key: 's', repeat: false });
    else if (stop === 'mouse') hold.mousedown();
    else hold.blur();
    vi.advanceTimersByTime(HOLD * 2);
    expect(show).not.toHaveBeenCalledWith(true);
  }
});
