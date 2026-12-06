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
  });
});

test('remembers the tree and the unfolded Folders, per Notebook', async () => {
  const notes = explorerState(support, '/Users/me/Notes');
  await notes.saveTree(tree);
  await notes.saveUnfolded(['Projects', 'Projects/Neuron']);

  expect(await explorerState(support, '/Users/me/Notes').load()).toEqual({
    tree,
    unfolded: ['Projects', 'Projects/Neuron'],
  });
  expect(await explorerState(support, '/Users/me/Work').load()).toEqual({
    tree: null,
    unfolded: [],
  });
});

test('treats a broken saved file as missing', async () => {
  const notes = explorerState(support, '/Users/me/Notes');
  await notes.saveUnfolded(['Projects']);
  const [dir] = await readdir(join(support, 'Notebooks'));
  await writeFile(join(support, 'Notebooks', dir!, 'unfolded.json'), '{ half a file');

  expect((await notes.load()).unfolded).toEqual([]);
});
