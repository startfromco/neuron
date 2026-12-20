import { expect, test } from 'vitest';
import {
  keptBackground,
  ownBackground,
  shownBackground,
  svgOverBackground,
  withOwnBackground,
} from './boardLook';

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

test('a background changed on the board becomes the Drawing’s own; one left alone stays', () => {
  // Left alone: the board still shows what the Drawing's own background shows as.
  expect(keptBackground('#ffffff', 'transparent')).toBe('#ffffff');
  expect(keptBackground('#fff', 'transparent')).toBe('#fff');
  expect(keptBackground('#fffce8', '#fffce8')).toBe('#fffce8');
  // Changed on the board.
  expect(keptBackground('#ffffff', '#fffce8')).toBe('#fffce8');
  expect(keptBackground('#fffce8', '#ffffff')).toBe('#ffffff');
  expect(keptBackground('#fffce8', 'transparent')).toBe('transparent');
});

test('an SVG copied off the board carries the Drawing’s own background, not the transparent one shown', () => {
  const svg = (fill: string) =>
    `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 200" width="340" height="200"><defs><style class="style-fonts"></style></defs><rect x="0" y="0" width="340" height="200" fill="${fill}"></rect><g><path d="M0 0" fill="transparent"></path></g></svg>`;
  expect(svgOverBackground(svg('transparent'), '#ffffff')).toBe(
    svg('#ffffff').replace(
      '<g><path d="M0 0" fill="#ffffff">',
      '<g><path d="M0 0" fill="transparent">',
    ),
  );
  // Only the background: a shape's own transparent fill stays.
  expect(svgOverBackground(svg('transparent'), '#ffffff')).toContain(
    '<path d="M0 0" fill="transparent">',
  );
  // Text that is not an SVG, and an SVG with a background of its own, pass as they are.
  expect(svgOverBackground('fill="transparent"', '#ffffff')).toBe('fill="transparent"');
  expect(svgOverBackground(svg('#fffce8'), '#ffffff')).toBe(svg('#fffce8'));
});

test('plain white chosen on the board is kept as white and shown as the Theme’s canvas again', () => {
  // The board held a chosen colour, then white is chosen on it.
  const own = keptBackground('#fffce8', '#ffffff');
  expect(own).toBe('#ffffff');
  expect(shownBackground(own)).toBe('transparent'); // what the board is then told to show
  // Showing that, the Drawing's own stays white: no change is seen, and no loop.
  expect(keptBackground(own, shownBackground(own))).toBe('#ffffff');
  // Undo puts the chosen colour back on the board, and it is the Drawing's own again.
  expect(keptBackground(own, '#fffce8')).toBe('#fffce8');
});
