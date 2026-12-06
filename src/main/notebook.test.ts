import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { listNotes } from './notebook';

let notebook: string;

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-notebook-'));
});

afterEach(async () => {
  await rm(notebook, { recursive: true, force: true });
});

async function put(path: string) {
  await mkdir(join(notebook, path, '..'), { recursive: true });
  await writeFile(join(notebook, path), '');
}

test('lists the Title of every Note at every depth, skipping dot folders and other files', async () => {
  await put('Inbox.md');
  await put('Projects/Neuron/Walking skeleton.md');
  await put('Projects/Inbox.md');
  await put('Projects/diagram.png');
  await put('README.txt');
  await put('.trash/Old.md');
  await put('.git/HEAD.md');
  await put('Projects/.obsidian/workspace.md');

  const notes = await listNotes(notebook);

  expect(notes.map((note) => note.title)).toEqual(['Inbox', 'Inbox', 'Walking skeleton']);
  expect(notes.map((note) => note.path)).toEqual([
    join(notebook, 'Inbox.md'),
    join(notebook, 'Projects/Inbox.md'),
    join(notebook, 'Projects/Neuron/Walking skeleton.md'),
  ]);
});
