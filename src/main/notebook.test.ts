import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { textHash } from '../shared/hash';
import type { Folder, Item } from '../shared/notebook';

// The real `execFile`, watched, to see how `dataless` splits its `find` calls.
vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof import('node:child_process')>();
  return { ...real, execFile: vi.fn<typeof real.execFile>(real.execFile) };
});
import {
  attachFiles,
  attachmentFolder,
  createFolder,
  createBlank,
  createNote,
  dataless,
  discardCopies,
  fileChanges,
  datalessIn,
  download,
  downloadLimit,
  newFileProblem,
  newJson,
  inNotebook,
  itemFile,
  readFiles,
  readNote,
  readAttachments,
  readJson,
  readTree,
  otherCaseOf,
  renameItem,
  saveAttachment,
  stamp,
  writeConflictedCopy,
  writeJson,
  writeNote,
} from './notebook';

let notebook: string;

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-notebook-'));
});

afterEach(async () => {
  await rm(notebook, { recursive: true, force: true });
});

/** The file's modified time, as a walk reads it. */
const modifiedOf = async (path: string) => (await stat(join(notebook, path))).mtimeMs;

async function put(path: string, text = '') {
  await mkdir(join(notebook, path, '..'), { recursive: true });
  await writeFile(join(notebook, path), text);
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

test('lists Drawings among Notes by name, outside the hidden folders', async () => {
  await put('B.md');
  await put('A plan.excalidraw');
  await put('Work/Sketch.excalidraw');
  await put('.trash/Gone.excalidraw');
  await put('.attachment/Kept.excalidraw');

  const tree = await readTree(notebook, ['.attachment']);

  expect(outline(tree.children)).toEqual([{ Work: ['Sketch'] }, 'A plan', 'B']);
  expect(tree.children[1]).toMatchObject({ kind: 'drawing', path: 'A plan.excalidraw' });
});

test('reads a Drawing without rewriting it, and refuses anything that is not one', async () => {
  await put('Plan.excalidraw', '{"type":"excalidraw"}');
  await put('Plan.md', 'text');
  const before = (await stat(join(notebook, 'Plan.excalidraw'))).mtimeMs;
  expect(await readJson(notebook, 'Plan.excalidraw')).toBe('{"type":"excalidraw"}');
  expect((await stat(join(notebook, 'Plan.excalidraw'))).mtimeMs).toBe(before);
  await expect(readJson(notebook, 'Plan.md')).rejects.toThrow('Not a Drawing in this Notebook');
  await expect(readJson(notebook, '../Plan.excalidraw')).rejects.toThrow(
    'Not a Drawing in this Notebook',
  );
});

test('writes a new Drawing whole at its name, or the next free one, never over a file', async () => {
  const drawn = (path: string, text: string) => newJson(notebook, path, text);
  expect(await drawn('Untitled.excalidraw', 'one')).toBe('Untitled.excalidraw');
  expect(await drawn('Untitled.excalidraw', 'two')).toBe('Untitled 2.excalidraw');
  expect(await drawn('Untitled 2.excalidraw', 'three')).toBe('Untitled 3.excalidraw');
  // A number a person typed is theirs, not a count.
  for (const title of ['Chapter 1', 'Week 01', 'Plan 2026'])
    expect(await drawn(`Titles/${title}.todo`, 'one')).toBe(`Titles/${title}.todo`);
  expect(await drawn('Titles/Plan 2026.todo', 'two')).toBe('Titles/Plan 2026 2.todo');
  await put('Untitled.md'); // a Note may share the Title
  expect(await readFile(join(notebook, 'Untitled.excalidraw'), 'utf8')).toBe('one');
  expect(await readFile(join(notebook, 'Untitled 2.excalidraw'), 'utf8')).toBe('two');
  expect((await readdir(notebook)).filter((name) => /\.(creating|saving)$/.test(name))).toEqual([]);
  await expect(drawn('Plan.md', '')).rejects.toThrow('Not a Drawing');
  await expect(drawn('../Plan.excalidraw', '')).rejects.toThrow('Not a Drawing');
});

test('refuses a new Drawing outside the Notebook, in a Special folder, or over a file', async () => {
  const folders = {
    attachmentFolder: '.attachment',
    archiveFolder: '.archive',
    trashFolder: '.trash',
  };
  const problem = (path: string) => newFileProblem(notebook, join(notebook, path), folders);
  await put('Plan.excalidraw');
  expect(await problem('New.excalidraw')).toBeNull();
  expect(await problem('Projects/New.excalidraw')).toBeNull();
  expect(await problem('../New.excalidraw')).toMatch('inside the Notebook');
  expect(await problem('.Trash/New.excalidraw')).toMatch('Trash');
  expect(await problem('.archive/a/New.excalidraw')).toMatch('Archive');
  expect(await problem('.attachment/New.excalidraw')).toMatch('Attachments');
  expect(await problem('Plan.excalidraw')).toMatch('already');
  expect(await problem('New.md')).toMatch('.excalidraw');
  for (const name of ['a:b', 'a#b', 'a^b', 'a[b', 'a]b', 'a|b', '.hidden'])
    expect(await problem(`${name}.excalidraw`)).toMatch('name');
});

test('writes a blank Drawing, making its Folders, and never over a file', async () => {
  expect(await createBlank(notebook, 'Projects/Plan.excalidraw')).toBe('Projects/Plan.excalidraw');
  const blank = JSON.parse(await readFile(join(notebook, 'Projects/Plan.excalidraw'), 'utf8'));
  expect(blank).toMatchObject({ type: 'excalidraw', version: 2, elements: [], files: {} });
  await expect(createBlank(notebook, 'Projects/Plan.excalidraw')).rejects.toThrow('EEXIST');
  await expect(createBlank(notebook, 'Plan.md')).rejects.toThrow('Not a Drawing');
  await expect(createBlank(notebook, '../Plan.excalidraw')).rejects.toThrow('Not a Drawing');
  // The same names New Note refuses.
  await expect(createBlank(notebook, 'a|b.excalidraw')).rejects.toThrow('Not a name');
  await expect(createBlank(notebook, 'Projects/a#b.excalidraw')).rejects.toThrow('Not a name');
});

test('writes a Drawing whole, and refuses anything that is not one', async () => {
  await put('Plan.excalidraw', '{"type":"excalidraw"}');
  await writeJson(notebook, 'Plan.excalidraw', '{"type":"excalidraw","elements":[]}');
  expect(await readJson(notebook, 'Plan.excalidraw')).toBe('{"type":"excalidraw","elements":[]}');
  expect(await readdir(notebook)).toEqual(['Plan.excalidraw']);
  await expect(writeJson(notebook, 'Plan.md', '{}')).rejects.toThrow(
    'Not a Drawing in this Notebook',
  );
  await expect(writeJson(notebook, '../Plan.excalidraw', '{}')).rejects.toThrow(
    'Not a Drawing in this Notebook',
  );
});

test('writes a Drawing only while its file holds what was last read, or is gone', async () => {
  await put('Plan.excalidraw', 'theirs');
  expect(await writeJson(notebook, 'Plan.excalidraw', 'mine', await textHash('read'))).toBe(false);
  expect(await readJson(notebook, 'Plan.excalidraw')).toBe('theirs');
  expect(await writeJson(notebook, 'Plan.excalidraw', 'mine', await textHash('theirs'))).toBe(
    await modifiedOf('Plan.excalidraw'),
  );
  await rm(join(notebook, 'Plan.excalidraw'));
  expect(await writeJson(notebook, 'Plan.excalidraw', 'back', await textHash('mine'))).toBe(
    await modifiedOf('Plan.excalidraw'),
  );
  expect(await readJson(notebook, 'Plan.excalidraw')).toBe('back');
});

test('reads the attachment folder as its files with their extensions, without Notes or dot files', async () => {
  await put('.attachment/photo.png');
  await put('.attachment/scans/bill.pdf');
  await put('.attachment/stray.md');
  await put('.attachment/.DS_Store');

  expect(outline((await readAttachments(notebook))!.children)).toEqual([
    { scans: ['bill.pdf'] },
    'photo.png',
  ]);
  expect(await readAttachments(notebook, 'missing')).toBeNull();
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

test('writeNote with the hash of the text last read refuses to replace a change made on disk since', async () => {
  await put('Plan.md', 'one\r\ntwo');
  // The Editor read the file's line breaks as `\n`.
  expect(await writeNote(notebook, 'Plan.md', 'one\ntwo!', await textHash('one\ntwo'))).toBe(
    await modifiedOf('Plan.md'),
  );
  await writeFile(join(notebook, 'Plan.md'), 'theirs'); // an agent writes it
  expect(await writeNote(notebook, 'Plan.md', 'mine', await textHash('one\ntwo!'))).toBe(false);
  expect(await readNote(notebook, 'Plan.md')).toBe('theirs');
  // Deleted outside: the save puts it back.
  await rm(join(notebook, 'Plan.md'));
  expect(await writeNote(notebook, 'Plan.md', 'mine', await textHash('theirs'))).toBe(
    await modifiedOf('Plan.md'),
  );
  expect(await readNote(notebook, 'Plan.md')).toBe('mine');
});

test('a save told what the file holds compares with that, and reads nothing', async () => {
  // The file here stands for an online-only one: what it holds comes from the caller, never a read.
  await put('Plan.md', 'not read');
  await put('Map.excalidraw', 'not read');
  const expected = await textHash('kept');
  const holds = (text: string | null) => async () => text;
  expect(await writeNote(notebook, 'Plan.md', 'mine', expected, holds('theirs'))).toBe(false);
  expect(await writeJson(notebook, 'Map.excalidraw', '{}', expected, holds('theirs'))).toBe(false);
  expect(await readNote(notebook, 'Plan.md')).toBe('not read');
  expect(await writeNote(notebook, 'Plan.md', 'mine', expected, holds('kept'))).toBe(
    await modifiedOf('Plan.md'),
  );
  expect(await writeJson(notebook, 'Map.excalidraw', '{}', expected, holds('kept'))).toBe(
    await modifiedOf('Map.excalidraw'),
  );
  expect(await readNote(notebook, 'Plan.md')).toBe('mine');
  // What it holds cannot be told (offline): the save fails, rather than replace a change unseen.
  const offline = async () => {
    throw new Error('Not downloaded');
  };
  await expect(writeNote(notebook, 'Plan.md', 'again', expected, offline)).rejects.toThrow(
    'Not downloaded',
  );
  expect(await readNote(notebook, 'Plan.md')).toBe('mine');
});

test('a download gets two minutes, and longer the larger the file', () => {
  expect(downloadLimit(0)).toBe(120_000);
  expect(downloadLimit(2 * 1024)).toBe(120_032);
  // 500 MB at 64 KB a second is a little over two hours.
  expect(downloadLimit(500 * 1024 * 1024)).toBe(120_000 + 8_192_000);
});

test('writeNote returns the modified time a walk of the Notebook then reads, so Search need not read the Note again', async () => {
  await put('Plan.md', 'one');
  const modified = await writeNote(notebook, 'Plan.md', 'two');
  const tree = await readTree(notebook);
  expect(tree.children).toEqual([expect.objectContaining({ path: 'Plan.md', modified })]);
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

test('saves a Drawing’s Conflicted copy as a Drawing', async () => {
  await put('Plan.excalidraw');
  const day = new Date(2026, 11, 11);
  const copy = await writeConflictedCopy(notebook, 'Plan.excalidraw', 'mine', day);
  expect(copy).toBe('Plan (conflicted copy 2026-12-11).excalidraw');
  expect(await readJson(notebook, copy)).toBe('mine');
  await expect(writeConflictedCopy(notebook, 'Plan.png', 'x', day)).rejects.toThrow('Not a Note');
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

test('renameItem takes a name that differs only in case, or in how its accent is stored, for the same item', async () => {
  const stored = 'cafe\u0301';
  await mkdir(join(notebook, stored));
  expect(await renameItem(notebook, stored, 'Caf\u00e9')).toBe('Caf\u00e9');
  await mkdir(join(notebook, 'the\u0301'));
  expect(await renameItem(notebook, 'the\u0301', 'th\u00e9')).toBe('the\u0301');
});

test('otherCaseOf gives the name on disk of an item its path opens in another case, and nothing else', async () => {
  await mkdir(join(notebook, 'Work/Caf\u00e9'), { recursive: true });
  await writeFile(join(notebook, 'Work/Caf\u00e9/Plan.md'), '');
  // A disk that minds case opens nothing at the other name.
  const ignored = existsSync(join(notebook, 'WORK'));
  expect(await otherCaseOf(notebook, 'work')).toBe(ignored ? 'Work' : null);
  expect(await otherCaseOf(notebook, 'work/Caf\u00e9/plan.md')).toBe(
    ignored ? 'Work/Caf\u00e9/Plan.md' : null,
  );
  expect(await otherCaseOf(notebook, 'Work/Caf\u00e9/Plan.md')).toBeNull();
  expect(await otherCaseOf(notebook, 'Work/Cafe\u0301/Plan.md')).toBeNull();
  expect(await otherCaseOf(notebook, 'Missing.md')).toBeNull();
});

test('renameItem refuses banned names, the Notebook itself and paths outside it', async () => {
  await put('Plan.md');
  await expect(renameItem(notebook, 'Plan.md', 'a:b')).rejects.toThrow('Not a name');
  await expect(renameItem(notebook, '', 'Root')).rejects.toThrow('Not in this Notebook');
  await expect(renameItem(notebook, '../x.md', 'y')).rejects.toThrow('Not a Note in this Notebook');
  await expect(renameItem(notebook, 'Missing.md', 'y')).rejects.toThrow('ENOENT');
  expect(await readdir(notebook)).toEqual(['Plan.md']);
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

test("the folder-name Setting wins over Obsidian's", async () => {
  await put('.obsidian/app.json', JSON.stringify({ attachmentFolderPath: 'assets' }));
  expect(await attachmentFolder(notebook, 'Plan.md', 'Files')).toBe('Files');
  expect(await saveAttachment(notebook, 'Plan.md', 'a.png', new Uint8Array([1]), 'Files')).toBe(
    'Files/a.png',
  );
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

describe('files chosen as Attachments', () => {
  let outside: string;
  beforeEach(async () => {
    outside = await mkdtemp(join(tmpdir(), 'neuron-outside-'));
  });
  afterEach(() => rm(outside, { recursive: true, force: true }));
  const chosen = async (path: string, text = path) => {
    await writeFile(join(outside, path), text);
    return join(outside, path);
  };

  test('from outside are copied into the attachment folder, numbered on a clash', async () => {
    await put('.attachment/photo.png');
    const files = [await chosen('photo.png', 'new'), await chosen('quote.pdf')];
    expect(await attachFiles(notebook, 'Home/Moving.todo', files)).toMatchObject({
      names: ['photo 1.png', 'quote.pdf'],
      failed: [],
    });
    expect(await readFile(join(notebook, '.attachment/photo 1.png'), 'utf8')).toBe('new');
    expect(await readFile(join(outside, 'photo.png'), 'utf8')).toBe('new'); // left where it was
  });

  test('already in the Notebook are used where they are', async () => {
    await put('.attachment/photo.png');
    await put('Work/diagram.png');
    const before = (await readFiles(notebook)).toSorted();
    const files = ['.attachment/photo.png', 'Work/diagram.png'].map((p) => join(notebook, p));
    expect(await attachFiles(notebook, 'Moving.todo', files)).toEqual({
      names: ['photo.png', 'diagram.png'],
      paths: ['.attachment/photo.png', 'Work/diagram.png'],
      alike: [],
      failed: [],
      copies: [],
    });
    expect((await readFiles(notebook)).toSorted()).toEqual(before);
  });

  test('no Task took lose the copies made of them, and nothing else', async () => {
    await put('.attachment/photo.png', 'mine');
    await put('Work/diagram.png');
    const { copies } = await attachFiles(notebook, 'Moving.todo', [
      await chosen('photo.png', 'new'),
      join(notebook, 'Work/diagram.png'),
      await chosen('quote.pdf'),
      await chosen('notes.txt'),
    ]);
    // One changed since it was made is somebody's now, and one already gone is no failure.
    await put('.attachment/quote.pdf', 'signed since');
    await rm(join(notebook, '.attachment/notes.txt'));
    expect(await discardCopies(notebook, copies)).toEqual([
      '.attachment/photo 1.png',
      '.attachment/notes.txt',
    ]);
    expect((await readFiles(notebook)).toSorted()).toEqual([
      '.attachment/photo.png',
      '.attachment/quote.pdf',
      'Work/diagram.png',
    ]);
    expect(await readFile(join(notebook, '.attachment/photo.png'), 'utf8')).toBe('mine');
    expect((await readdir(outside)).toSorted()).toEqual(['notes.txt', 'photo.png', 'quote.pdf']);
  });

  test('answer with what they changed among the files, for the window’s listing', async () => {
    await put('.attachment/photo.png');
    await put('Work/diagram.png');
    const row = (path: string) => ({
      kind: 'note',
      name: path.slice(path.lastIndexOf('/') + 1),
      path,
      modified: expect.any(Number),
    });
    // One used where it is counts as added: the window may not have heard of it yet.
    const added = ['.attachment/photo.png', 'Work/diagram.png', '.attachment/gone already.png'];
    expect(await fileChanges(notebook, { added })).toEqual({
      folder: '.attachment',
      removed: [],
      put: [row('.attachment/photo.png'), row('Work/diagram.png')],
    });
    expect(await fileChanges(notebook, { removed: ['Files/a.png'] }, 'Files')).toEqual({
      folder: 'Files',
      removed: ['Files/a.png'],
      put: [],
    });
  });

  test('in the Notebook under a name that finds another file get a copy with a name of their own', async () => {
    await writeFile(join(notebook, 'plan.png'), 'root');
    await mkdir(join(notebook, 'Work'), { recursive: true });
    await writeFile(join(notebook, 'Work/plan.png'), 'work');
    const { names } = await attachFiles(notebook, 'Moving.todo', [join(notebook, 'Work/plan.png')]);
    expect(names).toEqual(['plan 1.png']);
    expect(await readFile(join(notebook, '.attachment/plan 1.png'), 'utf8')).toBe('work');
    // Beside the Todo it is the one its name finds.
    expect(
      await attachFiles(notebook, 'Work/Moving.todo', [join(notebook, 'Work/plan.png')]),
    ).toMatchObject({ names: ['plan.png'], paths: ['Work/plan.png'], alike: ['plan.png'] });
  });

  test('in the Archive or the Trash, where no name finds them, are copied out', async () => {
    await put('.trash/old.png');
    expect(
      (await attachFiles(notebook, 'Moving.todo', [join(notebook, '.trash/old.png')])).names,
    ).toEqual(['old.png']);
    expect(await readFiles(notebook)).toEqual(['.attachment/old.png']);
  });

  test('in an Archive or a Trash that is a Folder like any other are copied out too', async () => {
    await put('Old/plan.png', 'archived');
    await put('Bin/list.pdf', 'trashed');
    const files = ['Old/plan.png', 'Bin/list.pdf'].map((p) => join(notebook, p));
    const { names } = await attachFiles(notebook, 'Moving.todo', files, {
      attachmentFolder: '.attachment',
      archiveFolder: 'Old',
      trashFolder: 'Bin',
    });
    expect(names).toEqual(['plan 1.png', 'list 1.pdf']);
    expect(await readFile(join(notebook, '.attachment/plan 1.png'), 'utf8')).toBe('archived');
  });

  test('in an attachment folder that is a link to one elsewhere are used where they are', async () => {
    await chosen('photo.png');
    await symlink(outside, join(notebook, '.attachment'));
    const files = [join(notebook, '.attachment/photo.png'), join(outside, 'photo.png')];
    expect(await attachFiles(notebook, 'Moving.todo', files)).toEqual({
      names: ['photo.png', 'photo.png'],
      paths: ['.attachment/photo.png', '.attachment/photo.png'],
      alike: [],
      failed: [],
      copies: [],
    });
    expect(await readdir(outside)).toEqual(['photo.png']);
  });

  test('already in the Notebook are known however the Mac spells their accents, and named as on disk', async () => {
    const onDisk = 'caf\u00e9.png';
    await put(onDisk);
    const { names } = await attachFiles(notebook, 'Moving.todo', [
      join(notebook, onDisk.normalize('NFD')),
    ]);
    expect(names).toEqual([onDisk]);
    expect(await readFiles(notebook)).toEqual([onDisk]);
  });

  test('a Note, a Drawing, a Todo or a Folder is refused, and the others still go in', async () => {
    await put('Plan.md');
    await mkdir(join(outside, 'Folder'));
    const files = [
      join(notebook, 'Plan.md'),
      await chosen('Board.excalidraw'),
      await chosen('List.todo'),
      join(outside, 'Folder'),
      join(outside, 'gone.png'),
      await chosen('ok.png'),
    ];
    const { names, failed } = await attachFiles(notebook, 'Moving.todo', files);
    expect(names).toEqual(['ok.png']);
    expect(failed).toEqual(['Plan.md', 'Board.excalidraw', 'List.todo', 'Folder', 'gone.png']);
  });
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

test('finds no online-only files in a folder that is all on disk, and lists them all as downloaded', async () => {
  await put('Plan.md', 'text');
  await put('Projects/Inbox.md');
  await put('.trash/Old.md');

  expect(await dataless(notebook)).toEqual(new Set());
  expect(await datalessIn(notebook, ['.trash', '.archive'])).toEqual(new Set());
  expect(await dataless(notebook, ['Plan.md', 'Gone.md'])).toEqual(new Set());
  expect(JSON.stringify(await readTree(notebook))).not.toContain('online');
  expect(await stamp(join(notebook, 'Plan.md'))).toMatchObject({ size: 4, online: false });
});

test('looks for online-only files outside dot folders and inside the special folders', async () => {
  vi.mocked(execFile).mockClear();
  await datalessIn(notebook, ['.archive', 'Trash']);
  const [, args] = vi.mocked(execFile).mock.calls[0]!;
  expect(args!.join(' ')).toBe(
    '. ./.archive ./Trash -mindepth 1 -name .* -prune -o -type f -flags +dataless -print0',
  );
});

test('downloading a file reads it outside main, and says when it could not', async () => {
  await put('Plan.md', 'text');
  expect(await download(join(notebook, 'Plan.md'))).toBe(true);
  expect(await download(join(notebook, 'Gone.md'))).toBe(false);
});

test('asks about thousands of long paths in several finds, each well under the argument limit', async () => {
  const paths = Array.from({ length: 5000 }, (_, i) => `${'Long folder name '.repeat(12)}/${i}.md`);
  vi.mocked(execFile).mockClear();
  expect(await dataless(notebook, [...paths, 'Plan.md'])).toEqual(new Set());
  const calls = vi.mocked(execFile).mock.calls;
  expect(calls.length).toBeGreaterThan(1);
  for (const [, args] of calls) expect(Buffer.byteLength(args!.join(' '))).toBeLessThan(300 * 1024);
  const asked = calls.flatMap(([, args]) => args!.filter((a) => a.startsWith('./')));
  expect(asked).toHaveLength(5001);
});

test('gives the file of a path inside the Notebook and refuses one outside it', () => {
  expect(itemFile(notebook, 'Projects/Plan.md')).toBe(join(notebook, 'Projects/Plan.md'));
  expect(() => itemFile(notebook, '../Elsewhere.md')).toThrow('Not in this Notebook');
  expect(() => itemFile(notebook, '/etc/passwd')).toThrow('Not in this Notebook');
});

test('a Todo is listed, read, written and made as a Drawing is, under its own extension', async () => {
  expect(await createBlank(notebook, 'Projects/Moving.todo')).toBe('Projects/Moving.todo');
  expect(await readJson(notebook, 'Projects/Moving.todo')).toBe(
    '{\n  "type": "neuron-todo",\n  "version": 1,\n  "tasks": []\n}\n',
  );
  await expect(createBlank(notebook, 'Projects/Moving.todo')).rejects.toThrow('EEXIST');
  expect(await newJson(notebook, 'Projects/Moving.todo', 'first')).toBe('Projects/Moving 2.todo');
  await writeJson(notebook, 'Projects/Moving.todo', 'mine');
  expect(await readJson(notebook, 'Projects/Moving.todo')).toBe('mine');
  await expect(readJson(notebook, '../Moving.todo')).rejects.toThrow('Not a Todo in this Notebook');

  const tree = await readTree(notebook);
  const projects = tree.children.find((item) => item.path === 'Projects');
  expect(projects?.kind === 'folder' && projects.children).toMatchObject([
    { kind: 'todo', name: 'Moving', path: 'Projects/Moving.todo' },
    { kind: 'todo', name: 'Moving 2', path: 'Projects/Moving 2.todo' },
  ]);

  expect(await renameItem(notebook, 'Projects/Moving.todo', 'House.todo')).toBe(
    'Projects/House.todo',
  );
  const copy = await writeConflictedCopy(
    notebook,
    'Projects/House.todo',
    'theirs',
    new Date(2026, 11, 25),
  );
  expect(copy).toBe('Projects/House (conflicted copy 2026-12-25).todo');
});

test('a new Todo is refused where a new Drawing is, and under any other extension', async () => {
  const folders = {
    attachmentFolder: '.attachment',
    archiveFolder: '.archive',
    trashFolder: '.trash',
  };
  const problem = (path: string) => newFileProblem(notebook, join(notebook, path), folders, 'todo');
  expect(await problem('New.todo')).toBeNull();
  expect(await problem('.trash/New.todo')).toMatch('A new Todo can’t go in the Trash folder.');
  expect(await problem('New.excalidraw')).toMatch('A Todo’s name ends in .todo.');
});
