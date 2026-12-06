import { expect, test } from 'vitest';
import { linkIndex } from './links';

test('the link index reads every Note in the background and follows saves', async () => {
  const disk: Record<string, string> = {
    'a.md': '[[b]] [[c|C]]',
    'b.md': 'none',
    'c.md': '[x](a.md)',
  };
  const links = linkIndex(async (path) => disk[path]!);
  await links.build(Object.keys(disk));
  expect(links.linksTo('a.md', Object.keys(disk))).toEqual(['c.md']);
  expect(links.linksTo('b.md', Object.keys(disk))).toEqual(['a.md']);
  links.saved('b.md', '[[c]]');
  expect(links.linksTo('c.md', Object.keys(disk))).toEqual(['a.md', 'b.md']);
});

test('a save during a build is not undone by the build’s older read', async () => {
  let release = () => {};
  const links = linkIndex(
    (path) => new Promise((done) => (release = () => done(path === 'a.md' ? 'old [[b]]' : ''))),
  );
  const built = links.build(['a.md']);
  links.saved('a.md', 'new, no links');
  release();
  await built;
  expect(links.linksTo('b.md', ['a.md', 'b.md'])).toEqual([]);
});

test('a Note that cannot be read is left out', async () => {
  const links = linkIndex(async () => {
    throw new Error('gone');
  });
  await links.build(['a.md']);
  expect(links.linksTo('a.md', ['a.md'])).toEqual([]);
});
