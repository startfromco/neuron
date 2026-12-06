import { mkdtemp, readdir, rm } from 'node:fs/promises';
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
  expect(await registry(support).load()).toEqual({ notebooks: [], open: [] });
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

  expect(await registry(support).load()).toEqual({ notebooks: ['/Users/me/Work'], open: [] });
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
