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
