import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { commandHold, fitSidebars, widthAfterDrag, widthToSave, isDrag, HOLD } from './sidebar';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const meta = { key: 'Meta', repeat: false };

test('holding ⌘ alone shows the hints, and letting go hides them', () => {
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

test('dragging an edge moves its width with the pointer, in whole pixels, within its limits', () => {
  expect(widthAfterDrag('left', 240, 60.4)).toBe(300);
  expect(widthAfterDrag('left', 240, -100)).toBe(180);
  expect(widthAfterDrag('left', 240, 500)).toBe(400);
  expect(widthAfterDrag('left', 400, -0.6)).toBe(399);
  // The Right sidebar's edge is its left one: the pointer moving left widens it.
  expect(widthAfterDrag('right', 240, -60.4)).toBe(300);
  expect(widthAfterDrag('right', 300, 500)).toBe(240);
  expect(widthAfterDrag('right', 240, -500)).toBe(400);
  // It never takes more than there is room for.
  expect(widthAfterDrag('right', 240, -500, 310)).toBe(310);
});

test('a drag saves the width it ends on, but one to the right never narrows the Setting', () => {
  // Shown at its Setting, the drag's end is saved either way.
  expect(widthToSave(240, 240, 300)).toBe(300);
  expect(widthToSave(240, 240, 200)).toBe(200);
  // In a narrow window, shown at 200 of 320: left saves what shows, right keeps the Setting.
  expect(widthToSave(320, 200, 190)).toBe(190);
  expect(widthToSave(320, 200, 260)).toBe(320);
  expect(widthToSave(320, 200, 360)).toBe(360);
});

test('a press that moves under the threshold is a click, not a drag', () => {
  expect(isDrag(2.9)).toBe(false);
  expect(isDrag(-2.9)).toBe(false);
  expect(isDrag(3)).toBe(true);
  expect(isDrag(-3)).toBe(true);
});

/** What each sidebar gets in a window `width` wide, with these widths and shown states. */
const fit = (
  width: number,
  left: [width: number, shown: boolean],
  right: [width: number, shown: boolean],
) => {
  const f = fitSidebars(
    width,
    { width: left[0], shown: left[1] },
    { width: right[0], shown: right[1] },
  );
  const say = ({ width, column }: { width: number; column: boolean }) =>
    `${width} ${column ? 'column' : 'floats'}`;
  return [say(f.left), say(f.right)];
};

test('hidden, both sidebars float at their widths; shown with room, each takes a column', () => {
  expect(fit(1100, [240, false], [240, false])).toEqual(['240 floats', '240 floats']);
  expect(fit(1100, [300, true], [320, false])).toEqual(['300 column', '320 floats']);
  expect(fit(1100, [300, false], [320, true])).toEqual(['300 floats', '320 column']);
  expect(fit(1100, [240, true], [240, true])).toEqual(['240 column', '240 column']);
});

test('the Left sidebar alone narrows so the Panes keep 360px', () => {
  // 26px goes to its padding, border, inset and gap.
  expect(fit(786, [400, true], [240, false])[0]).toBe('400 column');
  expect(fit(785, [400, true], [240, false])[0]).toBe('399 column');
  expect(fit(480, [240, true], [240, false])[0]).toBe('94 column');
  expect(fit(360, [240, true], [240, false])[0]).toBe('0 column');
});

test('with both shown, the Left one narrows to 180px, then the Right one floats', () => {
  // 360 for the Panes, 266 for each sidebar.
  expect(fit(892, [240, true], [240, true])).toEqual(['240 column', '240 column']);
  expect(fit(891, [240, true], [240, true])).toEqual(['239 column', '240 column']);
  expect(fit(832, [240, true], [240, true])).toEqual(['180 column', '240 column']);
  // Out of the way, it leaves the Left one all it has alone.
  expect(fit(831, [240, true], [240, true])).toEqual(['240 column', '240 floats']);
  expect(fit(720, [400, true], [240, true])).toEqual(['334 column', '240 floats']);
});

test('the Right sidebar never narrows: alone in a window too narrow for it, it floats', () => {
  expect(fit(786, [240, false], [400, true])[1]).toBe('400 column');
  expect(fit(785, [240, false], [400, true])[1]).toBe('400 floats');
  expect(fit(626, [240, false], [240, true])[1]).toBe('240 column');
  expect(fit(625, [240, false], [240, true])[1]).toBe('240 floats');
});

test('a floating Right sidebar wider than the window stays inside it', () => {
  expect(fit(360, [240, false], [400, false])[1]).toBe('334 floats');
});

test('a Right sidebar in its column can be dragged as wide as it can stay there', () => {
  const max = (width: number, left: boolean, right = true) =>
    fitSidebars(width, { width: 300, shown: left }, { width: 240, shown: right }).right.max;
  // Beside a Left sidebar that has given all it can.
  expect(max(900, true)).toBe(308);
  expect(max(700, false)).toBe(314);
  expect(max(2000, true)).toBe(400);
  // Floating, only its own limits hold it.
  expect(max(900, true, false)).toBe(400);
});
