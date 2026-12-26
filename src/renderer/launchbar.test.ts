import { expect, test } from 'vitest';
import { dropIndex, launchbarRoom, moveIcon } from './launchbar';

const views = ['Explorer', 'Bookmarks', 'Search'];

test('moving an icon puts it at its new place and shifts the others along', () => {
  expect(moveIcon(views, 'Explorer', 2)).toEqual(['Bookmarks', 'Search', 'Explorer']);
  expect(moveIcon(views, 'Search', 0)).toEqual(['Search', 'Explorer', 'Bookmarks']);
  expect(moveIcon(views, 'Bookmarks', 1)).toEqual(views);
});

test('a place past either end is the end, and an icon of the other kind changes nothing', () => {
  expect(moveIcon(views, 'Explorer', 9)).toEqual(['Bookmarks', 'Search', 'Explorer']);
  expect(moveIcon(views, 'Search', -1)).toEqual(['Search', 'Explorer', 'Bookmarks']);
  expect(moveIcon(views, 'New Drawing', 0)).toEqual(views);
});

// Three 40px icons 16px apart, their middles at 20, 76 and 132.
const middles = [20, 76, 132];

test('a dragged icon takes a neighbour’s place once the pointer passes that neighbour’s middle', () => {
  expect(dropIndex(middles, 0, 20)).toBe(0);
  expect(dropIndex(middles, 0, 75)).toBe(0);
  expect(dropIndex(middles, 0, 77)).toBe(1);
  expect(dropIndex(middles, 0, 133)).toBe(2);
  expect(dropIndex(middles, 2, 77)).toBe(2);
  expect(dropIndex(middles, 2, 75)).toBe(1);
  expect(dropIndex(middles, 2, 19)).toBe(0);
});

test('a pointer past the first or last icon, even out of the window, drops at that end', () => {
  expect(dropIndex(middles, 1, -500)).toBe(0);
  expect(dropIndex(middles, 1, 5000)).toBe(2);
});

/** Where six icons land in a window `width` wide with `left` and `right` taken at its ends. */
const spots = (width: number, left: number, right: number) => {
  const { gap, pad, shift } = launchbarRoom(6, width, left, right);
  const group = 6 * (16 + 2 * pad) + 1 + 6 * gap;
  const start = (width - group) / 2 + shift;
  return { gap, pad, start, end: start + group };
};

test('the Launchbar’s icons stay centred in the window, 16px apart, while they have room', () => {
  expect(spots(1100, 262, 262)).toEqual({ gap: 16, pad: 12, start: 381.5, end: 718.5 });
  expect(spots(1100, 106, 72)).toEqual({ gap: 16, pad: 12, start: 381.5, end: 718.5 });
});

test('beside a sidebar that would cover them they move over, then close up', () => {
  // 337px of icons still fit in the 454px left of a Right sidebar.
  expect(spots(720, 106, 262)).toEqual({ gap: 16, pad: 12, start: 121, end: 458 });
  expect(spots(720, 262, 72)).toEqual({ gap: 16, pad: 12, start: 262, end: 599 });
  // Both shown, the Left one at 180px, in the narrowest window that holds them.
  expect(spots(832, 202, 262)).toEqual({ gap: 16, pad: 12, start: 233, end: 570 });
  // At a high Zoom beside a Left sidebar: 301px for them, so 10px between.
  expect(spots(600, 227, 72)).toEqual({ gap: 10, pad: 12, start: 227, end: 528 });
});

test('at the highest Zoom in the narrowest window the icons themselves give way', () => {
  const tight = spots(360, 53, 72);
  expect(tight.gap).toBe(0);
  expect(tight.pad).toBeLessThan(12);
  expect(tight.start).toBeCloseTo(53);
  expect(tight.end).toBeCloseTo(288);
});
