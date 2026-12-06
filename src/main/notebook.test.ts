import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import {
  createFolder,
  createNote,
  readNote,
  readTree,
  writeConflictedCopy,
  writeNote,
} from './notebook';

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

const outline = (items: Item[]): unknown[] =>
  items.map((item) =>
    item.kind === 'folder' ? { [item.name]: outline(item.children) } : item.name,
  );

test('reads Folders first, then Notes, both A to Z, skipping dot folders at every depth and other files', async () => {
  await put('inbox.md');
  await put('Archive notes.md');
  await put('Projects/Neuron/Walking skeleton.md');
  await put('Projects/Inbox.md');
  await put('Projects/diagram.png');
  await put('areas/.gitkeep');
  await put('README.txt');
  await put('.trash/Old.md');
  await put('.git/HEAD.md');
  await put('Projects/.obsidian/workspace.md');

  const tree = await readTree(notebook);

  expect(outline(tree.children)).toEqual([
    { areas: [] },
    { Projects: [{ Neuron: ['Walking skeleton'] }, 'Inbox'] },
    'Archive notes',
    'inbox',
  ]);
});

test('hides the special folders by their Settings names at the root, and only there', async () => {
  await put('_trash_/Old.md');
  await put('Attachments/photo.md');
  await put('Projects/_trash_/Kept.md');

  const tree = await readTree(notebook, ['_trash_', 'Attachments']);

  expect(outline(tree.children)).toEqual([{ Projects: [{ _trash_: ['Kept'] }] }]);
});

test('gives each item its path inside the Notebook and each Note its modified date', async () => {
  await put('Projects/Plan.md');
  const when = new Date('2026-11-03T10:00:00Z');
  await utimes(join(notebook, 'Projects/Plan.md'), when, when);

  const tree = await readTree(notebook);

  const projects = tree.children[0] as Folder;
  expect(projects.path).toBe('Projects');
  expect(projects.children[0]).toEqual({
    kind: 'note',
    name: 'Plan',
    path: 'Projects/Plan.md',
    modified: when.getTime(),
  });
});

test('reads a Note by its path inside the Notebook', async () => {
  await mkdir(join(notebook, 'Projects'));
  await writeFile(join(notebook, 'Projects/Plan.md'), '# Plan\n');
  expect(await readNote(notebook, 'Projects/Plan.md')).toBe('# Plan\n');
});

test('refuses paths outside the Notebook and files that are not Notes', async () => {
  await writeFile(join(notebook, 'secret.txt'), 'no');
  await expect(readNote(notebook, '../outside.md')).rejects.toThrow('Not a Note in this Notebook');
  await expect(readNote(notebook, '/etc/hosts.md')).rejects.toThrow('Not a Note in this Notebook');
  await expect(readNote(notebook, 'secret.txt')).rejects.toThrow('Not a Note in this Notebook');
});

test('writeNote replaces the file in one step, leaving nothing beside it', async () => {
  await mkdir(join(notebook, 'Projects'));
  await writeFile(join(notebook, 'Projects/Plan.md'), '# Plan\n');
  const before = await stat(join(notebook, 'Projects/Plan.md'));

  await writeNote(notebook, 'Projects/Plan.md', '# Plan\n\nShip it.\n');

  expect(await readNote(notebook, 'Projects/Plan.md')).toBe('# Plan\n\nShip it.\n');
  // A new file renamed over the old one, never the old one rewritten in place.
  expect((await stat(join(notebook, 'Projects/Plan.md'))).ino).not.toBe(before.ino);
  expect(await readdir(join(notebook, 'Projects'))).toEqual(['Plan.md']);
});

test('writeNote refuses paths outside the Notebook and files that are not Notes', async () => {
  await expect(writeNote(notebook, '../outside.md', 'x')).rejects.toThrow(
    'Not a Note in this Notebook',
  );
  await expect(writeNote(notebook, 'notes.txt', 'x')).rejects.toThrow(
    'Not a Note in this Notebook',
  );
  expect(await readdir(notebook)).toEqual([]);
});

test('saves text beside a Note as its dated Conflicted copy, never over another', async () => {
  await put('Projects/Plan.md');
  const day = new Date(2026, 11, 6, 23, 59);
  const first = await writeConflictedCopy(notebook, 'Projects/Plan.md', 'mine', day);
  expect(first).toBe('Projects/Plan (conflicted copy 2026-12-06).md');
  expect(await readNote(notebook, first)).toBe('mine');
  const second = await writeConflictedCopy(notebook, 'Projects/Plan.md', 'again', day);
  expect(second).toBe('Projects/Plan (conflicted copy 2026-12-06 2).md');
  expect(await readNote(notebook, first)).toBe('mine');
  await expect(writeConflictedCopy(notebook, '../Plan.md', 'x', day)).rejects.toThrow('Not a Note');
});

test('createNote writes a new Note in its Folder, appending " 2" on a Title clash and never overwriting', async () => {
  await put('Projects/Plan.md');
  expect(await createNote(notebook, 'Projects', 'Plan', 'new')).toBe('Projects/Plan 2.md');
  expect(await createNote(notebook, 'Projects', 'Plan', 'newer')).toBe('Projects/Plan 3.md');
  expect(await createNote(notebook, '', ' Inbox ', 'x')).toBe('Inbox.md');
  // A Broken link may name Folders not made yet.
  expect(await createNote(notebook, 'Ideas/New', 'Sync conflicts', 'y')).toBe(
    'Ideas/New/Sync conflicts.md',
  );
  expect(await readNote(notebook, 'Projects/Plan.md')).toBe('');
  expect(await readNote(notebook, 'Projects/Plan 2.md')).toBe('new');
  expect(await readdir(join(notebook, 'Projects'))).toEqual(['Plan 2.md', 'Plan 3.md', 'Plan.md']);
});

test('createFolder makes a Folder, appending " 2" on a clash', async () => {
  await put('Projects/Plan.md');
  expect(await createFolder(notebook, '', 'Projects')).toBe('Projects 2');
  expect(await createFolder(notebook, 'Projects', 'Q1')).toBe('Projects/Q1');
  expect((await stat(join(notebook, 'Projects/Q1'))).isDirectory()).toBe(true);
});

test('create refuses names with / : # ^ [ ] |, hidden or empty names, and places outside the Notebook', async () => {
  for (const name of ['../up', 'a:b', '#tag', 'x^y', '[x]', 'a|b', '  ', '.hidden']) {
    await expect(createNote(notebook, '', name, 'x')).rejects.toThrow('Not a name');
    await expect(createFolder(notebook, '', name)).rejects.toThrow('Not a name');
  }
  await expect(createNote(notebook, '..', 'Out', 'x')).rejects.toThrow('Not in this Notebook');
  await expect(createFolder(notebook, '../..', 'Out')).rejects.toThrow('Not in this Notebook');
  expect(await readdir(notebook)).toEqual([]);
});
