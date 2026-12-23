import { expect, test } from 'vitest';
import {
  CODE_GROUNDS,
  CODE_ROLES,
  OPTIONAL_ROLES,
  TEXT_PAIRS,
  contrast,
  coloursOf,
  themeChoices,
  themeOf,
} from './theme';

const paper = {
  canvas: '#fafaf8',
  surface: '#ffffff',
  text: '#1c1c1a',
  textMuted: '#52524c',
  textFaint: '#666660',
  border: '#e2e2de',
  noteBorder: '#e2e2de',
  selection: '#e6e6e1',
  focus: '#1c1c1a',
  accent: '#1c1c1a',
  codeBackground: '#f0f0ec',
  searchMatch: '#d9d9d2',
  error: '#3a3a37',
};
const pencil = {
  canvas: '#1b1b1a',
  surface: '#232322',
  text: '#e4e4df',
  textMuted: '#b4b4ae',
  textFaint: '#989892',
  border: '#30302e',
  noteBorder: '#30302e',
  selection: '#2f2f2d',
  focus: '#e4e4df',
  accent: '#e4e4df',
  codeBackground: '#252524',
  searchMatch: '#454541',
  error: '#c9c9c4',
};
const carbon = {
  canvas: '#000000',
  surface: '#111111',
  text: '#f5f5f5',
  textMuted: '#a1a1a1',
  textFaint: '#8a8a8a',
  border: '#242424',
  noteBorder: '#242424',
  selection: '#1e1e1e',
  focus: '#f5f5f5',
  accent: '#f5f5f5',
  codeBackground: '#0f0f0f',
  searchMatch: '#333333',
  error: '#d4d4d4',
};
const sapphire = {
  canvas: '#1e1f35',
  surface: '#2a2b40',
  text: '#f8f8f2',
  textMuted: '#b9bbc9',
  textFaint: '#a3a5b6',
  border: '#bfa1f3',
  noteBorder: '#3d3a5c',
  selection: '#373947',
  focus: '#f8f8f2',
  accent: '#f8f8f2',
  codeBackground: '#21222c',
  searchMatch: '#44475a',
  error: '#dcdde6',
};
const neon = {
  canvas: '#111927',
  surface: '#1a2332',
  text: '#d7e4ff',
  textMuted: '#a4b1cd',
  textFaint: '#8e9bb8',
  border: '#9fef00',
  noteBorder: '#9fef00',
  selection: '#1f3818',
  focus: '#ffffff',
  accent: '#9fef00',
  codeBackground: '#1a2332',
  searchMatch: '#2f4a00',
  error: '#c5d1eb',
  fieldBorder: '#9fef00',
  codeKeyword: '#ff8484',
  codeString: '#c5f467',
  codeNumber: '#5cb2ff',
  codeFunction: '#ffcc5c',
  codeType: '#cf8dfb',
  codeComment: '#8e9bb8',
};
const NAMES = ['carbon', 'pencil', 'sapphire', 'neon', 'paper'] as const;
/** The built-in Themes with no accent colour and no coloured code: every one but Neon. */
const GREYS = NAMES.filter((name) => name !== 'neon');
const built = (name: string) => themeOf(name, {}).theme;

test('the five built-in Themes carry the section 18 table', () => {
  expect(coloursOf(built('carbon'), false)).toEqual({ scheme: 'dark', colours: carbon });
  expect(coloursOf(built('pencil'), false)).toEqual({ scheme: 'dark', colours: pencil });
  expect(coloursOf(built('sapphire'), false)).toEqual({ scheme: 'dark', colours: sapphire });
  expect(coloursOf(built('neon'), false)).toEqual({ scheme: 'dark', colours: neon });
  expect(coloursOf(built('paper'), true)).toEqual({ scheme: 'light', colours: paper });
  for (const name of NAMES) expect(themeOf(name, {}).problem).toBeNull();
});

test('a built-in Theme keeps its colours whatever the Mac shows', () => {
  for (const name of NAMES)
    expect(coloursOf(built(name), true)).toEqual(coloursOf(built(name), false));
});

test('every built-in text role meets 4.5 to 1 on each background it sits on, with or without Increase Contrast', () => {
  for (const name of NAMES)
    for (const more of [false, true]) {
      const { colours } = coloursOf(built(name), false, more);
      for (const [fg, bg] of TEXT_PAIRS)
        expect(
          contrast(colours[fg], colours[bg]),
          `${name}${more ? ' more' : ''}: ${fg} on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
    }
});

test('every code role a built-in Theme sets meets 4.5 to 1 on the code background and on selected text, with or without Increase Contrast', () => {
  const faint = NAMES.flatMap((name) =>
    [false, true].flatMap((more) => {
      const { colours } = coloursOf(built(name), false, more);
      return CODE_ROLES.flatMap((role) =>
        CODE_GROUNDS.filter(
          (bg) => colours[role] && contrast(colours[role], colours[bg]) < 4.5,
        ).map((bg) => `${name}${more ? ' more' : ''}: ${role} on ${bg}`),
      );
    }),
  );
  expect(faint).toEqual([]);
});

test('Neon draws every line and links in its lime, colours code, and keeps focus and errors apart from both', () => {
  const { colours } = coloursOf(built('neon'), false);
  const { accent, border, noteBorder, fieldBorder } = colours;
  expect(new Set([accent, border, noteBorder, fieldBorder])).toEqual(new Set(['#9fef00']));
  expect(CODE_ROLES.every((role) => colours[role])).toBe(true);
  // A focused field changes only its edge, so the ring cannot be the lime of every other edge.
  expect(colours.focus).toBe('#ffffff');
  // Not red: the error colour leans blue, as the ground and every grey on it do.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colours.error.slice(i, i + 2), 16));
  expect(r! < g! && g! < b!).toBe(true);
});

test('with Increase Contrast, Neon moves its greys one step and keeps its lime lines and its code colours', () => {
  expect(coloursOf(built('neon'), false, true).colours).toEqual({
    ...neon,
    textMuted: neon.text,
    textFaint: neon.textMuted,
  });
});

test('with Increase Contrast, no line gets weaker: a bright one stays, a quiet one takes the faint grey', () => {
  const { colours } = coloursOf(built('sapphire'), false, true);
  expect(colours.border).toBe(sapphire.border);
  expect(colours.noteBorder).toBe(sapphire.textFaint);
});

test('no built-in Theme but Neon uses hue: links and the focus ring are the text colour', () => {
  for (const name of GREYS) {
    const { text, accent, focus } = coloursOf(built(name), false).colours;
    expect([name, accent, focus]).toEqual([name, text, text]);
  }
});

test('Carbon, Pencil and Paper are greys: red, green and blue never differ by more than a faint cast', () => {
  for (const name of ['carbon', 'pencil', 'paper'])
    for (const [role, colour] of Object.entries(coloursOf(built(name), false).colours)) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
      expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!), `${name} ${role}`).toBeLessThanOrEqual(8);
    }
});

test('Increase Contrast moves each grey one step toward text', () => {
  expect(coloursOf(built('paper'), false, true).colours).toEqual({
    ...paper,
    textMuted: paper.text,
    textFaint: paper.textMuted,
    border: paper.textFaint,
    noteBorder: paper.textFaint,
  });
});

test('Sapphire draws the lines in a Note quieter than the lines around it', () => {
  const { colours } = coloursOf(built('sapphire'), false);
  expect(colours.border).toBe('#bfa1f3');
  expect(colours.noteBorder).toBe('#3d3a5c');
});

test("a Theme file that leaves out the lines in a Note draws them in its own border, not the fallback's", () => {
  const files = {
    sepia: JSON.stringify({ name: 'Sepia', version: 1, light: { border: '#c8b89a' }, dark: {} }),
  };
  const { theme } = themeOf('sepia', files);
  expect(coloursOf(theme, false).colours.noteBorder).toBe('#c8b89a');
  expect(coloursOf(theme, true).colours.noteBorder).toBe(carbon.border);
  const own = {
    s: JSON.stringify({
      name: 'S',
      version: 1,
      dark: { border: '#ffffff', noteBorder: '#101010' },
    }),
  };
  expect(coloursOf(themeOf('s', own).theme, true).colours.noteBorder).toBe('#101010');
});

test('a Theme file with both lists follows the Mac; missing light roles fall back to Paper and dark ones to Carbon', () => {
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
  expect(coloursOf(theme, false)).toEqual({
    scheme: 'light',
    colours: { ...paper, canvas: '#f4ecd8', text: '#3b2f1e' },
  });
  expect(coloursOf(theme, true)).toEqual({
    scheme: 'dark',
    colours: { ...carbon, canvas: '#201a12' },
  });
});

test('a Theme file with only one list stays in it', () => {
  const files = { night: JSON.stringify({ name: 'Night', version: 1, dark: { text: '#ffffff' } }) };
  const { theme } = themeOf('night', files);
  for (const systemDark of [true, false])
    expect(coloursOf(theme, systemDark)).toEqual({
      scheme: 'dark',
      colours: { ...carbon, text: '#ffffff' },
    });
});

test('a Theme file named as a built-in Theme is ignored, whatever its case: the built-in wins', () => {
  for (const name of [...NAMES, ...NAMES.map((n) => n.toUpperCase()), 'Carbon', 'sApphire']) {
    const taken = { canvas: '#123456' };
    const files = { [name]: JSON.stringify({ version: 1, light: taken, dark: taken }) };
    const built = themeOf(name.toLowerCase(), {}).theme;
    expect(themeOf(name, files)).toEqual({ theme: built, problem: null });
    expect(coloursOf(themeOf(name, files).theme, false).colours.canvas).not.toBe('#123456');
    expect(themeChoices(Object.keys(files)).map((t) => t.label)).toEqual([
      'Carbon',
      'Pencil',
      'Sapphire',
      'Neon',
      'Paper',
    ]);
  }
});

test('the Themes to choose from are the built-in ones, Carbon first, then the Theme files by name', () => {
  expect(themeChoices()).toEqual([
    { value: 'carbon', label: 'Carbon' },
    { value: 'pencil', label: 'Pencil' },
    { value: 'sapphire', label: 'Sapphire' },
    { value: 'neon', label: 'Neon' },
    { value: 'paper', label: 'Paper' },
  ]);
  expect(themeChoices(['sepia', 'Night']).map((t) => t.value)).toEqual([
    ...NAMES,
    'Night',
    'sepia',
  ]);
  // `default` once named the stock Theme, so a Settings file cannot name a Theme file by it.
  expect(themeChoices(['default']).map((t) => t.value)).toEqual([...NAMES]);
});

test('anything but a colour is ignored: no custom CSS', () => {
  const files = {
    sly: JSON.stringify({
      version: 1,
      light: { canvas: 'red; background: url(x)', text: '#123', border: 'var(--text)' },
    }),
  };
  const { colours } = coloursOf(themeOf('sly', files).theme, false);
  expect(colours).toEqual({ ...paper, text: '#123' });
});

test('a broken or missing Theme file falls back to Carbon, with the problem', () => {
  for (const [files, problem] of [
    [{}, 'missing'],
    [{ bad: '{ not json' }, 'invalid'],
    [{ bad: '[]' }, 'invalid'],
    [{ bad: '{"name":"No lists","version":1}' }, 'invalid'],
  ] as const) {
    const read = themeOf('bad', files);
    expect(read.problem).toBe(problem);
    expect(read.theme).toEqual(built('carbon'));
  }
});

test('a Theme with text below 4.5 to 1 is still used, with the problem', () => {
  const files = { pale: JSON.stringify({ version: 1, light: { textFaint: '#bbb' } }) };
  const { theme, problem } = themeOf('pale', files);
  expect(problem).toBe('faint');
  expect(coloursOf(theme, false).colours.textFaint).toBe('#bbb');
  expect(contrast('#000', '#fff')).toBeCloseTo(21);
});

const CODE = {
  codeKeyword: '#ff8484',
  codeString: '#c5f467',
  codeNumber: '#5cb2ff',
  codeFunction: '#ffcc5c',
  codeType: '#cf8dfb',
  codeComment: '#8e9bb8',
};

test('a Theme file can set the code roles; one it leaves out is not filled in from another Theme', () => {
  expect([...CODE_ROLES]).toEqual(Object.keys(CODE));
  const files = {
    all: JSON.stringify({ version: 1, dark: CODE }),
    some: JSON.stringify({ version: 1, dark: { codeString: '#c5f467' }, light: {} }),
  };
  const all = themeOf('all', files);
  expect(all.problem).toBe(null);
  expect(coloursOf(all.theme, true).colours).toEqual({ ...carbon, ...CODE });
  const some = themeOf('some', files).theme;
  expect(coloursOf(some, true).colours).toEqual({ ...carbon, codeString: '#c5f467' });
  expect(coloursOf(some, false).colours).toEqual(paper);
});

test('no built-in Theme but Neon sets an optional role', () => {
  for (const name of GREYS)
    for (const role of OPTIONAL_ROLES)
      expect(coloursOf(built(name), false).colours[role], `${name} ${role}`).toBeUndefined();
});

test('a code role that is not a plain colour is ignored', () => {
  const files = {
    sly: JSON.stringify({ version: 1, dark: { codeKeyword: 'red', codeType: 'var(--text)' } }),
  };
  expect(coloursOf(themeOf('sly', files).theme, true).colours).toEqual(carbon);
});

test('a Theme with a code role below 4.5 to 1 on the code background or on selected text is still used, with the problem', () => {
  for (const dark of [
    { codeComment: '#555555' }, // faint on both
    { codeKeyword: '#8a8a8a', codeBackground: '#000000', selection: '#444444' }, // on selected text only
  ]) {
    const { theme, problem } = themeOf('dim', { dim: JSON.stringify({ version: 1, dark }) });
    expect(problem).toBe('faint');
    expect(coloursOf(theme, true).colours).toMatchObject(dark);
  }
});

test('Increase Contrast leaves the code roles alone', () => {
  const { theme } = themeOf('all', { all: JSON.stringify({ version: 1, dark: CODE }) });
  expect(coloursOf(theme, true, true).colours).toMatchObject(CODE);
});

test('a Theme file can set the edges of fields; without it they are left to the greys', () => {
  const files = { lit: JSON.stringify({ version: 1, dark: { fieldBorder: '#9fef00' } }) };
  const { theme, problem } = themeOf('lit', files);
  expect(problem).toBe(null);
  expect(coloursOf(theme, true).colours).toEqual({ ...carbon, fieldBorder: '#9fef00' });
});

test('contrast is of the colour as it shows: a translucent one is blended over its ground', () => {
  expect(contrast('#ffffff80', '#000000')).toBeCloseTo(contrast('#808080', '#000000'));
  expect(contrast('#fff8', '#000')).toBeCloseTo(contrast('#888888', '#000000'));
  expect(contrast('#ffffff00', '#123456')).toBeCloseTo(1);
  expect(contrast('#ffffffff', '#000')).toBeCloseTo(21);
});

test('with Increase Contrast, a translucent line that only looks strong when opaque takes the faint grey', () => {
  const dark = { border: '#ffffff1a', noteBorder: '#ffffffe6' };
  const { theme } = themeOf('thin', { thin: JSON.stringify({ version: 1, dark }) });
  const { colours } = coloursOf(theme, true, true);
  expect(colours.border).toBe(carbon.textFaint);
  expect(colours.noteBorder).toBe('#ffffffe6');
});

test('translucent text, and text on a translucent background, are judged as they show', () => {
  const problem = (dark: object) =>
    themeOf('t', { t: JSON.stringify({ version: 1, dark }) }).problem;
  expect(problem({ textFaint: '#ffffff40' })).toBe('faint');
  expect(problem({ textFaint: '#ffffffb0' })).toBe(null);
  // White at a twentieth is nearly black on the canvas and in the palette: the greys still read.
  expect(problem({ selection: '#ffffff0d' })).toBe(null);
  // At a tenth it reads on the canvas, but not in the lighter palette.
  expect(problem({ selection: '#ffffff1a' })).toBe('faint');
});

test('a translucent background is judged on everything it is painted on, not the canvas alone', () => {
  const problem = (dark: object) =>
    themeOf('t', { t: JSON.stringify({ version: 1, dark }) }).problem;
  const lifted = { textMuted: '#c8c8c8', textFaint: '#c8c8c8' };
  // Half of a mid grey reads on the black canvas; over a lighter code block or panel it does not.
  expect(problem({ ...lifted, selection: '#80808080' })).toBe(null);
  expect(problem({ ...lifted, selection: '#80808080', codeBackground: '#404040' })).toBe('faint');
  expect(problem({ ...lifted, selection: '#80808080', surface: '#404040' })).toBe('faint');
  // A Search match in a selected row.
  expect(problem({ ...lifted, searchMatch: '#80808080' })).toBe(null);
  expect(problem({ ...lifted, searchMatch: '#80808080', selection: '#404040' })).toBe('faint');
});
