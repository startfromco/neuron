import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { commandShiftHold, HOLD } from './tabList';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A keydown or keyup as macOS reports it, with the modifiers down at that moment. */
const key = (key: string, mods: { meta?: true; shift?: true; alt?: true } = {}) => ({
  key,
  repeat: false,
  metaKey: !!mods.meta,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt,
  ctrlKey: false,
});

/** Presses ⌘ then ⇧. */
const holdBoth = (hold: ReturnType<typeof commandShiftHold>) => {
  hold.keydown(key('Meta', { meta: true }));
  hold.keydown(key('Shift', { meta: true, shift: true }));
};

test('holding ⌘⇧ alone shows the Tab list, and letting go of ⌘ hides it', () => {
  const show = vi.fn<(on: boolean) => void>();
  const hold = commandShiftHold(show);
  holdBoth(hold);
  vi.advanceTimersByTime(HOLD - 1);
  expect(show).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(show).toHaveBeenLastCalledWith(true);
  // Letting go of ⇧ and pressing ⌘2 (Go to Tab 2) keeps it showing.
  hold.keyup(key('Shift', { meta: true }));
  hold.keydown(key('2', { meta: true }));
  expect(show).toHaveBeenCalledTimes(1);
  hold.keyup(key('Meta'));
  expect(show).toHaveBeenLastCalledWith(false);
});

test('⌘ alone, ⇧ alone or ⌘⌥⇧ never shows it', () => {
  for (const press of [
    [key('Meta', { meta: true })],
    [key('Shift', { shift: true })],
    [
      key('Alt', { alt: true }),
      key('Meta', { meta: true, alt: true }),
      key('Shift', { meta: true, shift: true, alt: true }),
    ],
  ]) {
    const show = vi.fn<(on: boolean) => void>();
    const hold = commandShiftHold(show);
    for (const e of press) hold.keydown(e);
    vi.advanceTimersByTime(HOLD * 2);
    expect(show).not.toHaveBeenCalledWith(true);
  }
});

test('a Shortcut, a click, letting go of ⇧ or leaving the window calls it off', () => {
  for (const stop of ['key', 'mouse', 'shift', 'blur'] as const) {
    const show = vi.fn<(on: boolean) => void>();
    const hold = commandShiftHold(show);
    holdBoth(hold);
    if (stop === 'key') hold.keydown(key('p', { meta: true, shift: true }));
    else if (stop === 'mouse') hold.mousedown();
    else if (stop === 'shift') hold.keyup(key('Shift', { meta: true }));
    else hold.blur();
    vi.advanceTimersByTime(HOLD * 2);
    expect(show).not.toHaveBeenCalledWith(true);
  }
});
