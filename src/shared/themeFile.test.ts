import { expect, test } from 'vitest';
import { isThemeEdit, withColour } from './themeFile';

const edit = { scheme: 'dark', role: 'canvas', colour: '#101010' } as const;

test('a colour is changed in place, and every other key of the file and the order are kept', () => {
  const text =
    '{"name":"Mine","note":"by hand","dark":{"later":1,"canvas":"#000000","text":"#ffffff"},"version":1,"light":{"canvas":"#eeeeee"}}';
  expect(withColour(text, edit)).toBe(`{
  "name": "Mine",
  "note": "by hand",
  "dark": {
    "later": 1,
    "canvas": "#101010",
    "text": "#ffffff"
  },
  "version": 1,
  "light": {
    "canvas": "#eeeeee"
  }
}
`);
});

test('a role the list leaves out joins its end, and null takes a role out', () => {
  const text = '{"version":1,"dark":{"text":"#ffffff","later":1}}';
  const added = withColour(text, edit)!;
  expect(Object.entries(JSON.parse(added).dark)).toEqual([
    ['text', '#ffffff'],
    ['later', 1],
    ['canvas', '#101010'],
  ]);
  expect(JSON.parse(withColour(added, { ...edit, colour: null })!)).toEqual(JSON.parse(text));
  expect(JSON.parse(withColour(text, { ...edit, colour: null })!)).toEqual(JSON.parse(text));
});

test('a file that is broken, newer or has no such list is left alone', () => {
  for (const text of [
    '{ bad',
    '[]',
    '{"version":1,"light":{}}',
    '{"version":1,"light":{},"dark":"x"}',
    '{"version":1,"light":{},"dark":[]}',
    '{"version":2,"dark":{}}',
  ])
    expect(withColour(text, edit), `${text}`).toBeNull();
});

test('only plain hex, or nothing, for a role a Theme has, is an edit', () => {
  const good = { ...edit, name: 'Mine' };
  for (const colour of ['#abc', '#abcd', '#A1B2C3', '#a1b2c3d4', null])
    expect(isThemeEdit({ ...good, colour }), `${colour}`).toBe(true);
  for (const bad of [
    null,
    'Mine',
    { ...good, colour: 'red' },
    { ...good, colour: '#101010; x' },
    { ...good, colour: '' },
    { ...good, colour: undefined },
    { ...good, role: 'sidebar' },
    { ...good, role: '__proto__' },
    { ...good, scheme: 'name' },
    { ...good, name: 1 },
  ])
    expect(isThemeEdit(bad), `${JSON.stringify(bad)}`).toBe(false);
  expect(withColour('{"version":1,"dark":{}}', { ...edit, colour: 'red' })).toBeNull();
});

const vibrantEdit = { scheme: 'dark', role: 'accent', colour: '#eeaa11', vibrant: true } as const;

test('a vibrant colour goes in the vibrant list of its scheme, and nothing else in the file changes', () => {
  const text = '{"name":"Mine","dark":{"accent":"#ffffff"},"light":{},"version":1,"later":{"a":1}}';
  const first = withColour(text, vibrantEdit)!;
  expect(JSON.stringify(JSON.parse(first))).toBe(
    text.replace(/}$/, ',"vibrant":{"dark":{"accent":"#eeaa11"}}}'),
  );
  const both = withColour(first, { ...vibrantEdit, scheme: 'light', role: 'focus' })!;
  expect(JSON.parse(both).vibrant).toEqual({
    dark: { accent: '#eeaa11' },
    light: { focus: '#eeaa11' },
  });
  // The Theme's own colour of that role is another one.
  const { vibrant: _, ...own } = vibrantEdit;
  expect(JSON.parse(withColour(both, { ...own, colour: '#123456' })!)).toEqual({
    ...JSON.parse(both),
    dark: { accent: '#123456' },
  });
});

test('a vibrant colour is changed in place, beside keys Neuron does not know', () => {
  const text =
    '{"vibrant":{"later":2,"dark":{"later":1,"accent":"#000000","focus":"#ffffff"}},"version":1,"dark":{}}';
  expect(JSON.stringify(JSON.parse(withColour(text, vibrantEdit)!))).toBe(
    text.replace('#000000', '#eeaa11'),
  );
});

test('clearing the last vibrant colour leaves the file as it was before the first', () => {
  const text = '{"version":1,"dark":{"text":"#ffffff"},"light":{}}';
  const off = { ...vibrantEdit, colour: null };
  const one = withColour(text, vibrantEdit)!;
  const two = withColour(one, { ...vibrantEdit, scheme: 'light' })!;
  expect(JSON.parse(withColour(two, off)!).vibrant).toEqual({ light: { accent: '#eeaa11' } });
  expect(JSON.stringify(JSON.parse(withColour(one, off)!))).toBe(text);
  expect(JSON.stringify(JSON.parse(withColour(text, off)!))).toBe(text);
  const known = withColour(one.replace('"accent"', '"later": 1, "accent"'), off)!;
  expect(JSON.parse(known).vibrant).toEqual({ dark: { later: 1 } });
});

test('a vibrant that is no object is replaced by the colour set in it', () => {
  for (const vibrant of ['x', [], { dark: 'x' }]) {
    const text = JSON.stringify({ version: 1, dark: {}, vibrant });
    expect(JSON.parse(withColour(text, vibrantEdit)!).vibrant).toEqual({
      dark: { accent: '#eeaa11' },
    });
  }
  // Only where the Theme has that list: a vibrant list alone shows nothing.
  expect(withColour('{"version":1,"light":{}}', vibrantEdit)).toBeNull();
  expect(withColour('{"version":2,"dark":{}}', vibrantEdit)).toBeNull();
});

test('only a role vibrant colours can change is a vibrant edit', () => {
  const good = { ...vibrantEdit, name: 'Mine' };
  for (const role of ['accent', 'chipBackground', 'codeComment'])
    expect(isThemeEdit({ ...good, role }), `${role}`).toBe(true);
  for (const role of ['text', 'canvas', 'error', 'border'])
    expect(isThemeEdit({ ...good, role }), `${role}`).toBe(false);
  for (const vibrant of [false, 1, 'true', null])
    expect(isThemeEdit({ ...good, vibrant }), `${vibrant}`).toBe(false);
});
