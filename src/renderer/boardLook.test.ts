import { expect, test } from 'vitest';
import { ownBackground, shownBackground, withOwnBackground } from './boardLook';

test('a plain white background shows as the Theme’s canvas, so a Drawing takes the Theme', () => {
  for (const white of ['#fff', '#ffffff', '#FFFFFF', '#ffff', '#ffffffff', 'white', ' #fff '])
    expect(shownBackground(white)).toBe('transparent');
});

test('a background chosen in another tool is the Drawing’s own and shows as it is', () => {
  for (const own of ['#fffce8', '#000000', '#1e1e1e', 'transparent', 'rgba(255,255,255,0.5)'])
    expect(shownBackground(own)).toBe(own);
});

test('what is saved carries the file’s own background, never what is shown', () => {
  const shown = { viewBackgroundColor: 'transparent', gridSize: 20 };
  expect(withOwnBackground(shown, '#ffffff')).toEqual({
    viewBackgroundColor: '#ffffff',
    gridSize: 20,
  });
  expect(shown.viewBackgroundColor).toBe('transparent'); // the board's own state is untouched
});

test('a file that names no background, or one that is not text, has Excalidraw’s white', () => {
  for (const none of [undefined, null, '', '  ', 0, 5, {}])
    expect(ownBackground(none)).toBe('#ffffff');
  expect(ownBackground('#fffce8')).toBe('#fffce8');
});
