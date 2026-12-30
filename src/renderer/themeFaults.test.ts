import { expect, test } from 'vitest';
import { PAIRS, type ThemeFault } from '../shared/theme';
import { ALL_ROLES } from '../shared/themeRoles';
import { faultLines, faultText, fieldText } from './themeFaults';

test('a faint colour says what it is on, its ratio cut down and never up, and what it needs', () => {
  const fault = { kind: 'faint', scheme: 'light', role: 'accent', ground: 'canvas' } as const;
  expect(faultText({ ...fault, ratio: 4.49, least: 4.5 }, false)).toBe(
    'Links and accents: 4.4 to 1 on Window background. It needs 4.5 to 1.',
  );
  expect(faultText({ ...fault, ratio: 1.07, least: 4.5 }, true)).toBe(
    'Links and accents (light): 1 to 1 on Window background. It needs 4.5 to 1.',
  );
});

test('a value that is not a hex colour is shown as its field shows it', () => {
  const said = (value: unknown, both = false) =>
    faultText({ kind: 'colour', scheme: 'dark', role: 'text', value: JSON.stringify(value) }, both);
  expect(said('red')).toBe('Text: “red” isn’t a hex colour such as #1c1c1a, so it is ignored.');
  expect(said(7, true)).toBe(
    'Text (dark): “7” isn’t a hex colour such as #1c1c1a, so it is ignored.',
  );
});

test('no fault line has a code name in it, but for a name the file itself has wrong', () => {
  const scheme = 'dark';
  for (const role of ALL_ROLES)
    for (const both of [false, true]) {
      const lines = [
        faultText({ kind: 'colour', scheme, role, value: '"red"' }, both),
        faultText({ kind: 'unknown', scheme, key: `${role.toLowerCase()}s` }, both),
        ...[...new Set(PAIRS.map((pair) => pair.ground))].map((ground) =>
          faultText({ kind: 'faint', scheme, role, ground, ratio: 2, least: 3 }, both),
        ),
      ];
      expect(lines[1], `${role}`).toContain('Did you mean ');
      for (const line of lines) expect(line, `${role}`).not.toMatch(/[a-z][A-Z]/);
    }
});

test('a field shows a value that is no colour without its quotes, unless it would then not show', () => {
  const shown = (value: unknown) =>
    fieldText({ kind: 'colour', scheme: 'dark', role: 'canvas', value: JSON.stringify(value) });
  expect(shown('red')).toBe('red');
  expect(shown(' #ffffff ')).toBe(' #ffffff ');
  expect(shown(7)).toBe('7');
  expect(shown('')).toBe('""');
  expect(shown('  ')).toBe('"  "');
  expect(shown('#ffffff\n')).toBe('"#ffffff\\n"'); // a field drops a line break
});

test('a list that is not one is named by its scheme alone, whichever lists the file has', () => {
  const fault = { kind: 'list', scheme: 'dark', value: '"x"' } as const;
  for (const both of [false, true])
    expect(faultText(fault, both)).toBe(
      'dark is "x", not a list of colours in { }, so it is ignored.',
    );
});

test('a long value or name is cut short, so one entry never fills Settings', () => {
  const long = 'x'.repeat(500);
  const value = JSON.stringify(long);
  expect(faultText({ kind: 'colour', scheme: 'dark', role: 'canvas', value }, false)).toBe(
    `Window background: “${'x'.repeat(40)}…” isn’t a hex colour such as #1c1c1a, so it is ignored.`,
  );
  expect(faultText({ kind: 'unknown', scheme: 'dark', key: long }, false)).toBe(
    `“${'x'.repeat(40)}…” isn’t a Theme colour, so it is ignored.`,
  );
});

test('a misspelt name suggests the colour it was likely meant to be', () => {
  const said = (key: string) => faultText({ kind: 'unknown', scheme: 'dark', key }, false);
  expect(said('textmuted')).toBe(
    '“textmuted” isn’t a Theme colour, so it is ignored. Did you mean Secondary text?',
  );
  for (const [key, meant] of [
    ['text-muted', 'Secondary text'],
    ['code_background', 'Code background'],
    ['acent', 'Links and accents'],
    ['cavnas', 'Window background'],
    ['codeKeywords', 'Keywords in code'],
    ['feildBorder', 'Field edges'],
  ] as const)
    expect(said(key), `${key}`).toMatch(new RegExp(` Did you mean ${meant}\\?$`));
});

test('a name like no colour suggests none', () => {
  for (const key of ['sidebar', 'link', 'code', 'bg', 'x', 'warning'])
    expect(faultText({ kind: 'unknown', scheme: 'light', key }, true)).toBe(
      `“${key}” (light) isn’t a Theme colour, so it is ignored.`,
    );
});

test('a long list is cut to five lines and a count', () => {
  const faults = [...'abcdefgh'].map((key) => ({ kind: 'unknown', scheme: 'dark', key }) as const);
  expect(faultLines(faults, false)).toHaveLength(6);
  expect(faultLines(faults, false).at(-1)).toBe('And 3 more.');
  expect(faultLines(faults.slice(0, 6), false).at(-1)).toBe('And 1 more.');
  expect(faultLines(faults.slice(0, 5), false)).toHaveLength(5);
  expect(faultLines(faults.slice(0, 5), false).at(-1)).toMatch(/^“e” isn’t/);
  expect(faultLines([], false)).toEqual([]);
});

test('a fault in a vibrant list says it is the vibrant colour', () => {
  const dark = { scheme: 'dark', vibrant: true } as const;
  const faint = { kind: 'faint', scheme: 'dark', ratio: 2.19, least: 4.5 } as const;
  for (const [fault, said] of [
    [
      { ...faint, role: 'accent', ground: 'canvas', vibrant: 'accent' },
      'Links and accents (vibrant): 2.1 to 1 on Window background. It needs 4.5 to 1.',
    ],
    [
      { ...faint, role: 'textFaint', ground: 'selection', vibrant: 'selection' },
      'Selection (vibrant): 2.1 to 1 under Faint text. It needs 4.5 to 1.',
    ],
    [
      { ...faint, role: 'textMuted', ground: 'searchMatch', vibrant: 'selection' },
      'Selection (vibrant): 2.1 to 1 under Secondary text on Search matches. It needs 4.5 to 1.',
    ],
    [
      { ...dark, kind: 'colour', role: 'focus', value: '"pink"' },
      'Focus ring (vibrant): “pink” isn’t a hex colour such as #1c1c1a, so it is ignored.',
    ],
    [
      { ...dark, kind: 'unknown', key: 'acent' },
      '“acent” (vibrant) isn’t a Theme colour, so it is ignored. Did you mean Links and accents?',
    ],
    [
      { ...dark, kind: 'list', value: '[]' },
      'vibrant.dark is [], not a list of colours in { }, so it is ignored.',
    ],
    [
      { kind: 'fixed', scheme: 'dark', role: 'text' },
      'Text (vibrant): Vibrant colours never change it, so it is ignored.',
    ],
    [
      { kind: 'spare', scheme: 'light' },
      'vibrant has a light list, but the Theme has no light colours, so it is ignored.',
    ],
    [
      { kind: 'vibrant', value: '"#fff"' },
      'vibrant is "#fff", not a light or dark list of colours in { }, so it is ignored.',
    ],
    [
      { kind: 'stray', key: 'accent' },
      '“accent” in vibrant isn’t light or dark, so it is ignored.',
    ],
  ] as [ThemeFault, string][])
    expect(faultText(fault, false)).toBe(said);
  expect(faultText({ kind: 'fixed', scheme: 'dark', role: 'text' }, true)).toMatch(
    /^Text \(vibrant, dark\): /,
  );
});

test('a misspelt name in a vibrant list suggests only a colour that list can have', () => {
  const said = (vibrant?: true) =>
    faultText(
      { kind: 'unknown', scheme: 'dark', key: 'textmuted', ...(vibrant && { vibrant }) },
      false,
    );
  expect(said()).toContain('Did you mean Secondary text?');
  expect(said(true)).not.toContain('Did you mean');
});
