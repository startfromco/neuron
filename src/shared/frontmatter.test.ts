import { expect, test } from 'vitest';
import {
  addTag,
  isBookmarked,
  toggleBookmark,
  frontmatterEnd,
  property,
  removeProperty,
  removeTag,
  setProperty,
  tags,
} from './frontmatter';

const varied = [
  '---',
  '# kept comment',
  'author:   Ada Lovelace  ',
  'aliases: [one,two]',
  "title: 'Not the Title'",
  '---',
  'Body',
  '',
].join('\n');

test('a Note without a block has no Frontmatter', () => {
  expect(frontmatterEnd('# Hi\n---\n')).toBe(-1);
  expect(frontmatterEnd('---\nno close\n')).toBe(-1);
  expect(frontmatterEnd('---\na: 1\n---\nBody')).toBe(13);
  expect(frontmatterEnd('---\na: 1\n---')).toBe(12);
});

test('set adds one line at the end of the block and keeps every other byte', () => {
  expect(setProperty(varied, 'bookmark', 'true')).toBe(
    varied.replace("'Not the Title'\n", "'Not the Title'\nbookmark: true\n"),
  );
});

test('set adds Frontmatter to a Note that has none', () => {
  expect(setProperty('Body\n', 'bookmark', 'true')).toBe('---\nbookmark: true\n---\nBody\n');
});

test('change rewrites only the value on the owned line', () => {
  const text = '---\nauthor: me\ntrashed:   2026-01-01\nx: 1\n---\n';
  expect(setProperty(text, 'trashed', '2026-02-02T10:00:00+01:00')).toBe(
    '---\nauthor: me\ntrashed:   2026-02-02T10:00:00+01:00\nx: 1\n---\n',
  );
});

test('remove deletes only the owned line', () => {
  expect(removeProperty('---\na: 1\nbookmark: true\n# c\n---\nBody', 'bookmark')).toBe(
    '---\na: 1\n# c\n---\nBody',
  );
  expect(removeProperty('Body', 'bookmark')).toBe('Body');
});

test('removing the last Property drops the then empty block', () => {
  expect(removeProperty('---\nbookmark: true\n---\nBody', 'bookmark')).toBe('Body');
});

test('a property is read as written; a date-only created stays a date', () => {
  expect(property('---\ncreated: 2024-03-01\n---\n', 'created')).toBe('2024-03-01');
  expect(property('---\ncreated: "2024-03-01"\n---\n', 'created')).toBe('2024-03-01');
  expect(property('Body', 'created')).toBeUndefined();
});

test('an inline list keeps quoted items whole, and a Tag that needs quotes gets them', () => {
  const note = `---\ntags: ["a, b", 'it''s', "x ] #y", c] # mine\n---\n`;
  expect(tags(note)).toEqual(['a, b', "it's", 'x ] #y', 'c']);
  expect(addTag(note, 'd, e')).toBe(
    `---\ntags: ["a, b", 'it''s', "x ] #y", c, "d, e"] # mine\n---\n`,
  );
  expect(removeTag(note, "it's")).toBe(`---\ntags: ["a, b", "x ] #y", c] # mine\n---\n`);
  expect(tags(addTag(note, 'd, e'))).toEqual(['a, b', "it's", 'x ] #y', 'c', 'd, e']);
  expect(addTag('---\nx: 1\n---\n', 'a: b')).toBe('---\nx: 1\ntags:\n  - "a: b"\n---\n');
  expect(tags(addTag('---\nx: 1\n---\n', 'a: b'))).toEqual(['a: b']);
});

test('tags reads a block list, an inline list and a single string', () => {
  expect(tags('---\ntags:\n  - work\n  - "work/hiring"\n---\n')).toEqual(['work', 'work/hiring']);
  expect(tags('---\ntags:\n- a\n- b\nx: 1\n---\n')).toEqual(['a', 'b']);
  expect(tags("---\ntags: [a, 'b c' ,d]\n---\n")).toEqual(['a', 'b c', 'd']);
  expect(tags('---\ntags: work/hiring\n---\n')).toEqual(['work/hiring']);
  expect(tags('---\ntags:\n---\n')).toEqual([]);
  expect(tags('Body #inline')).toEqual([]);
});

test('the first Tag adds Frontmatter with a block list', () => {
  expect(addTag('Body\n', 'work')).toBe('---\ntags:\n  - work\n---\nBody\n');
  expect(addTag('---\nauthor: me\n---\nBody', 'work')).toBe(
    '---\nauthor: me\ntags:\n  - work\n---\nBody',
  );
});

test('adding keeps the shape the Note already has', () => {
  expect(addTag('---\ntags:\n- a\nx: 1\n---\n', 'b')).toBe('---\ntags:\n- a\n- b\nx: 1\n---\n');
  expect(addTag('---\ntags: [a,  b] # mine\nx: 1\n---\n', 'c')).toBe(
    '---\ntags: [a, b, c] # mine\nx: 1\n---\n',
  );
  expect(addTag('---\ntags: a\n---\n', 'b')).toBe('---\ntags: [a, b]\n---\n');
  expect(addTag('---\ntags: [a]\n---\n', 'a')).toBe('---\ntags: [a]\n---\n');
});

test('removing a Tag deletes its item and keeps the rest', () => {
  expect(removeTag('---\ntags:\n  - a\n  - "b"\n  - c\nx: 1\n---\n', 'b')).toBe(
    '---\ntags:\n  - a\n  - c\nx: 1\n---\n',
  );
  expect(removeTag('---\ntags: [a, b]\n---\n', 'a')).toBe('---\ntags: [b]\n---\n');
  expect(removeTag('---\nauthor: me\ntags: a\n---\n', 'a')).toBe('---\nauthor: me\n---\n');
  expect(removeTag('---\nauthor: me\ntags:\n  - a\n---\n', 'a')).toBe('---\nauthor: me\n---\n');
});

test('varied Frontmatter survives a Tag added and removed byte for byte', () => {
  expect(removeTag(addTag(varied, 'work/hiring'), 'work/hiring')).toBe(varied);
  expect(addTag(varied, 'x')).toBe(
    varied.replace("'Not the Title'\n", "'Not the Title'\ntags:\n  - x\n"),
  );
});

test('toggleBookmark writes bookmark: true, then removes the line', () => {
  const on = toggleBookmark('---\ncreated: 2026-01-01\n---\nBody');
  expect(on).toBe('---\ncreated: 2026-01-01\nbookmark: true\n---\nBody');
  expect(toggleBookmark(on)).toBe('---\ncreated: 2026-01-01\n---\nBody');
  expect(toggleBookmark('Body')).toBe('---\nbookmark: true\n---\nBody');
  expect(toggleBookmark('---\nbookmark: true\n---\nBody')).toBe('Body');
});

test('the old favourite: true line is not a Bookmark, and bookmarking keeps it as written', () => {
  const old = '---\nfavourite: true\n---\nBody';
  expect(isBookmarked(old)).toBe(false);
  expect(toggleBookmark(old)).toBe('---\nfavourite: true\nbookmark: true\n---\nBody');
});

test('removing a Bookmark written twice removes both lines', () => {
  // A Note bookmarked before its favourite: true line was changed by hand to bookmark: true.
  const twice = '---\nbookmark: true\ntitle: A\nbookmark: true\n---\nBody';
  expect(toggleBookmark(twice)).toBe('---\ntitle: A\n---\nBody');
});
