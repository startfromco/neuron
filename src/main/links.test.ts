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
  expect(links.linksTo(['a.md'])).toEqual(['c.md']);
  expect(links.linksTo(['b.md'])).toEqual(['a.md']);
  links.saved('b.md', '[[c]]');
  expect(links.linksTo(['c.md'])).toEqual(['a.md', 'b.md']);
  links.saved('d.md', '[[a]]');
  expect(links.linkables()).toContain('d.md');
  expect(links.linksTo(['a.md'])).toEqual(['c.md', 'd.md']);
});

test('a save during a build is not undone by the build’s older read', async () => {
  let release = () => {};
  const links = linkIndex(async (path) =>
    path === 'a.md' ? new Promise<string>((done) => (release = () => done('old [[b]]'))) : '',
  );
  const built = links.build(['a.md', 'b.md']);
  links.saved('a.md', 'new, no links');
  release();
  await built;
  expect(links.linksTo(['b.md'])).toEqual([]);
});

test('a build from a tree read before a rename does not undo the rename', async () => {
  const disk: Record<string, string> = { 'Plan.md': '', 'a.md': '[[Plan]]' };
  const links = linkIndex(async (path) => disk[path]!);
  await links.build(Object.keys(disk));
  const readAt = links.moves();
  const stale = Object.keys(disk); // the rescan's tree, read before the rename
  links.moved([['Plan.md', 'Goals.md']]);
  links.saved('a.md', '[[Goals]]');
  await links.build(stale, new Set(), readAt);
  expect(links.linkables().sort()).toEqual(['Goals.md', 'a.md']);
  expect(links.linksTo(['Goals.md'])).toEqual(['a.md']);
});

test('a Note that cannot be read is left out', async () => {
  const links = linkIndex(async () => {
    throw new Error('gone');
  });
  await links.build(['a.md']);
  expect(links.linksTo(['a.md'])).toEqual([]);
});

test('a moved Folder takes its Notes and their Links along', async () => {
  const disk: Record<string, string> = { 'W/a.md': '[[b]]', 'b.md': '' };
  const links = linkIndex(async (path) => disk[path]!);
  await links.build(Object.keys(disk));
  links.moved([['W', 'J']]);
  expect(links.linkables().sort()).toEqual(['J/a.md', 'b.md']);
  expect(links.linksTo(['b.md'])).toEqual(['J/a.md']);
});

test('a batch moves every Note at once, even onto a path another left', async () => {
  const disk: Record<string, string> = { 'a.md': '[[c]]', 'b.md': '[[a]]', 'c.md': '' };
  const links = linkIndex(async (path) => disk[path]!);
  await links.build(Object.keys(disk));
  links.moved([
    ['a.md', 'J/a.md'],
    ['b.md', 'a.md'],
  ]);
  expect(links.linkables().sort()).toEqual(['J/a.md', 'a.md', 'c.md']);
  expect(links.linksTo(['c.md'])).toEqual(['J/a.md']);
  expect(links.linksTo(['a.md'])).toEqual(['a.md']); // b's `[[a]]`, now at a.md
});

test('online-only Notes are never read, but Links still resolve to them', async () => {
  const read: string[] = [];
  const links = linkIndex(async (path) => {
    read.push(path);
    return path === 'a.md' ? '[[cloud]]' : '[[a]]';
  });
  await links.build(['a.md', 'cloud.md'], new Set(['cloud.md']));
  expect(read).toEqual(['a.md']);
  expect(links.linksTo(['cloud.md'])).toEqual(['a.md']);
  expect(links.linksTo(['a.md'])).toEqual([]);
});

test('Drawings are never read, but Links resolve to them', async () => {
  const read: string[] = [];
  const links = linkIndex(async (path) => {
    read.push(path);
    return '[[Plan.excalidraw]]';
  });
  await links.build(['a.md', 'Plan.excalidraw']);
  expect(read).toEqual(['a.md']);
  expect(links.linksTo(['Plan.excalidraw'])).toEqual(['a.md']);
});
