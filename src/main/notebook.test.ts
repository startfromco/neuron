import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import { createFolder, createNote, readNote, readTree, renameItem, writeNote } from './notebook';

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

test('renameItem renames a Note or Folder in place, appending " 2" on a clash and never overwriting', async () => {
  await put('Projects/Plan.md');
  await put('Projects/Goals.md');
  await put('Areas/x.md');
  expect(await renameItem(notebook, 'Projects/Plan.md', 'Goals')).toBe('Projects/Goals 2.md');
  expect(await renameItem(notebook, 'Projects/Goals 2.md', 'goals 2')).toBe('Projects/goals 2.md');
  expect(await renameItem(notebook, 'Areas', 'Projects')).toBe('Projects 2');
  expect(await renameItem(notebook, 'Projects 2', ' Life ')).toBe('Life');
  expect(await readdir(join(notebook, 'Projects'))).toEqual(['Goals.md', 'goals 2.md']);
  expect(await readdir(join(notebook, 'Life'))).toEqual(['x.md']);
});

test('renameItem refuses banned names, the Notebook itself and paths outside it', async () => {
  await put('Plan.md');
  await expect(renameItem(notebook, 'Plan.md', 'a:b')).rejects.toThrow('Not a name');
  await expect(renameItem(notebook, '', 'Root')).rejects.toThrow('Not in this Notebook');
  await expect(renameItem(notebook, '../x.md', 'y')).rejects.toThrow('Not a Note in this Notebook');
  await expect(renameItem(notebook, 'Missing.md', 'y')).rejects.toThrow('ENOENT');
  expect(await readdir(notebook)).toEqual(['Plan.md']);
});
