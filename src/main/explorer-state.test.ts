import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Folder } from '../shared/notebook';
import { explorerState } from './explorer-state';

let support: string;

beforeEach(async () => {
  support = await mkdtemp(join(tmpdir(), 'neuron-support-'));
});

afterEach(async () => {
  await rm(support, { recursive: true, force: true });
});

const tree: Folder = {
  kind: 'folder',
  name: '',
  path: '',
  children: [{ kind: 'note', name: 'Inbox', path: 'Inbox.md', modified: 1 }],
};

test('starts empty for a Notebook it has never seen', async () => {
  expect(await explorerState(support, '/Users/me/Notes').load()).toEqual({
    tree: null,
    unfolded: [],
    tabs: [],
    selected: null,
    width: 0.5,
  });
});

test('remembers the tree, the unfolded Folders, the Tabs and the selected row, per Notebook', async () => {
  const notes = explorerState(support, '/Users/me/Notes');
  await notes.saveTree(tree);
  await notes.saveUnfolded(['Projects', 'Projects/Neuron']);
  await notes.saveTabs({ tabs: ['Inbox.md', 'Projects/Plan.md'], selected: 'Inbox.md' });

  expect(await explorerState(support, '/Users/me/Notes').load()).toEqual({
    tree,
    unfolded: ['Projects', 'Projects/Neuron'],
    tabs: ['Inbox.md', 'Projects/Plan.md'],
    selected: 'Inbox.md',
    width: 0.5,
  });
  expect(await explorerState(support, '/Users/me/Work').load()).toEqual({
    tree: null,
    unfolded: [],
    tabs: [],
    selected: null,
    width: 0.5,
  });
});

test('treats a broken saved file as missing', async () => {
  const notes = explorerState(support, '/Users/me/Notes');
  await notes.saveUnfolded(['Projects']);
  const [dir] = await readdir(join(support, 'Notebooks'));
  await writeFile(join(support, 'Notebooks', dir!, 'unfolded.json'), '{ half a file');

  expect((await notes.load()).unfolded).toEqual([]);
});

test('remembers the window size and position, per Notebook', async () => {
  const bounds = { x: 10, y: 20, width: 900, height: 600 };
  await explorerState(support, '/Users/me/Notes').saveBounds(bounds);
  expect(await explorerState(support, '/Users/me/Notes').loadBounds()).toEqual(bounds);
  expect(await explorerState(support, '/Users/me/Work').loadBounds()).toBeNull();
});

test('remembers the split width, per Notebook', async () => {
  await explorerState(support, '/Users/me/Notes').saveWidth(0.3);
  expect((await explorerState(support, '/Users/me/Notes').load()).width).toBe(0.3);
  expect((await explorerState(support, '/Users/me/Work').load()).width).toBe(0.5);
});
