import { expect, test } from 'vitest';
import { coloursOf, themeOf } from './theme';

const light = {
  canvas: '#fafaf8',
  surface: '#ffffff',
  text: '#1c1c1a',
  textMuted: '#66665f',
  textFaint: '#8e8e87',
  border: '#e2e2de',
  selection: '#e6e6e1',
  focus: '#1c1c1a',
  accent: '#1c1c1a',
  codeBackground: '#f0f0ec',
  searchMatch: '#d9d9d2',
  error: '#3a3a37',
};
const dark = {
  canvas: '#1b1b1a',
  surface: '#232322',
  text: '#e4e4df',
  textMuted: '#a1a19a',
  textFaint: '#73736d',
  border: '#30302e',
  selection: '#3a3a37',
  focus: '#e4e4df',
  accent: '#e4e4df',
  codeBackground: '#252524',
  searchMatch: '#50504b',
  error: '#c9c9c4',
};

const stock = () => themeOf('default', {}).theme;

test('the stock Theme carries the section 18 table', () => {
  expect(coloursOf(stock(), 'light', true)).toEqual({ scheme: 'light', colours: light });
  expect(coloursOf(stock(), 'dark', false)).toEqual({ scheme: 'dark', colours: dark });
});

test('system appearance follows the Mac', () => {
  expect(coloursOf(stock(), 'system', true).scheme).toBe('dark');
  expect(coloursOf(stock(), 'system', false).scheme).toBe('light');
});

/** WCAG 2 contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

test('stock body text meets 4.5 to 1 contrast in both appearances', () => {
  for (const appearance of ['light', 'dark'] as const) {
    const { colours } = coloursOf(stock(), appearance, false);
    expect(contrast(colours.text, colours.canvas)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colours.text, colours.surface)).toBeGreaterThanOrEqual(4.5);
  }
});

test('a Theme file is used; its missing roles fall back to the stock Theme', () => {
  const files = {
    sepia: JSON.stringify({
      name: 'Sepia',
      version: 1,
      light: { canvas: '#f4ecd8', text: '#3b2f1e' },
      dark: { canvas: '#201a12' },
    }),
  };
  const { theme, problem } = themeOf('sepia', files);
  expect(problem).toBeNull();
  expect(coloursOf(theme, 'light', false).colours).toEqual({
    ...light,
    canvas: '#f4ecd8',
    text: '#3b2f1e',
  });
  expect(coloursOf(theme, 'dark', false).colours).toEqual({ ...dark, canvas: '#201a12' });
});

test('a Theme with only one list stays in that appearance', () => {
  const files = { night: JSON.stringify({ name: 'Night', version: 1, dark: { text: '#ffffff' } }) };
  const { theme } = themeOf('night', files);
  for (const appearance of ['system', 'light', 'dark'] as const)
    expect(coloursOf(theme, appearance, false)).toEqual({
      scheme: 'dark',
      colours: { ...dark, text: '#ffffff' },
    });
});

test('anything but a colour is ignored: no custom CSS', () => {
  const files = {
    sly: JSON.stringify({
      version: 1,
      light: { canvas: 'red; background: url(x)', text: '#123', border: 'var(--text)' },
    }),
  };
  const { colours } = coloursOf(themeOf('sly', files).theme, 'light', false);
  expect(colours).toEqual({ ...light, text: '#123' });
});

test('a broken or missing Theme file falls back to the stock Theme, with the problem', () => {
  for (const [files, problem] of [
    [{}, 'missing'],
    [{ bad: '{ not json' }, 'invalid'],
    [{ bad: '[]' }, 'invalid'],
    [{ bad: '{"name":"No lists","version":1}' }, 'invalid'],
  ] as const) {
    const name = 'bad';
    const read = themeOf(name, files);
    expect(read.problem).toBe(problem);
    expect(read.theme).toEqual(stock());
  }
});
