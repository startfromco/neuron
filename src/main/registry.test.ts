import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { explorerState } from './explorer-state';
import { labels, registry } from './registry';

let support: string;

beforeEach(async () => {
  support = await mkdtemp(join(tmpdir(), 'neuron-support-'));
});

afterEach(async () => {
  await rm(support, { recursive: true, force: true });
});

test('starts with no Registered Notebooks', async () => {
  expect(await registry(support).load()).toEqual({ notebooks: [], open: [], lastShown: [] });
});

test('remembers added Notebooks once each, in order, and which were open', async () => {
  const list = registry(support);
  await list.add('/Users/me/Notes');
  await list.add('/Users/me/Work');
  await list.add('/Users/me/Notes');
  await list.setOpen(['/Users/me/Work']);

  expect(await registry(support).load()).toEqual({
    notebooks: ['/Users/me/Notes', '/Users/me/Work'],
    open: ['/Users/me/Work'],
    lastShown: [],
  });
});

test('removing a Notebook forgets it and its remembered state', async () => {
  const list = registry(support);
  await list.add('/Users/me/Notes');
  await list.add('/Users/me/Work');
  await list.setOpen(['/Users/me/Notes']);
  await explorerState(support, '/Users/me/Notes').saveUnfolded(['Projects']);
  await explorerState(support, '/Users/me/Work').saveUnfolded(['Clients']);

  await list.remove('/Users/me/Notes');

  expect(await registry(support).load()).toEqual({
    notebooks: ['/Users/me/Work'],
    open: [],
    lastShown: [],
  });
  expect((await explorerState(support, '/Users/me/Notes').load()).unfolded).toEqual([]);
  expect((await explorerState(support, '/Users/me/Work').load()).unfolded).toEqual(['Clients']);
  expect(await readdir(join(support, 'Notebooks'))).toHaveLength(1);
});

test('locating a moved Notebook keeps its place and its remembered state', async () => {
  const list = registry(support);
  await list.add('/Users/me/Notes');
  await list.add('/Users/me/Work');
  await explorerState(support, '/Users/me/Notes').saveTabs({ tabs: ['Inbox.md'], selected: null });

  await list.locate('/Users/me/Notes', '/Volumes/Disk/Notes');

  expect((await registry(support).load()).notebooks).toEqual([
    '/Volumes/Disk/Notes',
    '/Users/me/Work',
  ]);
  expect((await explorerState(support, '/Volumes/Disk/Notes').load()).tabs).toEqual(['Inbox.md']);
});

test('locating a Notebook that never saved any state still works', async () => {
  const list = registry(support);
  await list.add('/Users/me/Notes');
  await list.locate('/Users/me/Notes', '/Volumes/Disk/Notes');
  expect((await list.load()).notebooks).toEqual(['/Volumes/Disk/Notes']);
});

test('a Notebook is named after its folder; same names show their paths', () => {
  expect(labels(['/Users/me/Notes', '/Users/me/Work', '/Volumes/Disk/Notes'])).toEqual([
    'Notes — /Users/me/Notes',
    'Work',
    'Notes — /Volumes/Disk/Notes',
  ]);
});

/** Folders by these names, made in the support folder and Registered in this order. */
async function registered(...names: string[]) {
  const paths = names.map((name) => join(support, 'folders', name));
  const list = registry(support);
  for (const path of paths) {
    await mkdir(path, { recursive: true });
    await list.add(path);
  }
  return { list, paths };
}
const namesOf = async (list: ReturnType<typeof registry>, showing: string) =>
  (await list.listed(showing, existsSync)).map((n) => n.name);

test('lists the Notebook showing, then the two shown last before it, also after a restart', async () => {
  const { list, paths } = await registered('A', 'B', 'C', 'D');
  for (const path of paths) await list.showed([path]);
  await list.showed([paths[1]!]);

  expect(await namesOf(list, paths[1]!)).toEqual(['B', 'D', 'C']);
  expect(await namesOf(registry(support), paths[1]!)).toEqual(['B', 'D', 'C']);
  // Another window's Notebook was shown later; this window's own still comes first.
  expect(await namesOf(list, paths[0]!)).toEqual(['A', 'B', 'D']);
});

test('one Registered Notebook is listed alone', async () => {
  const { list, paths } = await registered('A');
  await list.showed(paths);
  expect(await namesOf(list, paths[0]!)).toEqual(['A']);
});

test('reopening several windows at launch keeps the order they were last shown in', async () => {
  const { list, paths } = await registered('A', 'B', 'C');
  for (const i of [0, 2, 1]) await list.showed([paths[i]!]);
  await list.showed([paths[0]!, paths[1]!]);
  expect(await namesOf(list, paths[2]!)).toEqual(['C', 'B', 'A']);
});

test('a registry file from an earlier version loads, its Notebooks listed in the order they were added', async () => {
  const { paths } = await registered('A', 'B', 'C', 'D');
  const [a, , c] = paths as [string, string, string];
  for (const lastShown of [undefined, 'broken', [7, null]]) {
    await writeFile(
      join(support, 'notebooks.json'),
      JSON.stringify({ notebooks: paths, open: [c], lastShown }),
    );
    const list = registry(support);
    expect(await list.load()).toEqual({ notebooks: paths, open: [c], lastShown: [] });
    expect(await namesOf(list, c)).toEqual(['C', 'A', 'B']);
    await list.showed([c]);
    await list.showed([a]);
    expect(await namesOf(list, a)).toEqual(['A', 'C', 'B']);
  }
});

test('a Notebook whose folder is missing is left out, the next in its place, and is back with its folder', async () => {
  const { list, paths } = await registered('A', 'B', 'C', 'D');
  for (const path of paths) await list.showed([path]);
  await rm(paths[2]!, { recursive: true });
  expect(await namesOf(list, paths[3]!)).toEqual(['D', 'B', 'A']);
  await mkdir(paths[2]!);
  expect(await namesOf(list, paths[3]!)).toEqual(['D', 'C', 'B']);
});

test('a removed Notebook leaves the list; a located one keeps its place in it', async () => {
  const { list, paths } = await registered('A', 'B', 'C', 'D');
  for (const path of paths) await list.showed([path]);
  await list.remove(paths[2]!);
  expect(await namesOf(list, paths[3]!)).toEqual(['D', 'B', 'A']);

  const moved = join(support, 'folders', 'Moved');
  await mkdir(moved);
  await list.locate(paths[1]!, moved);
  expect(await namesOf(list, paths[3]!)).toEqual(['D', 'Moved', 'A']);
});

test('a Notebook located at the folder of another Registered one is listed once', async () => {
  const { list, paths } = await registered('A', 'B', 'C');
  for (const path of paths) await list.showed([path]);
  await list.locate(paths[0]!, paths[1]!);
  expect((await list.load()).notebooks).toEqual([paths[1], paths[2]]);
  expect(await namesOf(list, paths[2]!)).toEqual(['C', 'B']);
});

test('listed Notebooks with the same name carry the label the Switch Notebook menu gives them', async () => {
  const { list, paths } = await registered('Notes', 'Work', 'Old/Notes');
  for (const path of paths) await list.showed([path]);
  expect(await list.listed(paths[2]!, existsSync)).toEqual([
    { path: paths[2], name: 'Notes', label: `Notes — ${paths[2]}` },
    { path: paths[1], name: 'Work', label: 'Work' },
    { path: paths[0], name: 'Notes', label: `Notes — ${paths[0]}` },
  ]);
});
