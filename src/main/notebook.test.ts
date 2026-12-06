import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import {
  attachmentFolder,
  createNote,
  inNotebook,
  openNotebook,
  readFiles,
  readNote,
  readTree,
  saveAttachment,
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

test('creates a Note at the Notebook root, its created date with time and offset in Frontmatter', async () => {
  const path = await createNote(notebook, ' Groceries ');
  expect(path).toBe('Groceries.md');
  expect(await readNote(notebook, path)).toMatch(
    /^---\ncreated: \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d\n---\n$/,
  );
});

test('never overwrites a Note, and refuses a Title with / : # ^ [ ] | or none at all', async () => {
  await writeFile(join(notebook, 'Plan.md'), 'mine');
  await expect(createNote(notebook, 'Plan')).rejects.toThrow('EEXIST');
  expect(await readNote(notebook, 'Plan.md')).toBe('mine');
  for (const title of ['../up', 'a:b', '#tag', 'x^y', '[x]', 'a|b', '  ', '.hidden'])
    await expect(createNote(notebook, title)).rejects.toThrow(`Not a Title: ${title}`);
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

test('creates a Note in a Folder, making the Folder, and refuses one outside the Notebook', async () => {
  expect(await createNote(notebook, 'Sync conflicts', 'Ideas/New')).toBe(
    'Ideas/New/Sync conflicts.md',
  );
  expect(await readNote(notebook, 'Ideas/New/Sync conflicts.md')).toMatch(/^---\ncreated: /);
  await expect(createNote(notebook, 'outside', '..')).rejects.toThrow(
    'Not a Note in this Notebook',
  );
});

test('opening a Notebook creates the special folders that are missing and touches nothing else', async () => {
  await put('.obsidian/app.json');
  await put('.trash/Old.md');
  await openNotebook(notebook);
  expect((await readdir(notebook)).sort()).toEqual([
    '.archive',
    '.attachment',
    '.neuron',
    '.obsidian',
    '.trash',
  ]);
  expect(await readdir(join(notebook, '.trash'))).toEqual(['Old.md']);
  expect(await readdir(join(notebook, '.obsidian'))).toEqual(['app.json']);
});

test("the attachment folder is Obsidian's when .obsidian names one, else .attachment", async () => {
  expect(await attachmentFolder(notebook, 'Work/Plan.md')).toBe('.attachment');
  await mkdir(join(notebook, '.obsidian'));
  for (const [setting, folder] of [
    ['assets/img/', 'assets/img'],
    ['/', ''],
    ['./', 'Work'],
    ['./files', 'Work/files'],
    ['', '.attachment'],
  ]) {
    await writeFile(
      join(notebook, '.obsidian/app.json'),
      JSON.stringify({ attachmentFolderPath: setting }),
    );
    expect(await attachmentFolder(notebook, 'Work/Plan.md')).toBe(folder);
  }
  await writeFile(join(notebook, '.obsidian/app.json'), '{ not json');
  expect(await attachmentFolder(notebook, 'Work/Plan.md')).toBe('.attachment');
});

test('an Attachment is saved flat into the attachment folder, numbered on a clash, never overwriting', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  expect(await saveAttachment(notebook, 'Work/Plan.md', 'photo.png', bytes)).toBe(
    '.attachment/photo.png',
  );
  expect(await saveAttachment(notebook, 'Plan.md', 'photo.png', new Uint8Array([9]))).toBe(
    '.attachment/photo 1.png',
  );
  expect(await saveAttachment(notebook, 'Plan.md', 'photo.png', bytes)).toBe(
    '.attachment/photo 2.png',
  );
  // Embeds find files by name anywhere, so a name used in any Folder clashes too.
  await put('Work/Chart.PNG');
  expect(await saveAttachment(notebook, 'Plan.md', 'chart.png', bytes)).toBe(
    '.attachment/chart 1.png',
  );
  expect([...(await readFile(join(notebook, '.attachment/photo.png')))]).toEqual([1, 2, 3]);
  for (const name of ['../x.png', 'a/b.png', '.hidden', '', 'Note.md'])
    await expect(saveAttachment(notebook, 'Plan.md', name, bytes)).rejects.toThrow(
      'Not an Attachment name',
    );
});

test('the Notebook files are every non-Note file, in the attachment folder too, not in other dot folders', async () => {
  await put('Plan.md');
  await put('Work/diagram.png');
  await put('.attachment/Pasted image 20261206143015.png');
  await put('.trash/old.png');
  await put('.obsidian/icon.png');
  expect((await readFiles(notebook)).sort()).toEqual([
    '.attachment/Pasted image 20261206143015.png',
    'Work/diagram.png',
  ]);
});

test('inNotebook refuses anything outside the Notebook', () => {
  expect(inNotebook(notebook, join(notebook, '.attachment/a.png'))).toBe(true);
  expect(inNotebook(notebook, join(notebook, '../other/a.png'))).toBe(false);
  expect(inNotebook(notebook, '/etc/passwd')).toBe(false);
});
