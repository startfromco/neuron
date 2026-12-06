import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { linkIndex } from './links';
import { readNote } from './notebook';
import { rename, why } from './rename';

let notebook: string;
let links: ReturnType<typeof linkIndex>;

async function notebookOf(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(notebook, path, '..'), { recursive: true });
    await writeFile(join(notebook, path), text);
  }
  links = linkIndex((path) => readNote(notebook, path));
  await links.build(Object.keys(files));
}
const read = (path: string) => readFile(join(notebook, path), 'utf8');

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-rename-'));
});
afterEach(async () => {
  await rm(notebook, { recursive: true, force: true });
});

const files = {
  'Plan.md': 'The plan.',
  'Inbox.md': 'See [[Plan]] and [[plan#Goals|the goals]].',
  'Work/Daily.md': 'Before [[Plan|p]] after.',
  'Work/Other.md': 'No links here.',
};

test('a Note rename rewrites every Link to it through the atomic save, and undo puts it all back', async () => {
  await notebookOf(files);
  const done = await rename(notebook, 'Plan.md', 'Roadmap', links);
  expect(done).toMatchObject({ from: 'Plan.md', to: 'Roadmap.md', notes: ['Plan.md'] });
  expect(done.written).toEqual({
    'Inbox.md': 'See [[Roadmap]] and [[Roadmap#Goals|the goals]].',
    'Work/Daily.md': 'Before [[Roadmap|p]] after.',
  });
  expect(await read('Inbox.md')).toBe(done.written['Inbox.md']);
  expect(await read('Roadmap.md')).toBe('The plan.');
  expect(links.linksTo(['Roadmap.md']).sort()).toEqual(['Inbox.md', 'Work/Daily.md']);

  const undone = await done.undo();
  expect(undone).toMatchObject({ from: 'Roadmap.md', to: 'Plan.md', notes: ['Roadmap.md'] });
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
  expect((await readdir(notebook)).sort()).toEqual(['Inbox.md', 'Plan.md', 'Work']);
  expect(links.linksTo(['Plan.md']).sort()).toEqual(['Inbox.md', 'Work/Daily.md']);
});

test('a Folder rename rewrites path Links to the Notes under it, and Notes inside it move with it', async () => {
  await notebookOf({
    'Work/Plan.md': 'Self: [[Work/Plan]].',
    'Inbox.md': '[[Work/Plan#Goals]] and [[Plan]]',
  });
  const done = await rename(notebook, 'Work', 'Jobs', links);
  expect(done.notes).toEqual(['Work/Plan.md']);
  expect(done.written).toEqual({
    'Jobs/Plan.md': 'Self: [[Jobs/Plan]].',
    'Inbox.md': '[[Jobs/Plan#Goals]] and [[Plan]]',
  });
  await done.undo();
  expect(await read('Work/Plan.md')).toBe('Self: [[Work/Plan]].');
  expect(await read('Inbox.md')).toBe('[[Work/Plan#Goals]] and [[Plan]]');
});

test('undo keeps what was typed since and puts back only the rewritten Links', async () => {
  await notebookOf(files);
  const done = await rename(notebook, 'Plan.md', 'Roadmap', links);
  await writeFile(join(notebook, 'Inbox.md'), `Typed first. ${done.written['Inbox.md']}`);
  await done.undo();
  expect(await read('Inbox.md')).toBe(`Typed first. ${files['Inbox.md']}`);
});

test('when a linking Note cannot be read nothing changes, and the reason reads as locked', async () => {
  await notebookOf(files);
  await chmod(join(notebook, 'Inbox.md'), 0o000);
  const error = await rename(notebook, 'Plan.md', 'Roadmap', links).catch((e: unknown) => e);
  await chmod(join(notebook, 'Inbox.md'), 0o644);
  expect(why(error)).toBe('it is locked by another app');
  expect((await readdir(notebook)).sort()).toEqual(['Inbox.md', 'Plan.md', 'Work']);
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
});

test('when a rewrite cannot be written every file is put back and the rename undone', async () => {
  await notebookOf(files);
  await chmod(join(notebook, 'Work'), 0o555); // Work/Daily.md cannot be replaced
  const error = await rename(notebook, 'Plan.md', 'Roadmap', links).catch((e: unknown) => e);
  await chmod(join(notebook, 'Work'), 0o755);
  expect(why(error)).toBe('it is locked by another app');
  expect((await readdir(notebook)).sort()).toEqual(['Inbox.md', 'Plan.md', 'Work']);
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
});
