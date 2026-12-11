import { expect, test } from 'vitest';
import { testNotebook } from './test-notebook';

const files = [...testNotebook()];
const notes = files.filter((f) => f.path.endsWith('.md'));
const drawings = files.filter((f) => f.path.endsWith('.excalidraw'));
const sizes = notes.map((n) => Buffer.byteLength(n.content)).sort((a, b) => a - b);

test('has 10,000 Notes and 100 Drawings with unique paths', () => {
  expect(notes).toHaveLength(10_000);
  expect(drawings).toHaveLength(100);
  expect(new Set(files.map((n) => n.path)).size).toBe(10_100);
});

test('is the same on every run', () => {
  const again = [...testNotebook()];
  expect(again[1234]).toEqual(notes[1234]);
  expect(again.map((n) => n.path)).toEqual(files.map((n) => n.path));
  expect(again.at(-100)).toEqual(files.at(-100));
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

test('one test Drawing of 1,000 elements: shapes, arrows, text in every font and one image', () => {
  const scenes = drawings.map((d) => JSON.parse(d.content));
  expect(scenes.every((s) => s.type === 'excalidraw' && Array.isArray(s.elements))).toBe(true);
  const big = scenes.filter((s) => s.elements.length >= 1000);
  expect(big).toHaveLength(1);
  const { elements, files } = big[0];
  expect(elements).toHaveLength(1000);
  const types = new Set(elements.map((e: { type: string }) => e.type));
  for (const type of ['rectangle', 'ellipse', 'diamond', 'arrow', 'text', 'image'])
    expect(types).toContain(type);
  const fonts = new Set(
    elements
      .filter((e: { type: string }) => e.type === 'text')
      .map((e: { fontFamily: number }) => e.fontFamily),
  );
  expect([...fonts].sort()).toEqual([1, 2, 3, 5, 6, 7, 8, 9]);
  const images = elements.filter((e: { type: string }) => e.type === 'image');
  expect(images).toHaveLength(1);
  expect(files[images[0].fileId].dataURL).toMatch(/^data:image\/png;base64,/);
  expect(scenes.filter((s) => s !== big[0]).every((s) => s.elements.length < 20)).toBe(true);
});
