import { expect, test } from 'vitest';
import { faultLines, faultText, fieldText } from './themeFaults';

test('a faint colour says what it is on, its ratio cut down and never up, and what it needs', () => {
  const fault = { kind: 'faint', scheme: 'light', role: 'accent', ground: 'canvas' } as const;
  expect(faultText({ ...fault, ratio: 4.49, least: 4.5 }, false)).toBe(
    'accent is 4.4 to 1 on canvas. It needs 4.5 to 1.',
  );
  expect(faultText({ ...fault, ratio: 1.07, least: 4.5 }, true)).toBe(
    'accent (light) is 1 to 1 on canvas. It needs 4.5 to 1.',
  );
});

test('a value that is not a hex colour is shown as written', () => {
  expect(faultText({ kind: 'colour', scheme: 'dark', role: 'canvas', value: '"red"' }, false)).toBe(
    'canvas is "red", not a hex colour such as "#1c1c1a", so it is ignored.',
  );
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
  const value = faultText({ kind: 'colour', scheme: 'dark', role: 'canvas', value: long }, false);
  expect(value).toBe(
    `canvas is ${'x'.repeat(40)}…, not a hex colour such as "#1c1c1a", so it is ignored.`,
  );
  expect(faultText({ kind: 'unknown', scheme: 'dark', key: long }, false)).toBe(
    `${'x'.repeat(40)}… isn’t a Theme colour, so it is ignored.`,
  );
});

test('a misspelt name suggests the colour it was likely meant to be', () => {
  const said = (key: string) => faultText({ kind: 'unknown', scheme: 'dark', key }, false);
  expect(said('textmuted')).toBe(
    'textmuted isn’t a Theme colour, so it is ignored. Did you mean textMuted?',
  );
  for (const [key, meant] of [
    ['text-muted', 'textMuted'],
    ['code_background', 'codeBackground'],
    ['acent', 'accent'],
    ['cavnas', 'canvas'],
    ['codeKeywords', 'codeKeyword'],
    ['feildBorder', 'fieldBorder'],
  ] as const)
    expect(said(key), `${key}`).toMatch(new RegExp(` Did you mean ${meant}\\?$`));
});

test('a name like no colour suggests none', () => {
  for (const key of ['sidebar', 'link', 'code', 'bg', 'x', 'warning'])
    expect(faultText({ kind: 'unknown', scheme: 'light', key }, true)).toBe(
      `${key} (light) isn’t a Theme colour, so it is ignored.`,
    );
});

test('a long list is cut to five lines and a count', () => {
  const faults = [...'abcdefgh'].map((key) => ({ kind: 'unknown', scheme: 'dark', key }) as const);
  expect(faultLines(faults, false)).toHaveLength(6);
  expect(faultLines(faults, false).at(-1)).toBe('And 3 more.');
  expect(faultLines(faults.slice(0, 6), false).at(-1)).toBe('And 1 more.');
  expect(faultLines(faults.slice(0, 5), false)).toHaveLength(5);
  expect(faultLines(faults.slice(0, 5), false).at(-1)).toMatch(/^e isn’t/);
  expect(faultLines([], false)).toEqual([]);
});
