import { expect, test } from 'vitest';
import { PAIRS, contrast, coloursOf, hasVibrant, sampleOf, themeChoices, themeOf } from './theme';
import { CODE_ROLES, OPTIONAL_ROLES, REQUIRED_ROLES, VIBRANT_ROLES } from './themeRoles';
import carbonFile from './themes/carbon.json';
import neonFile from './themes/neon.json';
import paperFile from './themes/paper.json';
import pencilFile from './themes/pencil.json';
import sapphireFile from './themes/sapphire.json';

// The values themselves are checked against docs/spec.md and DESIGN.md in themeDocs.test.ts.
const [paper, pencil, carbon] = [paperFile.light, pencilFile.dark, carbonFile.dark];
const [sapphire, neon] = [sapphireFile.dark, neonFile.dark];
const NAMES = ['carbon', 'pencil', 'sapphire', 'neon', 'paper'] as const;
const FILES = {
  carbon: carbonFile,
  pencil: pencilFile,
  sapphire: sapphireFile,
  neon: neonFile,
  paper: paperFile,
} as const;
/** The built-in Themes with no accent colour and no coloured code: every one but Neon. */
const GREYS = NAMES.filter((name) => name !== 'neon');
const built = (name: string) => themeOf(name, {}).theme;
/** What is wrong in a Theme file with the one list `dark`. */
const faultsIn = (dark: object) => themeOf('t', { t: JSON.stringify({ version: 1, dark }) }).faults;
/** The roles of that list that do not stand out enough. */
const faintIn = (dark: object) =>
  faultsIn(dark).flatMap((fault) => (fault.kind === 'faint' ? [fault.role] : []));

test('each built-in Theme shows the colours of its file, in its own scheme', () => {
  expect(coloursOf(built('carbon'), false)).toEqual({ scheme: 'dark', colours: carbon });
  expect(coloursOf(built('pencil'), false)).toEqual({ scheme: 'dark', colours: pencil });
  expect(coloursOf(built('sapphire'), false)).toEqual({ scheme: 'dark', colours: sapphire });
  expect(coloursOf(built('neon'), false)).toEqual({ scheme: 'dark', colours: neon });
  expect(coloursOf(built('paper'), true)).toEqual({ scheme: 'light', colours: paper });
  for (const name of NAMES) expect(themeOf(name, {}).problem).toBeNull();
});

test('a Theme file with the colours of a built-in Theme has no faults', () => {
  for (const [name, file] of Object.entries({
    carbon: carbonFile,
    pencil: pencilFile,
    sapphire: sapphireFile,
    neon: neonFile,
    paper: paperFile,
  }))
    expect(themeOf('copy', { copy: JSON.stringify(file) }).faults, `${name}`).toEqual([]);
});

test('a built-in Theme keeps its colours whatever the Mac shows', () => {
  for (const name of NAMES)
    expect(coloursOf(built(name), true)).toEqual(coloursOf(built(name), false));
});

test('every role of a built-in Theme stands out enough on each background it sits on, with or without Increase Contrast and vibrant colours', () => {
  const ways = [false, true].flatMap((more) => [false, true].map((vibrant) => [more, vibrant]));
  const faint = NAMES.flatMap((name) =>
    ways.flatMap(([more, vibrant]) => {
      const { colours } = coloursOf(built(name), false, more, vibrant);
      return PAIRS.filter(
        ({ role, ground, least }) =>
          // An optional background left out is `selection`, which is checked itself.
          colours[role] && colours[ground] && contrast(colours[role], colours[ground]) < least,
      ).map(
        ({ role, ground }) =>
          `${name}${more ? ' more' : ''}${vibrant ? ' vibrant' : ''}: ${role} on ${ground}`,
      );
    }),
  );
  expect(faint).toEqual([]);
});

test('Neon draws every line and links in its lime, colours code, and keeps focus and errors apart from both', () => {
  const { colours } = coloursOf(built('neon'), false);
  const { accent, border, noteBorder, fieldBorder } = colours;
  expect(new Set([accent, border, noteBorder, fieldBorder]).size).toBe(1);
  expect(CODE_ROLES.every((role) => colours[role])).toBe(true);
  // A focused field changes only its edge, so the ring cannot be the lime of every other edge.
  expect(colours.focus).not.toBe(accent);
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
  const { border, noteBorder, canvas } = coloursOf(built('sapphire'), false).colours;
  expect(contrast(noteBorder, canvas)).toBeLessThan(contrast(border, canvas));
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
    expect(themeOf(name, files)).toEqual({ theme: built, problem: null, faults: [] });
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

test('text below 4.5 to 1 is still used, and named with the background it is faintest on', () => {
  const files = { pale: JSON.stringify({ version: 1, light: { textFaint: '#bbb' } }) };
  const { theme, problem, faults } = themeOf('pale', files);
  expect(problem).toBeNull();
  expect(coloursOf(theme, false).colours.textFaint).toBe('#bbb');
  expect(faults).toEqual([
    {
      kind: 'faint',
      scheme: 'light',
      role: 'textFaint',
      ground: 'selection',
      ratio: contrast('#bbb', paper.selection),
      least: 4.5,
    },
  ]);
  expect(contrast('#000', '#fff')).toBeCloseTo(21);
});

test('Links, the focus ring and the edges of fields must stand out too: 4.5 to 1 for a Link, 3 to 1 for the others', () => {
  expect(faintIn({ accent: '#111111' })).toEqual(['accent']);
  expect(faintIn({ focus: '#010101', fieldBorder: '#010101' })).toEqual(['focus', 'fieldBorder']);
  // 3.4 to 1 on the palette: enough for a ring or an edge, too faint for a Link.
  const grey = { focus: '#6a6a6a', fieldBorder: '#6a6a6a', accent: '#6a6a6a' };
  expect(faintIn(grey)).toEqual(['accent']);
});

test('lines are faint on purpose, so they are never checked', () => {
  expect(faultsIn({ border: '#010101', noteBorder: '#010101' })).toEqual([]);
});

test('each list of a Theme file is judged on its own', () => {
  const pale = { textFaint: '#999999' };
  const files = { both: JSON.stringify({ version: 1, light: pale, dark: pale }) };
  expect(themeOf('both', files).faults).toMatchObject([{ scheme: 'light', kind: 'faint' }]);
});

test('a colour Neuron cannot read and a name it does not know are ignored, and named', () => {
  expect(faultsIn({ canvas: 'red', focus: 12, textmuted: '#ffffff' })).toEqual([
    { kind: 'colour', scheme: 'dark', role: 'canvas', value: '"red"' },
    { kind: 'colour', scheme: 'dark', role: 'focus', value: '12' },
    { kind: 'unknown', scheme: 'dark', key: 'textmuted' },
  ]);
});

test('a Theme file from a newer Neuron is still shown, with the problem', () => {
  const files = { next: JSON.stringify({ version: 2, dark: { canvas: '#101010' } }) };
  const { theme, problem } = themeOf('next', files);
  expect(problem).toBe('newer');
  expect(coloursOf(theme, true).colours.canvas).toBe('#101010');
});

const CODE = {
  codeKeyword: neon.codeKeyword,
  codeString: neon.codeString,
  codeNumber: neon.codeNumber,
  codeFunction: neon.codeFunction,
  codeType: neon.codeType,
  codeComment: neon.codeComment,
};

test('a Theme file can set the code roles; one it leaves out is not filled in from another Theme', () => {
  expect([...CODE_ROLES]).toEqual(Object.keys(CODE));
  const files = {
    all: JSON.stringify({ version: 1, dark: CODE }),
    some: JSON.stringify({ version: 1, dark: { codeString: neon.codeString }, light: {} }),
  };
  const all = themeOf('all', files);
  expect(all.problem).toBe(null);
  expect(coloursOf(all.theme, true).colours).toEqual({ ...carbon, ...CODE });
  const some = themeOf('some', files).theme;
  expect(coloursOf(some, true).colours).toEqual({ ...carbon, codeString: neon.codeString });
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

test('a code role below 4.5 to 1 on the code background or on selected text is still used, and named', () => {
  for (const dark of [
    { codeComment: '#555555' }, // faint on both
    { codeKeyword: '#8a8a8a', codeBackground: '#000000', selection: '#444444' }, // on selected text only
  ]) {
    const { theme } = themeOf('dim', { dim: JSON.stringify({ version: 1, dark }) });
    expect(faintIn(dark)).toContain(Object.keys(dark)[0]);
    expect(coloursOf(theme, true).colours).toMatchObject(dark);
  }
});

test('Increase Contrast leaves the code roles alone', () => {
  const { theme } = themeOf('all', { all: JSON.stringify({ version: 1, dark: CODE }) });
  expect(coloursOf(theme, true, true).colours).toMatchObject(CODE);
});

test('a Theme file can set the edges of fields; without it they are left to the greys', () => {
  const files = { lit: JSON.stringify({ version: 1, dark: { fieldBorder: neon.fieldBorder } }) };
  const { theme, problem } = themeOf('lit', files);
  expect(problem).toBe(null);
  expect(coloursOf(theme, true).colours).toEqual({ ...carbon, fieldBorder: neon.fieldBorder });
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
  expect(faintIn({ textFaint: '#ffffff40' })).not.toEqual([]);
  expect(faintIn({ textFaint: '#ffffffb0' })).toEqual([]);
  // White at a twentieth is nearly black on the canvas and in the palette: the greys still read.
  expect(faintIn({ selection: '#ffffff0d' })).toEqual([]);
  // At a tenth it reads on the canvas, but not in the lighter palette.
  expect(faintIn({ selection: '#ffffff1a' })).not.toEqual([]);
});

test('a translucent background is judged on everything it is painted on, not the canvas alone', () => {
  const lifted = { textMuted: '#c8c8c8', textFaint: '#c8c8c8' };
  // Half of a mid grey reads on the black canvas; over a lighter code block or panel it does not.
  expect(faintIn({ ...lifted, selection: '#80808080' })).toEqual([]);
  expect(faintIn({ ...lifted, selection: '#80808080', codeBackground: '#404040' })).not.toEqual([]);
  expect(faintIn({ ...lifted, selection: '#80808080', surface: '#404040' })).not.toEqual([]);
  // A Search match in a selected row.
  expect(faintIn({ ...lifted, searchMatch: '#80808080' })).toEqual([]);
  expect(faintIn({ ...lifted, searchMatch: '#80808080', selection: '#404040' })).not.toEqual([]);
});

test('a list that is not an object is named, and the other list still shows', () => {
  for (const [bad, value] of [
    ['x', '"x"'],
    [['#000000'], '["#000000"]'],
    [null, 'null'],
  ] as const) {
    const half = JSON.stringify({ version: 1, light: { canvas: '#f4ecd8' }, dark: bad });
    const { theme, problem, faults } = themeOf('half', { half });
    expect(theme).toEqual({ light: { canvas: '#f4ecd8' } });
    expect(problem).toBeNull();
    expect(faults).toEqual([{ kind: 'list', scheme: 'dark', value }]);
  }
});

const VIBRANT = {
  carbon: carbonFile.vibrant.dark,
  pencil: pencilFile.vibrant.dark,
  sapphire: sapphireFile.vibrant.dark,
  neon: neonFile.vibrant.dark,
  paper: paperFile.vibrant.light,
};
/** The Theme file `t` with `file` in it. */
const read = (file: object) => themeOf('t', { t: JSON.stringify({ version: 1, ...file }) });

test('with vibrant colours off, every built-in Theme shows the colours it had before there were any', () => {
  const lists = { carbon, pencil, sapphire, neon, paper };
  for (const name of NAMES)
    for (const more of [false, true]) {
      const { vibrant, ...plain } = built(name);
      expect(vibrant).toBeDefined();
      expect(coloursOf(built(name), false, more)).toEqual(coloursOf(plain, false, more));
      // The Theme's own list never took one in.
      expect(coloursOf(built(name), false).colours).toEqual(lists[name]);
      expect(coloursOf(built(name), false).colours.chipBackground).toBeUndefined();
    }
});

test('with vibrant colours on, a built-in Theme shows its vibrant list over its own, and its chips keep its own Selection', () => {
  for (const name of NAMES)
    for (const more of [false, true]) {
      const plain = coloursOf(built(name), false, more).colours;
      const { colours } = coloursOf(built(name), false, more, true);
      expect(colours, `${name}`).toEqual({ ...plain, ...VIBRANT[name] });
      expect(colours.chipBackground, `${name}`).toBe(plain.selection);
    }
});

test('a Search match stands out from the selected row as much with vibrant colours on as off', () => {
  // On the selected result of Search a match is painted on the selection, and must not be told by hue alone.
  for (const name of NAMES) {
    const own = coloursOf(built(name), false).colours;
    const { colours } = coloursOf(built(name), false, false, true);
    expect(contrast(colours.searchMatch, colours.selection), `${name}`).toBeGreaterThanOrEqual(
      contrast(own.searchMatch, own.selection),
    );
  }
});

test('Neon keeps its lime and its code colours with vibrant colours on', () => {
  const { colours } = coloursOf(built('neon'), false, false, true);
  const { accent, border, noteBorder } = neon;
  expect(colours).toMatchObject({ accent, border, noteBorder });
  for (const role of CODE_ROLES)
    expect(colours[role as keyof typeof CODE]).toBe(neon[role as keyof typeof CODE]);
});

test('vibrant colours never change a background, text, divider or error', () => {
  expect(REQUIRED_ROLES.filter((role) => !(VIBRANT_ROLES as string[]).includes(role))).toEqual([
    'canvas',
    'surface',
    'text',
    'textMuted',
    'textFaint',
    'border',
    'noteBorder',
    'codeBackground',
    'error',
  ]);
});

test("a Theme file's vibrant colours go over its own colours for the scheme on screen, with none filled in", () => {
  const { theme, faults } = read({
    light: { accent: '#111111' },
    dark: { accent: '#eeeeee', chipBackground: '#202020' },
    vibrant: {
      light: { accent: '#0a4fd0' },
      dark: { selection: '#331742', codeString: '#4fb3b3' },
    },
  });
  expect(faults).toEqual([]);
  expect(coloursOf(theme, false, false, true)).toEqual({
    scheme: 'light',
    colours: { ...paper, accent: '#0a4fd0' },
  });
  expect(coloursOf(theme, true, false, true)).toEqual({
    scheme: 'dark',
    colours: {
      ...carbon,
      accent: '#eeeeee',
      chipBackground: '#202020',
      selection: '#331742',
      codeString: '#4fb3b3',
    },
  });
  expect(coloursOf(theme, true).colours.selection).toBe(carbon.selection);
  expect([hasVibrant(theme, 'light'), hasVibrant(theme, 'dark')]).toEqual([true, true]);
});

test("a Theme's chips keep its own Selection when its vibrant list colours only that", () => {
  const vibrant = { dark: { selection: '#331742' } };
  const shown = (dark: object) =>
    coloursOf(read({ dark, vibrant }).theme, true, false, true).colours.chipBackground;
  expect(shown({})).toBe(carbon.selection);
  expect(shown({ selection: '#222222' })).toBe('#222222');
  expect(shown({ chipBackground: '#333333' })).toBe('#333333');
});

test('a Theme file without vibrant colours reads as it always did, and looks the same with the Setting on', () => {
  for (const file of [{ dark: { canvas: '#101010' } }, { light: {}, dark: {} }]) {
    const { theme, problem, faults } = read(file);
    expect({ theme, problem, faults }).toEqual({ theme: file, problem: null, faults: [] });
    for (const dark of [false, true]) {
      expect(coloursOf(theme, dark, false, true)).toEqual(coloursOf(theme, dark));
      expect(hasVibrant(theme, dark ? 'dark' : 'light')).toBe(false);
    }
  }
});

test('a missing or broken Theme file shows Carbon, its vibrant colours too', () => {
  for (const files of [{}, { gone: '{ bad' }] as Record<string, string>[])
    expect(coloursOf(themeOf('gone', files).theme, false, false, true)).toEqual(
      coloursOf(built('carbon'), false, false, true),
    );
});

test('a vibrant list for a scheme the Theme has no colours for is named, and never makes it follow the Mac', () => {
  const { theme, faults } = read({ dark: {}, vibrant: { light: { accent: '#0a4fd0' } } });
  expect(faults).toEqual([{ kind: 'spare', scheme: 'light' }]);
  expect(theme).toEqual({ dark: {} });
  for (const dark of [false, true])
    expect(coloursOf(theme, dark, false, true)).toEqual({ scheme: 'dark', colours: carbon });
  // Lists of its own are still what a Theme file must have.
  expect(read({ vibrant: { light: { accent: '#0a4fd0' } } }).problem).toBe('invalid');
});

test('what a vibrant list has wrong is named, and the rest of it still shows', () => {
  const { theme, problem, faults } = read({
    dark: {},
    vibrant: {
      dark: { text: '#ffffff', canvas: 'red', focus: 'pink', acent: '#ffffff', accent: '#eeaa11' },
    },
  });
  expect(problem).toBeNull();
  expect(theme).toEqual({ dark: {}, vibrant: { dark: { accent: '#eeaa11' } } });
  expect(faults).toEqual([
    { kind: 'fixed', scheme: 'dark', role: 'text' },
    { kind: 'fixed', scheme: 'dark', role: 'canvas' },
    { kind: 'colour', scheme: 'dark', role: 'focus', value: '"pink"', vibrant: true },
    { kind: 'unknown', scheme: 'dark', key: 'acent', vibrant: true },
  ]);
});

test('a vibrant that is no object, or holds something other than light and dark lists, is named', () => {
  const faults = (vibrant: unknown) => {
    const { theme, faults } = read({ dark: {}, vibrant });
    expect(theme).toEqual({ dark: {} });
    return faults;
  };
  expect(faults('#ffffff')).toEqual([{ kind: 'vibrant', value: '"#ffffff"' }]);
  expect(faults(null)).toEqual([{ kind: 'vibrant', value: 'null' }]);
  expect(faults({ accent: '#eeaa11' })).toEqual([{ kind: 'stray', key: 'accent' }]);
  expect(faults({ dark: [] })).toEqual([
    { kind: 'list', scheme: 'dark', value: '[]', vibrant: true },
  ]);
  expect(faults({ dark: {} })).toEqual([]);
});

test('a vibrant colour that does not stand out is named once, and the Theme under it is not', () => {
  const faint = (vibrant: object, dark: object = {}) =>
    read({ dark, vibrant: { dark: vibrant } }).faults;
  expect(faint({ accent: '#442200' })).toMatchObject([
    { kind: 'faint', role: 'accent', vibrant: 'accent', least: 4.5 },
  ]);
  // The greys are the Theme's own and fine there: the vibrant background under them is what is wrong.
  expect(faint({ selection: '#aa8844' })).toMatchObject([
    { kind: 'faint', ground: 'selection', vibrant: 'selection', least: 4.5 },
  ]);
  expect(faint({ chipBackground: '#aa8844' })).toMatchObject([
    { kind: 'faint', ground: 'chipBackground', vibrant: 'chipBackground' },
  ]);
  // A faint colour of the Theme's own is told once, as its own.
  expect(faint({ accent: '#eeaa11' }, { focus: '#010101' })).toMatchObject([
    { kind: 'faint', role: 'focus' },
  ]);
  expect(faint({ accent: '#eeaa11' }, { focus: '#010101' })[0]).not.toHaveProperty('vibrant');
});

/** A list with no faults. Its Search match is see-through, so what it shows as depends on what is under it. */
const SEE_THROUGH = {
  canvas: '#101010',
  surface: '#101010',
  text: '#e0e0e0',
  textMuted: '#b0b0b0',
  textFaint: '#b0b0b0',
  codeBackground: '#101010',
  selection: '#181818',
  searchMatch: '#ffffff24',
  error: '#e0e0e0',
};
const MUTED_ON_MATCH = {
  ...{ kind: 'faint', scheme: 'dark', role: 'textMuted', ground: 'searchMatch', least: 4.5 },
};

test('a vibrant selection is named when it makes text too faint on a see-through Search match over it', () => {
  const faults = (vibrant: object, own: object = {}) =>
    read({ dark: { ...SEE_THROUGH, ...own }, vibrant: { dark: vibrant } }).faults;
  expect(read({ dark: SEE_THROUGH }).faults).toEqual([]);
  // The text is fine on the vibrant selection itself (6.1 to 1), and only fails on a match over it.
  const [fault, ...rest] = faults({ selection: '#3a2a4a' });
  expect(fault).toMatchObject({
    kind: 'faint',
    role: 'textMuted',
    ground: 'searchMatch',
    vibrant: 'selection',
    least: 4.5,
  });
  expect(fault).toHaveProperty('ratio', expect.closeTo(3.86, 2));
  expect(rest).toEqual([]);
  // A vibrant selection that leaves the match readable is not named.
  expect(faults({ selection: '#1c1420' })).toEqual([]);
  // Nor is one over which the Theme's own faint text reads no worse: that is told once, as the Theme's own.
  const own = faults({ selection: '#141414' }, { selection: '#3a2a4a' });
  expect(own).toMatchObject([{ kind: 'faint', role: 'textMuted', ground: 'searchMatch' }]);
  expect(own[0]).not.toHaveProperty('vibrant');
});

test('a vibrant selection is not named for a chip it does not show through', () => {
  // A chip left out is in the Theme's own selection, which is opaque in each of these.
  for (const [dark, selection] of [
    [{ selection: '#3a3a3a' }, '#111111'],
    [{ textFaint: '#a1a1a1', textMuted: '#a1a1a1', selection: '#404040' }, '#222222'],
  ] as const) {
    const { faults } = read({ dark, vibrant: { dark: { selection } } });
    expect(faults).toEqual(read({ dark }).faults);
    // The Theme's own secondary text is too faint on its own selection, and told as that.
    expect(faults).not.toEqual([]);
  }
  // Nor for a chip that is set, faint and opaque.
  const dark = { ...SEE_THROUGH, chipBackground: '#606060' };
  const { faults } = read({ dark, vibrant: { dark: { selection: '#352a40' } } });
  expect(faults.filter((f) => f.kind === 'faint' && f.ground === 'chipBackground')).toHaveLength(1);
  expect(faults[0]).not.toHaveProperty('vibrant');
});

test("a vibrant selection is named beside a fault of the Theme's own on the same Search match", () => {
  const dark = { ...SEE_THROUGH, selection: '#101010', codeBackground: '#303030' };
  const { faults } = read({ dark, vibrant: { dark: { selection: '#352a40' } } });
  // White at 0x24 / 255 = 0.141 over #303030 is #4d4d4d, and over #352a40 is #52485b. Their luminances
  // are 0.0742 and 0.0718, and that of the text, #b0b0b0, is 0.4342:
  // (0.4342 + 0.05) / (0.0742 + 0.05) = 3.90, and / (0.0718 + 0.05) = 3.97.
  expect(faults).toEqual([
    { ...MUTED_ON_MATCH, ratio: expect.closeTo(3.898, 2) },
    { ...MUTED_ON_MATCH, ratio: expect.closeTo(3.974, 2), vibrant: 'selection' },
  ]);
});

test('a vibrant selection is named when it makes text too faint on a see-through chip over it', () => {
  const dark = { ...SEE_THROUGH, searchMatch: '#202020', chipBackground: '#ffffff24' };
  expect(read({ dark }).faults).toEqual([]);
  // White at 0x24 / 255 = 0.141 over #3a2a4a is #564864, of luminance 0.0753, and #b0b0b0 has 0.4342:
  // (0.4342 + 0.05) / (0.0753 + 0.05) = 3.86. On the selection itself it is 6.1 to 1.
  expect(read({ dark, vibrant: { dark: { selection: '#3a2a4a' } } }).faults).toEqual([
    {
      ...MUTED_ON_MATCH,
      ground: 'chipBackground',
      ratio: expect.closeTo(3.863, 2),
      vibrant: 'selection',
    },
  ]);
});

test('a sample of a built-in Theme lists every colour that can be vibrant, and shows as the Theme does', () => {
  for (const name of NAMES) {
    const text = sampleOf(name, 'Mine');
    const { vibrant, ...file } = JSON.parse(text);
    const [scheme] = Object.keys(vibrant);
    // The Theme's own list is as shipped: nothing is filled in there.
    expect(file, `${name}`).toEqual({ ...FILES[name], vibrant: undefined, name: 'Mine' });
    expect(Object.keys(vibrant), `${name}`).toEqual(['light' in FILES[name] ? 'light' : 'dark']);
    expect(Object.keys(vibrant[scheme!]), `${name}`).toEqual(VIBRANT_ROLES);
    const sample = themeOf('Mine', { Mine: text });
    expect(sample, `${name}`).toMatchObject({ problem: null, faults: [] });
    for (const more of [false, true])
      expect(coloursOf(sample.theme, false, more), `${name}`).toEqual(
        coloursOf(built(name), false, more),
      );
    // A comment in code is in the secondary grey where no Theme colours it. The one written in the
    // sample keeps it with Increase Contrast on, where the built-in Theme's steps up to the text.
    const own = coloursOf(built(name), false).colours;
    for (const more of [false, true]) {
      const on = coloursOf(built(name), false, more, true).colours;
      expect(on.textMuted, `${name}`).toBe(more ? own.text : own.textMuted);
      expect(coloursOf(sample.theme, false, more, true).colours, `${name}`).toEqual({
        ...on,
        codeComment: own.codeComment ?? own.textMuted,
      });
    }
  }
  // One a built-in Theme leaves out is the colour that shows there today: Neon's own lime and code colours.
  const { accent, codeKeyword, codeComment } = JSON.parse(sampleOf('neon', 'Mine')).vibrant.dark;
  expect({ accent, codeKeyword, codeComment }).toEqual({
    accent: '#9fef00',
    codeKeyword: neon.codeKeyword,
    codeComment: neon.codeComment,
  });
  expect(JSON.parse(sampleOf('carbon', 'Mine')).vibrant.dark.codeComment).toBe(carbon.textMuted);
});

test('text on a chip of its own colour must stand out too', () => {
  const [fault] = faultsIn({ chipBackground: '#777777' });
  expect(fault).toMatchObject({ kind: 'faint', ground: 'chipBackground', least: 4.5 });
  expect(fault).not.toHaveProperty('vibrant');
});
