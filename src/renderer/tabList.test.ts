import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { commandHold, widthAfterDrag, HOLD } from './tabList';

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
    else hold.blur(windowBlur);
    vi.advanceTimersByTime(HOLD * 2);
    expect(show).not.toHaveBeenCalledWith(true);
  }
});

test('calling the hold off hides it, and it stays off while ⌘ stays down', () => {
  // Showing: a Row menu closes after its caps were read.
  const show = vi.fn<(on: boolean) => void>();
  const hold = commandHold(show);
  hold.keydown(meta);
  vi.advanceTimersByTime(HOLD);
  hold.off();
  expect(show).toHaveBeenLastCalledWith(false);
  vi.advanceTimersByTime(HOLD * 2);
  expect(show).toHaveBeenLastCalledWith(false);
  // Not yet showing: it never shows.
  const early = vi.fn<(on: boolean) => void>();
  const pending = commandHold(early);
  pending.keydown(meta);
  pending.off();
  vi.advanceTimersByTime(HOLD * 2);
  expect(early).not.toHaveBeenCalledWith(true);
});

/** A blur as the window's capture listener sees it: the window's own, or an element's inside it. */
const windowBlur = { target: 'window', currentTarget: 'window' } as unknown as Event;
const elementBlur = { target: 'row', currentTarget: 'window' } as unknown as Event;

test('focus moving inside the window keeps the hold; the window losing focus ends it', () => {
  const show = vi.fn<(on: boolean) => void>();
  const hold = commandHold(show);
  hold.keydown(meta);
  hold.blur(elementBlur);
  vi.advanceTimersByTime(HOLD);
  expect(show).toHaveBeenLastCalledWith(true);
  // A Row menu opening, or the pointer moving over its entries, moves focus.
  hold.blur(elementBlur);
  expect(show).toHaveBeenLastCalledWith(true);
  hold.blur(windowBlur);
  expect(show).toHaveBeenLastCalledWith(false);
});

test('dragging the edge moves the width with the pointer, in whole pixels, held to 180 to 400', () => {
  expect(widthAfterDrag(240, 60.4)).toBe(300);
  expect(widthAfterDrag(240, -100)).toBe(180);
  expect(widthAfterDrag(240, 500)).toBe(400);
  expect(widthAfterDrag(400, -0.6)).toBe(399);
});
