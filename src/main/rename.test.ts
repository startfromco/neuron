import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { DEFAULTS } from '../shared/settings';
import { notebookIndex, type NotebookIndex } from './notebook-index';
import { batch, bookmarkAll, mirror, move, moveAll, rename, stillMoved, why } from './rename';

let notebook: string;
let support: string;
/** What the moves ask where Links resolve, and are told what moved, as in main. */
let index: NotebookIndex;

async function notebookOf(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(notebook, path, '..'), { recursive: true });
    await writeFile(join(notebook, path), text);
  }
  index = notebookIndex({
    notebook,
    database: join(support, 'search.db'),
    settings: async () => DEFAULTS,
  });
  await index.reconcile();
  await index.settled();
}
const read = (path: string) => readFile(join(notebook, path), 'utf8');
/** The Notes and Drawings Links resolve to. */
const linkables = () => [...index.resolver().paths];

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-rename-'));
  support = await mkdtemp(join(tmpdir(), 'neuron-rename-support-'));
});
afterEach(async () => {
  index?.close();
  await rm(notebook, { recursive: true, force: true });
  await rm(support, { recursive: true, force: true });
});

const files = {
  'Plan.md': 'The plan.',
  'Inbox.md': 'See [[Plan]] and [[plan#Goals|the goals]].',
  'Work/Daily.md': 'Before [[Plan|p]] after.',
  'Work/Other.md': 'No links here.',
};

test('a Note rename rewrites every Link to it through the atomic save, and undo puts it all back', async () => {
  await notebookOf(files);
  const done = await rename(notebook, 'Plan.md', 'Roadmap', index);
  await index.moved([done]);
  expect(done).toMatchObject({ from: 'Plan.md', to: 'Roadmap.md', notes: ['Plan.md'] });
  expect(done.written).toEqual({
    'Inbox.md': 'See [[Roadmap]] and [[Roadmap#Goals|the goals]].',
    'Work/Daily.md': 'Before [[Roadmap|p]] after.',
  });
  expect(await read('Inbox.md')).toBe(done.written['Inbox.md']);
  expect(await read('Roadmap.md')).toBe('The plan.');
  expect(index.linksTo(['Roadmap.md']).sort()).toEqual(['Inbox.md', 'Work/Daily.md']);

  const undone = await done.undo();
  await index.moved([undone]);
  expect(undone).toMatchObject({ from: 'Roadmap.md', to: 'Plan.md', notes: ['Roadmap.md'] });
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
  expect((await readdir(notebook)).sort()).toEqual(['Inbox.md', 'Plan.md', 'Work']);
  expect(index.linksTo(['Plan.md']).sort()).toEqual(['Inbox.md', 'Work/Daily.md']);
});

test('a Folder rename rewrites path Links to the Notes under it, and Notes inside it move with it', async () => {
  await notebookOf({
    'Work/Plan.md': 'Self: [[Work/Plan]].',
    'Inbox.md': '[[Work/Plan#Goals]] and [[Plan]]',
  });
  const done = await rename(notebook, 'Work', 'Jobs', index);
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
  const done = await rename(notebook, 'Plan.md', 'Roadmap', index);
  await writeFile(join(notebook, 'Inbox.md'), `Typed first. ${done.written['Inbox.md']}`);
  await done.undo();
  expect(await read('Inbox.md')).toBe(`Typed first. ${files['Inbox.md']}`);
});

test('when a linking Note cannot be read nothing changes, and the reason reads as locked', async () => {
  await notebookOf(files);
  await chmod(join(notebook, 'Inbox.md'), 0o000);
  const error = await rename(notebook, 'Plan.md', 'Roadmap', index).catch((e: unknown) => e);
  await chmod(join(notebook, 'Inbox.md'), 0o644);
  expect(why(error)).toBe('it is locked by another app');
  expect((await readdir(notebook)).sort()).toEqual(['Inbox.md', 'Plan.md', 'Work']);
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
});

test('when a rewrite cannot be written every file is put back and the rename undone', async () => {
  await notebookOf(files);
  await chmod(join(notebook, 'Work'), 0o555); // Work/Daily.md cannot be replaced
  const error = await rename(notebook, 'Plan.md', 'Roadmap', index).catch((e: unknown) => e);
  await chmod(join(notebook, 'Work'), 0o755);
  expect(why(error)).toBe('it is locked by another app');
  expect((await readdir(notebook)).sort()).toEqual(['Inbox.md', 'Plan.md', 'Work']);
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
});

/**
 * Links that lock the disk under a move as it writes (#180): the Folder of the second rewrite before
 * that rewrite, so it fails, then the Notebook's root before the first rewrite is put back, so that
 * fails too and the moved Note cannot move back into its locked Folder.
 */
function lockingAsItWrites(second: string) {
  let first = 0;
  const locked: string[] = [];
  const lock = (folder: string) => {
    chmodSync(folder, 0o555);
    locked.push(folder);
  };
  const own = (path: string) => {
    if (path === second) lock(join(notebook, second, '..'));
    else if (++first === 2) lock(notebook);
  };
  return {
    links: { ...index, own },
    unlock: () => {
      for (const folder of locked.splice(0)) chmodSync(folder, 0o755);
      first = 0;
    },
  };
}

const daily = {
  'Inbox.md': 'See [[Daily]].',
  'Work/Daily.md': 'Daily.',
  'Work/Other.md': 'And [[Daily]].',
};

test('a rename whose rollback cannot move the Note back reports what stayed moved and written (#180)', async () => {
  await notebookOf(daily);
  const { links, unlock } = lockingAsItWrites('Work/Other.md');
  const error = await rename(notebook, 'Work/Daily.md', 'Daily2', links)
    .catch((e: unknown) => e)
    .finally(unlock);
  expect(why(error)).toBe('it is locked by another app');
  expect(stillMoved(error)).toEqual([
    {
      from: 'Work/Daily.md',
      to: 'Work/Daily2.md',
      notes: ['Work/Daily.md'],
      written: { 'Inbox.md': 'See [[Daily2]].' },
    },
  ]);
  expect(await read('Work/Daily2.md')).toBe('Daily.');
  expect(await read('Inbox.md')).toBe('See [[Daily2]].');
  expect(await read('Work/Other.md')).toBe('And [[Daily]].');
  await index.moved(stillMoved(error));
  expect(linkables().sort()).toEqual(['Inbox.md', 'Work/Daily2.md', 'Work/Other.md']);
  expect(index.linksTo(['Work/Daily2.md'])).toEqual(['Inbox.md']);
});

test('an undo of a rename that cannot move the Note again reports what came back and was written (#180)', async () => {
  await notebookOf(daily);
  const { links, unlock } = lockingAsItWrites('Work/Other.md');
  let locking = false;
  const done = await rename(notebook, 'Work/Daily.md', 'Daily2', {
    ...links,
    own: (path: string) => (locking ? links.own(path) : undefined),
  });
  await index.moved([done]);
  locking = true;
  const error = await done
    .undo()
    .catch((e: unknown) => e)
    .finally(unlock);
  expect(why(error)).toBe('it is locked by another app');
  expect(stillMoved(error)).toEqual([
    {
      from: 'Work/Daily2.md',
      to: 'Work/Daily.md',
      notes: ['Work/Daily2.md'],
      written: { 'Inbox.md': 'See [[Daily]].' },
    },
  ]);
  expect(await read('Work/Daily.md')).toBe('Daily.');
  expect(await read('Inbox.md')).toBe('See [[Daily]].');
  expect(await read('Work/Other.md')).toBe('And [[Daily2]].');
  await index.moved(stillMoved(error));
  expect(linkables().sort()).toEqual(['Inbox.md', 'Work/Daily.md', 'Work/Other.md']);
  expect(index.linksTo(['Work/Daily.md'])).toEqual(['Inbox.md']);
});

test('a move puts a Note in another Folder and rewrites Links whose resolution would change', async () => {
  await notebookOf({
    'Work/Plan.md': 'See [[Daily]] and [Notes](Daily.md).',
    'Work/Daily.md': 'Back to [[Plan]].',
    'Home/Daily.md': 'Other daily.',
    'Inbox.md': '[[Work/Plan]] and [[Daily]]',
  });
  const done = await move(notebook, 'Work/Plan.md', 'Home', index);
  expect(done).toMatchObject({ from: 'Work/Plan.md', to: 'Home/Plan.md', notes: ['Work/Plan.md'] });
  expect(await read('Home/Plan.md')).toBe(
    'See [[Work/Daily|Daily]] and [Notes](../Work/Daily.md).',
  );
  expect(await read('Inbox.md')).toBe('[[Home/Plan]] and [[Daily]]');
  expect(await read('Work/Daily.md')).toBe('Back to [[Plan]].');

  await done.undo();
  expect(await read('Work/Plan.md')).toBe('See [[Daily]] and [Notes](Daily.md).');
  expect(await read('Inbox.md')).toBe('[[Work/Plan]] and [[Daily]]');
});

test('a move that brings a shared Title closer keeps other Links on the Note they opened', async () => {
  await notebookOf({
    'Deep/Down/Plan.md': 'Deep plan.',
    'Work/Plan.md': 'Work plan.',
    'Inbox.md': '[[Plan]]',
  });
  // Inbox's [[Plan]] opens Work/Plan (shorter path); a Plan at the root would take it over.
  await move(notebook, 'Deep/Down/Plan.md', '', index);
  expect(await read('Inbox.md')).toBe('[[Work/Plan|Plan]]');
});

test('a clash at the destination gets a number and a Folder cannot go into itself', async () => {
  await notebookOf({ 'Plan.md': 'Root.', 'Work/Plan.md': 'Work.', 'Inbox.md': '[[Work/Plan]]' });
  const done = await move(notebook, 'Work/Plan.md', '', index);
  expect(done.to).toBe('Plan 2.md');
  expect(await read('Plan.md')).toBe('Root.');
  expect(await read('Inbox.md')).toBe('[[Plan 2]]');
  await mkdir(join(notebook, 'Work/Sub'));
  await expect(move(notebook, 'Work', 'Work/Sub', index)).rejects.toThrow('into itself');
  await expect(move(notebook, 'Work', 'Work', index)).rejects.toThrow('into itself');
});

test('archiving is a straight mirror that leaves Links as written; unarchiving recreates the Folder', async () => {
  await notebookOf(files);
  const done = await mirror(notebook, 'Work/Daily.md', '', '.archive');
  await index.moved([done]);
  expect(done).toMatchObject({ from: 'Work/Daily.md', to: '.archive/Work/Daily.md', written: {} });
  expect(done.after).toEqual(['.archive/Work/Daily.md']);
  expect(await read('.archive/Work/Daily.md')).toBe(files['Work/Daily.md']);
  expect(await readdir(join(notebook, 'Work'))).toEqual(['Other.md']);
  expect(linkables()).not.toContain('Work/Daily.md');
  expect(linkables()).not.toContain('.archive/Work/Daily.md');

  await index.moved([await mirror(notebook, 'Work/Other.md', '', '.archive')]);
  expect(await readdir(join(notebook, 'Work'))).toEqual([]); // a Folder left empty stays in place
  await rm(join(notebook, 'Work'), { recursive: true });
  const back = await mirror(notebook, '.archive/Work/Daily.md', '.archive', '');
  await index.moved([back]);
  expect(back).toMatchObject({ to: 'Work/Daily.md', after: ['Work/Daily.md'] });
  expect(await read('Work/Daily.md')).toBe(files['Work/Daily.md']);
  expect(index.linksTo(['Plan.md'])).toContain('Work/Daily.md');
});

test('a Note already at the destination keeps its place: the incoming one gets a number', async () => {
  await notebookOf({ ...files, '.archive/Plan.md': 'Archived before.' });
  const done = await mirror(notebook, 'Plan.md', '', '.archive');
  expect(done.to).toBe('.archive/Plan 2.md');
  expect(await read('.archive/Plan.md')).toBe('Archived before.');
  expect(await read('Inbox.md')).toBe(files['Inbox.md']);

  const undone = await done.undo();
  expect(undone).toMatchObject({ from: '.archive/Plan 2.md', to: 'Plan.md' });
  expect(await read('Plan.md')).toBe('The plan.');
});

test('a Folder archives as one unit, other files included, and merges into its mirror; undo puts it back', async () => {
  await notebookOf({ ...files, '.archive/Work/Old.md': 'Old.' });
  await writeFile(join(notebook, 'Work/photo.png'), 'png');
  const done = await mirror(notebook, 'Work', '', '.archive');
  expect(done).toMatchObject({ from: 'Work', to: '.archive/Work' });
  expect(done.notes.sort()).toEqual(['Work/Daily.md', 'Work/Other.md']);
  expect(done.after?.sort()).toEqual(['.archive/Work/Daily.md', '.archive/Work/Other.md']);
  expect((await readdir(join(notebook, '.archive/Work'))).sort()).toEqual([
    'Daily.md',
    'Old.md',
    'Other.md',
    'photo.png',
  ]);
  expect(await readdir(notebook)).not.toContain('Work');

  expect(await done.undo()).toMatchObject({ from: '.archive/Work', to: 'Work' });
  expect((await readdir(join(notebook, 'Work'))).sort()).toEqual([
    'Daily.md',
    'Other.md',
    'photo.png',
  ]);
  expect(await readdir(join(notebook, '.archive/Work'))).toEqual(['Old.md']);
});

test('a Folder merging into its mirror tells each Drawing by its path before and now, a clash numbered', async () => {
  await notebookOf({ ...files, '.archive/Work/Board.excalidraw': '{}' });
  await writeFile(join(notebook, 'Work/Board.excalidraw'), '{"elements":[]}');
  const done = await mirror(notebook, 'Work', '', '.archive');
  expect(done.drawings).toEqual(['.archive/Work/Board 2.excalidraw']);
  expect(done.drawingsBefore).toEqual(['Work/Board.excalidraw']);
  const undone = await done.undo();
  expect(undone.drawings).toEqual(['Work/Board.excalidraw']);
  expect(undone.drawingsBefore).toEqual(['.archive/Work/Board 2.excalidraw']);
});

test('a Drawing rename rewrites every Link to it, keeping the extension, and undo puts it all back', async () => {
  const before = {
    'Sketch.excalidraw': '{}',
    'Sketch.md': 'A Note with the same Title.',
    'Inbox.md': 'See [[Sketch.excalidraw]], [[sketch.excalidraw|the board]] and [[Sketch]].',
  };
  await notebookOf(before);
  const done = await rename(notebook, 'Sketch.excalidraw', 'Board.excalidraw', index);
  expect(done.to).toBe('Board.excalidraw');
  expect(done.written).toEqual({
    'Inbox.md': 'See [[Board.excalidraw]], [[Board.excalidraw|the board]] and [[Sketch]].',
  });
  expect(await read('Board.excalidraw')).toBe('{}');
  await done.undo();
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
});

test('a Drawing moved beside a same-Title Drawing gets path Links, so they keep opening it', async () => {
  await notebookOf({
    'Sketch.excalidraw': '{}',
    'Work/Sketch.excalidraw': '{}',
    'Zzzz/Other.md': '',
    'Inbox.md': '[[Sketch.excalidraw]]',
  });
  const done = await move(notebook, 'Sketch.excalidraw', 'Zzzz', index);
  expect(done.to).toBe('Zzzz/Sketch.excalidraw');
  expect(done.written).toEqual({ 'Inbox.md': '[[Zzzz/Sketch.excalidraw|Sketch]]' });
});

test('a Drawing archives unchanged; a clash numbers it before the extension', async () => {
  const json = '{"type":"excalidraw","elements":[]}';
  await notebookOf({ ...files, 'Plan.excalidraw': json, '.archive/Plan.excalidraw': '{}' });
  const done = await mirror(notebook, 'Plan.excalidraw', '', '.archive');
  await index.moved([done]);
  expect(done.to).toBe('.archive/Plan 2.excalidraw');
  expect(await read('.archive/Plan 2.excalidraw')).toBe(json);
  expect(linkables()).not.toContain('Plan.excalidraw');
  expect(linkables()).not.toContain('.archive/Plan 2.excalidraw');

  await index.moved([await done.undo()]);
  expect(await read('Plan.excalidraw')).toBe(json);
  expect(linkables()).toContain('Plan.excalidraw');
});

test('a batch Move moves every item, rewrites Links to and from each, and one undo puts it all back', async () => {
  const before = {
    'Plan.md': 'Plan links [[Daily]].',
    'Work/Daily.md': 'Daily links [[Plan]] and [[Sketch.excalidraw]].',
    'Sketch.excalidraw': '{}',
    'Inbox.md': '[[Work/Daily]], [[Plan]] and [[Sketch.excalidraw]]',
    'Home/Sketch.excalidraw': '{}',
    'Home/Plan.md': 'Another plan.',
    'Home/Daily.md': 'Another daily.',
    'Archive/Old.md': 'Old.',
  };
  await notebookOf(before);
  const done = await moveAll(
    notebook,
    ['Plan.md', 'Work/Daily.md', 'Sketch.excalidraw'],
    'Archive',
    index,
  );
  await index.moved(done.moved);
  expect(done.moved.map((m) => m.to)).toEqual([
    'Archive/Plan.md',
    'Archive/Daily.md',
    'Archive/Sketch.excalidraw',
  ]);
  expect(await read('Inbox.md')).toBe(
    '[[Archive/Daily]], [[Archive/Plan|Plan]] and [[Archive/Sketch.excalidraw|Sketch]]',
  );
  // Plan moved beside it, so [[Plan]] still opens it.
  expect(await read('Archive/Daily.md')).toBe('Daily links [[Plan]] and [[Sketch.excalidraw]].');
  // From the root [[Daily]] opened Home/Daily; beside Archive/Daily it would not, so it gets the path.
  expect(await read('Archive/Plan.md')).toBe('Plan links [[Home/Daily|Daily]].');
  expect(done.moved.flatMap((m) => Object.keys(m.written))).toContain('Inbox.md');

  const undone = await done.undo();
  await index.moved(undone);
  expect(undone.map((m) => m.to).sort()).toEqual(['Plan.md', 'Sketch.excalidraw', 'Work/Daily.md']);
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
});

test('a batch Move that fails part-way leaves every file and every Link as it was', async () => {
  const before = {
    'Plan.md': 'The plan.',
    'Work/Daily.md': 'Daily.',
    'Inbox.md': '[[Plan]] and [[Work/Daily]] and [[Locked/Notes]]',
    'Locked/Notes.md': 'Cannot leave.',
    'Archive/Old.md': 'Old.',
  };
  await notebookOf(before);
  await chmod(join(notebook, 'Locked'), 0o555); // Locked/Notes.md cannot be taken out
  const error = await moveAll(
    notebook,
    ['Plan.md', 'Work/Daily.md', 'Locked/Notes.md'],
    'Archive',
    index,
  ).catch((e: unknown) => e);
  await chmod(join(notebook, 'Locked'), 0o755);
  expect(why(error)).toBe('it is locked by another app');
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
  expect(await readdir(join(notebook, 'Archive'))).toEqual(['Old.md']);
  expect(index.linksTo(['Plan.md', 'Work/Daily.md']).sort()).toEqual(['Inbox.md']);
});

test('a name clash in a batch gives the incoming item " 2", and a Folder covers what is selected inside it', async () => {
  await notebookOf({
    'Plan.md': 'Root plan.',
    'Home/Plan.md': 'Home plan.',
    'Work/Plan.md': 'Work plan.',
    'Work/Sub/Deep.md': 'Deep.',
    'Dest/Plan.md': 'Already there.',
    'Inbox.md': '[[Home/Plan]] and [[Work/Sub/Deep]]',
  });
  const done = await moveAll(
    notebook,
    ['Plan.md', 'Work/Plan.md', 'Home/Plan.md', 'Work', 'Work/Sub/Deep.md'],
    'Dest',
    index,
  );
  expect(done.moved.map((m) => [m.from, m.to])).toEqual([
    ['Plan.md', 'Dest/Plan 2.md'],
    ['Home/Plan.md', 'Dest/Plan 3.md'],
    ['Work', 'Dest/Work'],
  ]);
  expect(await read('Dest/Plan.md')).toBe('Already there.');
  expect(await read('Dest/Plan 3.md')).toBe('Home plan.');
  expect(await read('Dest/Work/Plan.md')).toBe('Work plan.');
  expect(await read('Dest/Work/Sub/Deep.md')).toBe('Deep.');
  // [[Work/Sub/Deep]] still names its last parts, so it is left as written.
  expect(await read('Inbox.md')).toBe('[[Dest/Plan 3]] and [[Work/Sub/Deep]]');

  await done.undo();
  expect(await read('Plan.md')).toBe('Root plan.');
  expect(await read('Home/Plan.md')).toBe('Home plan.');
  expect(await read('Work/Sub/Deep.md')).toBe('Deep.');
  expect(await read('Inbox.md')).toBe('[[Home/Plan]] and [[Work/Sub/Deep]]');
});

test('a batch Archive mirrors every item, a Folder covering what is selected inside it, and one undo puts it all back', async () => {
  const before = { 'Plan.md': 'Plan.', 'Work/Daily.md': 'Daily.', 'Work/Sub/Deep.md': 'Deep.' };
  await notebookOf(before);
  const paths = ['Plan.md', 'Work', 'Work/Sub/Deep.md'];
  const done = await batch(paths, (p) => mirror(notebook, p, '', '.archive'));
  await index.moved(done.moved);
  expect(done.moved.map((m) => [m.from, m.to])).toEqual([
    ['Plan.md', '.archive/Plan.md'],
    ['Work', '.archive/Work'],
  ]);
  expect(await read('.archive/Work/Sub/Deep.md')).toBe('Deep.');
  expect(linkables()).toEqual([]);

  const back = await batch(['.archive/Plan.md', '.archive/Work'], (p) =>
    mirror(notebook, p, '.archive', ''),
  );
  await index.moved(back.moved);
  expect(back.moved.map((m) => m.to)).toEqual(['Plan.md', 'Work']);
  expect(linkables().sort()).toEqual(['Plan.md', 'Work/Daily.md', 'Work/Sub/Deep.md']);
  await index.moved(await back.undo());
  await index.moved(await done.undo());
  expect(linkables().sort()).toEqual(['Plan.md', 'Work/Daily.md', 'Work/Sub/Deep.md']);
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
});

test('a batch Unarchive puts every item back in its place, making its Folders again, and one undo archives them again', async () => {
  const before = {
    'Plan.md': 'See [[Daily]].',
    'Work/Sub/Daily.md': 'Daily.',
    'Work/Other.md': 'Other.',
  };
  await notebookOf(before);
  const archived = await batch(['Plan.md', 'Work/Sub/Daily.md', 'Work/Other.md'], (p) =>
    mirror(notebook, p, '', '.archive'),
  );
  await index.moved(archived.moved);
  await rm(join(notebook, 'Work'), { recursive: true });

  const back = await batch(
    ['.archive/Plan.md', '.archive/Work/Sub/Daily.md', '.archive/Work/Other.md'],
    (p) => mirror(notebook, p, '.archive', ''),
  );
  await index.moved(back.moved);
  expect(back.moved.map((m) => m.to)).toEqual(['Plan.md', 'Work/Sub/Daily.md', 'Work/Other.md']);
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
  expect(index.linksTo(['Work/Sub/Daily.md'])).toEqual(['Plan.md']);

  await index.moved(await back.undo());
  expect(await readdir(join(notebook, '.archive/Work/Sub'))).toEqual(['Daily.md']);
  expect(await read('.archive/Plan.md')).toBe(before['Plan.md']);
  expect(linkables()).toEqual([]);
});

test('a batch Archive that fails part-way puts back every item it had archived', async () => {
  const before = { 'Plan.md': 'Plan.', 'Work/Daily.md': 'Daily.', 'Locked/Notes.md': 'Stuck.' };
  await notebookOf(before);
  await chmod(join(notebook, 'Locked'), 0o555);
  const error = await batch(['Plan.md', 'Work', 'Locked/Notes.md'], (p) =>
    mirror(notebook, p, '', '.archive'),
  ).catch((e: unknown) => e);
  await chmod(join(notebook, 'Locked'), 0o755);
  expect(why(error)).toBe('it is locked by another app');
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
  expect(linkables().sort()).toEqual(['Locked/Notes.md', 'Plan.md', 'Work/Daily.md']);
});

test('a batch rollback tries every undo, last first, even past one that fails, then reports the failure', async () => {
  const undone: string[] = [];
  const step = (fail: 'step' | 'undo' | null) => async (path: string) => {
    if (fail === 'step') throw new Error(`cannot move ${path}`);
    return {
      from: path,
      to: `.archive/${path}`,
      notes: [],
      written: {},
      undo: async () => {
        if (fail === 'undo') throw new Error(`cannot put back ${path}`);
        undone.push(path);
        return { from: `.archive/${path}`, to: path, notes: [], written: {} };
      },
    };
  };
  const fails = ['A.md', 'B.md', 'C.md', 'D.md'];
  const steps: Record<string, Parameters<typeof step>[0]> = { 'B.md': 'undo', 'D.md': 'step' };
  const error = await batch(fails, (p) => step(steps[p] ?? null)(p)).catch((e: unknown) => e);
  expect((error as Error).message).toBe('cannot move D.md');
  expect(undone).toEqual(['C.md', 'A.md']);
  expect(stillMoved(error).map((m) => m.from)).toEqual(['B.md']); // B could not be put back

  undone.length = 0;
  const done = await batch(['A.md', 'B.md', 'C.md'], (p) => step(p === 'B.md' ? 'undo' : null)(p));
  const failed = await done.undo().catch((e: unknown) => e);
  expect((failed as Error).message).toBe('cannot put back B.md');
  expect(undone).toEqual(['C.md', 'A.md']);
  expect(stillMoved(failed).map((m) => m.to)).toEqual(['C.md', 'A.md']); // these came back
});

test('a batch Bookmark bookmarks every Note if any is not one, else removes every Bookmark; Drawings are skipped, Folders cover their Notes', async () => {
  await notebookOf({
    'A.md': '---\nbookmark: true\n---\nA.',
    'B.md': 'B.',
    'Work/C.md': 'C.',
    'Plan.excalidraw': '{}',
  });
  const on = await bookmarkAll(notebook, ['A.md', 'B.md', 'Work', 'Plan.excalidraw']);
  expect(on.moved.flatMap((m) => Object.keys(m.written)).sort()).toEqual(['B.md', 'Work/C.md']);
  expect(await read('A.md')).toBe('---\nbookmark: true\n---\nA.');
  expect(await read('B.md')).toBe('---\nbookmark: true\n---\nB.');
  expect(await read('Work/C.md')).toBe('---\nbookmark: true\n---\nC.');
  expect(await read('Plan.excalidraw')).toBe('{}');

  const off = await bookmarkAll(notebook, ['A.md', 'B.md', 'Work']);
  for (const p of ['A.md', 'B.md', 'Work/C.md']) expect(await read(p)).not.toContain('bookmark');
  // Undo puts back only the Bookmark line, keeping what was typed since.
  await writeFile(join(notebook, 'B.md'), 'B, typed since.');
  await off.undo();
  expect(await read('B.md')).toBe('---\nbookmark: true\n---\nB, typed since.');
  await on.undo();
  expect(await read('A.md')).toBe('---\nbookmark: true\n---\nA.');
  expect(await read('B.md')).toBe('B, typed since.');
});

test('a batch Bookmark names the Todos it cannot change, and with nothing else to change it fails', async () => {
  const good = JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [] });
  const later = JSON.stringify({ type: 'neuron-todo', version: 2, tasks: [] });
  await notebookOf({
    'A.md': 'A.',
    'Good.todo': good,
    'Work/Later.todo': later,
    'Scrap.todo': 'not json',
  });
  const some = await bookmarkAll(notebook, ['A.md', 'Good.todo', 'Work', 'Scrap.todo']);
  expect(some.moved.map((m) => m.from)).toEqual(['A.md', 'Good.todo']);
  expect(some.skipped).toEqual(['Work/Later.todo', 'Scrap.todo']);
  const error = await bookmarkAll(notebook, ['Work', 'Scrap.todo']).catch((e: unknown) => e);
  expect(why(error)).toBe('these Todos can’t be changed here');
  expect(await read('Work/Later.todo')).toBe(later);
  expect(await read('Scrap.todo')).toBe('not json');
});

test('a batch Bookmark that fails part-way leaves every Note as it was', async () => {
  const before = { 'A.md': 'A.', 'B.md': 'B.', 'Locked/C.md': 'C.' };
  await notebookOf(before);
  await chmod(join(notebook, 'Locked'), 0o555); // C reads, but its atomic save cannot write
  const error = await bookmarkAll(notebook, ['A.md', 'B.md', 'Locked/C.md']).catch(
    (e: unknown) => e,
  );
  await chmod(join(notebook, 'Locked'), 0o755);
  expect(why(error)).toBe('it is locked by another app');
  for (const [path, text] of Object.entries(before)) expect(await read(path)).toBe(text);
});
