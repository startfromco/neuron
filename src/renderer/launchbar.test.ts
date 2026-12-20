import { expect, test } from 'vitest';
import { dropIndex, moveIcon } from './launchbar';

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
