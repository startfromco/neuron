import { expect, test } from 'vitest';
import { testNotebook } from './test-notebook';

const notes = [...testNotebook()];
const sizes = notes.map((n) => Buffer.byteLength(n.content)).sort((a, b) => a - b);

test('has 10,000 Notes with unique paths', () => {
  expect(notes).toHaveLength(10_000);
  expect(new Set(notes.map((n) => n.path)).size).toBe(10_000);
  expect(notes.every((n) => n.path.endsWith('.md'))).toBe(true);
});

test('is the same on every run', () => {
  const again = [...testNotebook()];
  expect(again[1234]).toEqual(notes[1234]);
  expect(again.map((n) => n.path)).toEqual(notes.map((n) => n.path));
});

test('nests Notes in Folders several levels deep', () => {
  const depths = notes.map((n) => n.path.split('/').length - 1);
  expect(Math.min(...depths)).toBe(0);
  expect(Math.max(...depths)).toBeGreaterThanOrEqual(3);
  expect(new Set(notes.map((n) => n.path.split('/').slice(0, -1).join('/'))).size).toBeGreaterThan(
    50,
  );
});

test('median Note is about 1 KB and a few reach 1 MB', () => {
  const median = sizes[sizes.length / 2];
  expect(median).toBeGreaterThan(700);
  expect(median).toBeLessThan(1400);
  const large = sizes.filter((s) => s >= 1_000_000).length;
  expect(large).toBeGreaterThanOrEqual(2);
  expect(large).toBeLessThanOrEqual(10);
});

test('Notes Link to other Notes by Title and carry Tags', () => {
  const titles = new Set(notes.map((n) => n.path.split('/').pop()!.slice(0, -3)));
  const links = notes.flatMap((n) => [...n.content.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]));
  expect(links.length / notes.length).toBeGreaterThan(1);
  expect(links.every((l) => titles.has(l))).toBe(true);
  const tagged = notes.filter((n) => /^tags:/m.test(n.content) || /(^|\s)#\w/.test(n.content));
  expect(tagged.length / notes.length).toBeGreaterThan(0.3);
});

test('one Note in 50 is a Favourite', () => {
  expect(notes.filter((n) => n.content.includes('\nfavourite: true\n'))).toHaveLength(200);
});
