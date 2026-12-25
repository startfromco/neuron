import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULTS } from '../shared/settings';
import { dataless } from './notebook';
import { notebookIndex, type NotebookIndex } from './notebook-index';

// A test cannot make an online-only file, so `dataless` is a fake that answers like the real one.
vi.mock('./notebook', async (actual) => ({
  ...(await actual<typeof import('./notebook')>()),
  dataless: vi.fn<typeof import('./notebook').dataless>(async () => new Set()),
}));
import { batch } from './rename';
import { restoreAll, review, trashAll } from './trash';

/** One item trashed on its own, as the batch does it for one path. */
async function trash(notebook: string, path: string, folder: string, now: Date) {
  const { moved, undo } = await trashAll(notebook, [path], folder, now);
  return { ...moved[0]!, undo: async () => (await undo())[0]! };
}

/** One item restored on its own, as the batch does it for one path. */
async function restore(notebook: string, path: string, folder: string) {
  const { moved, undo } = await restoreAll(notebook, [path], folder);
  return { ...moved[0]!, undo: async () => (await undo())[0]! };
}

let notebook: string;
let support: string;
/** Told what each Trash and Restore moved, as in main. */
let index: NotebookIndex;
/** What went to the macOS Trash, by path inside the Notebook. */
let removed: string[];
const remove = async (path: string) => {
  removed.push(relative(notebook, path));
  await rm(path, { recursive: true });
};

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
  notebook = await mkdtemp(join(tmpdir(), 'neuron-trash-'));
  support = await mkdtemp(join(tmpdir(), 'neuron-trash-support-'));
  removed = [];
});
afterEach(async () => {
  index?.close();
  await rm(notebook, { recursive: true, force: true });
  await rm(support, { recursive: true, force: true });
});

// A fake clock: local time, so the stamp reads the same in any time zone's offset form.
const day = (n: number) => new Date(2026, 11, n, 9, 30);
const stamp = (n: number) => {
  const offset = -day(n).getTimezoneOffset();
  const pad = (x: number) => String(x).padStart(2, '0');
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `2026-12-${pad(n)}T09:30:00${zone}`;
};

test('trashing mirrors into the trash folder and writes `trashed`; undo moves it back without it', async () => {
  await notebookOf({
    'Projects/Plan.md': '---\ncreated: x\n---\nThe plan.',
    'Inbox.md': '[[Plan]]',
  });
  const done = await trash(notebook, 'Projects/Plan.md', '.trash', day(6));
  await index.moved([done]);
  expect(done).toMatchObject({ from: 'Projects/Plan.md', to: '.trash/Projects/Plan.md' });
  expect(await read('.trash/Projects/Plan.md')).toBe(
    `---\ncreated: x\ntrashed: ${stamp(6)}\n---\nThe plan.`,
  );
  expect(linkables()).toEqual(['Inbox.md']);
  expect(index.linksTo(['.trash/Projects/Plan.md'])).toEqual([]);

  await index.moved([await done.undo()]);
  expect(await read('Projects/Plan.md')).toBe('---\ncreated: x\n---\nThe plan.');
  expect(index.linksTo(['Projects/Plan.md'])).toEqual(['Inbox.md']);
  expect(await readdir(join(notebook, '.trash'))).toEqual([]); // no empty mirror Folder left
});

test('a batch Trash dates every Note, a batch Restore takes the dates off, and one undo each puts it all back', async () => {
  await notebookOf({ 'Plan.md': 'Plan.', 'Work/Daily.md': 'Daily.', 'Sketch.excalidraw': '{}' });
  const trashed = await batch(['Plan.md', 'Work', 'Work/Daily.md', 'Sketch.excalidraw'], (p) =>
    trash(notebook, p, '.trash', day(6)),
  );
  expect(trashed.moved.map((m) => m.to)).toEqual([
    '.trash/Plan.md',
    '.trash/Work',
    '.trash/Sketch.excalidraw',
  ]);
  expect(await read('.trash/Work/Daily.md')).toBe(`---\ntrashed: ${stamp(6)}\n---\nDaily.`);

  const restored = await batch(['.trash/Plan.md', '.trash/Work'], (p) =>
    restore(notebook, p, '.trash'),
  );
  expect(await read('Work/Daily.md')).toBe('Daily.');
  expect(await read('Plan.md')).toBe('Plan.');
  await restored.undo();
  expect(await read('.trash/Plan.md')).toBe(`---\ntrashed: ${stamp(6)}\n---\nPlan.`);
  await trashed.undo();
  expect(await read('Plan.md')).toBe('Plan.');
  expect(await read('Work/Daily.md')).toBe('Daily.');
  expect(await read('Sketch.excalidraw')).toBe('{}');
});

test('a batch Trash keeps each Note’s and Drawing’s Folder path, and a batch Restore puts them back there, undated', async () => {
  await notebookOf({
    'Work/Sub/Deep.md': 'Deep.',
    'Work/Sub/Board.excalidraw': '{"elements":[]}',
    'Home/Plan.md': 'Plan.',
    'Home/Pic.excalidraw': '{}',
  });
  const trashed = await trashAll(
    notebook,
    ['Work/Sub/Deep.md', 'Work/Sub/Board.excalidraw', 'Home'],
    '.trash',
    day(6),
  );
  expect(trashed.moved.map((m) => m.to)).toEqual([
    '.trash/Work/Sub/Deep.md',
    '.trash/Work/Sub/Board.excalidraw',
    '.trash/Home',
  ]);
  expect(await read('.trash/Work/Sub/Deep.md')).toBe(`---\ntrashed: ${stamp(6)}\n---\nDeep.`);
  expect(await read('.trash/Home/Plan.md')).toBe(`---\ntrashed: ${stamp(6)}\n---\nPlan.`);
  expect(await read('.trash/Work/Sub/Board.excalidraw')).toBe(
    `{"elements":[],"trashed":"${stamp(6)}"}`,
  );
  expect(await read('.trash/Home/Pic.excalidraw')).toBe(`{"trashed":"${stamp(6)}"}`);

  await rm(join(notebook, 'Work'), { recursive: true }); // its Folders went meanwhile
  const restored = await restoreAll(
    notebook,
    ['.trash/Work/Sub/Deep.md', '.trash/Work/Sub/Board.excalidraw', '.trash/Home'],
    '.trash',
  );
  expect(restored.moved.map((m) => m.to)).toEqual([
    'Work/Sub/Deep.md',
    'Work/Sub/Board.excalidraw',
    'Home',
  ]);
  expect(await read('Work/Sub/Deep.md')).toBe('Deep.');
  expect(await read('Work/Sub/Board.excalidraw')).toBe('{"elements":[]}');
  expect(await read('Home/Plan.md')).toBe('Plan.');
  expect(await read('Home/Pic.excalidraw')).toBe('{}');
  expect(restored.moved[0]!.written).toEqual({ 'Work/Sub/Deep.md': 'Deep.' }); // the index need not read it

  await restored.undo();
  expect(await read('.trash/Home/Plan.md')).toBe(`---\ntrashed: ${stamp(6)}\n---\nPlan.`);
  expect(await read('.trash/Work/Sub/Board.excalidraw')).toBe(
    `{"elements":[],"trashed":"${stamp(6)}"}`,
  );
});

test('undo leaves a mirror Folder that still holds another trashed Note', async () => {
  await notebookOf({ 'Projects/A/Plan.md': 'The plan.', 'Projects/Spec.md': 'The spec.' });
  await trash(notebook, 'Projects/Spec.md', '.trash', day(6));
  const done = await trash(notebook, 'Projects/A/Plan.md', '.trash', day(6));
  await done.undo();
  expect(await readdir(join(notebook, '.trash/Projects'))).toEqual(['Spec.md']);
});

test('restoring recreates the Folder and removes `trashed`; a Note with no Frontmatter gets none back', async () => {
  await notebookOf({ 'Projects/Plan.md': 'The plan.\r\nSecond line.' });
  await trash(notebook, 'Projects/Plan.md', '.trash', day(6));
  expect(await read('.trash/Projects/Plan.md')).toBe(
    `---\r\ntrashed: ${stamp(6)}\r\n---\r\nThe plan.\r\nSecond line.`,
  );
  await rm(join(notebook, 'Projects'), { recursive: true });
  const back = await restore(notebook, '.trash/Projects/Plan.md', '.trash');
  expect(back).toMatchObject({ to: 'Projects/Plan.md', after: ['Projects/Plan.md'] });
  expect(await read('Projects/Plan.md')).toBe('The plan.\r\nSecond line.');

  await back.undo(); // back into the Trash, with its date as it was
  expect(await read('.trash/Projects/Plan.md')).toContain(`trashed: ${stamp(6)}`);
});

test('a whole Folder trashes as one unit and each of its Notes is dated', async () => {
  await notebookOf({ 'Work/A.md': 'A', 'Work/Sub/B.md': 'B' });
  await writeFile(join(notebook, 'Work/photo.png'), 'png');
  await trash(notebook, 'Work', '.trash', day(6));
  expect((await readdir(join(notebook, '.trash/Work'))).sort()).toEqual([
    'A.md',
    'Sub',
    'photo.png',
  ]);
  expect(await read('.trash/Work/Sub/B.md')).toContain(`trashed: ${stamp(6)}`);
});

test('the retention review deletes only Notes trashed longer ago than the retention period', async () => {
  await notebookOf({
    '.trash/Old.md': `---\ntrashed: ${stamp(1)}\n---\nOld.`,
    '.trash/Old (Mac conflicted copy 2026-12-02).md': 'Its copy.',
    '.trash/Plan.excalidraw': drawing({ trashed: stamp(1) }),
    '.trash/Plan (conflicted copy 2026-12-11).excalidraw': drawing({ trashed: stamp(5) }),
    '.trash/Recent.md': `---\ntrashed: ${stamp(5)}\n---\nRecent.`,
  });
  await review(notebook, '.trash', 3, day(5), remove);
  expect(removed.sort()).toEqual([
    '.trash/Old (Mac conflicted copy 2026-12-02).md',
    '.trash/Old.md',
    '.trash/Plan (conflicted copy 2026-12-11).excalidraw',
    '.trash/Plan.excalidraw',
  ]);
  expect(await readdir(join(notebook, '.trash'))).toEqual(['Recent.md']);

  removed = [];
  await review(notebook, '.trash', 3, day(9), remove);
  expect(removed).toEqual(['.trash/Recent.md']);
});

test('the retention review keeps a Conflicted copy it cannot read, though its original goes', async () => {
  const todo = (more: object) =>
    JSON.stringify({ type: 'neuron-todo', version: 1, ...more, tasks: [] });
  await notebookOf({
    '.trash/Old.todo': todo({ trashed: stamp(1) }),
    '.trash/Old (conflicted copy 2026-12-11).todo': todo({ trashed: stamp(1) }),
    '.trash/Old (conflicted copy 2026-12-12).todo': todo({ trashed: stamp(1), version: 2 }),
    '.trash/Plan.excalidraw': drawing({ trashed: stamp(1) }),
    '.trash/Plan (conflicted copy 2026-12-11).excalidraw': 'not JSON',
  });
  await review(notebook, '.trash', 3, day(5), remove);
  expect(removed.sort()).toEqual([
    '.trash/Old (conflicted copy 2026-12-11).todo',
    '.trash/Old.todo',
    '.trash/Plan.excalidraw',
  ]);
});

test('the retention review never reads an online-only Note', async () => {
  await notebookOf({ '.trash/Online.md': 'Bare.' });
  vi.mocked(dataless).mockResolvedValueOnce(new Set(['.trash/Online.md']));
  await review(notebook, '.trash', 1, day(5), remove);
  expect(dataless).toHaveBeenLastCalledWith(notebook, ['.trash/Online.md']);
  expect(await read('.trash/Online.md')).toBe('Bare.');
});

test('0 days keeps the Trash forever', async () => {
  await notebookOf({ '.trash/Old.md': `---\ntrashed: 2020-01-01T00:00:00+00:00\n---\nOld.` });
  await review(notebook, '.trash', 0, day(5), remove);
  expect(removed).toEqual([]);
});

test('a Note with no readable date is given today’s date and is not deleted on the spot', async () => {
  await notebookOf({ '.trash/Bare.md': 'Bare.', '.trash/Bad.md': '---\ntrashed: soon\n---\nBad.' });
  await review(notebook, '.trash', 1, day(5), remove);
  expect(removed).toEqual([]);
  expect(await read('.trash/Bare.md')).toBe(`---\ntrashed: ${stamp(5)}\n---\nBare.`);
  expect(await read('.trash/Bad.md')).toBe(`---\ntrashed: ${stamp(5)}\n---\nBad.`);

  await review(notebook, '.trash', 1, day(7), remove);
  expect(removed.sort()).toEqual(['.trash/Bad.md', '.trash/Bare.md']);
});

test('a trashed Folder goes whole, other files included, once its last Note is deleted', async () => {
  await notebookOf({
    '.trash/Work/A.md': `---\ntrashed: ${stamp(1)}\n---\nA`,
    '.trash/Work/Sub/B.md': `---\ntrashed: ${stamp(1)}\n---\nB`,
    '.trash/Keep/C.md': `---\ntrashed: ${stamp(1)}\n---\nC`,
    '.trash/Keep/D.md': `---\ntrashed: ${stamp(5)}\n---\nD`,
  });
  await writeFile(join(notebook, '.trash/Work/photo.png'), 'png');
  await writeFile(join(notebook, '.trash/Keep/photo.png'), 'png');
  await review(notebook, '.trash', 3, day(5), remove);
  expect(removed.sort()).toEqual(['.trash/Keep/C.md', '.trash/Work']);
  expect((await readdir(join(notebook, '.trash/Keep'))).sort()).toEqual(['D.md', 'photo.png']);
});

test('the review leaves a Notebook with no trash folder alone', async () => {
  await notebookOf({ 'Plan.md': 'The plan.' });
  await review(notebook, '.trash', 30, day(5), remove);
  expect(removed).toEqual([]);
});

const drawing = (extra: object = {}) =>
  JSON.stringify({ type: 'excalidraw', version: 2, elements: [], ...extra }, null, 2);
const json = async (path: string) => JSON.parse(await read(path)) as Record<string, unknown>;

test('trashing a Drawing writes `trashed` into its JSON; restore removes it; undo puts either back', async () => {
  await notebookOf({ 'Projects/Plan.excalidraw': drawing() });
  const done = await trash(notebook, 'Projects/Plan.excalidraw', '.trash', day(6));
  await index.moved([done]);
  expect(done.to).toBe('.trash/Projects/Plan.excalidraw');
  expect(await json('.trash/Projects/Plan.excalidraw')).toEqual({
    type: 'excalidraw',
    version: 2,
    elements: [],
    trashed: stamp(6),
  });
  expect(linkables()).toEqual([]);

  await index.moved([await done.undo()]);
  expect(await json('Projects/Plan.excalidraw')).not.toHaveProperty('trashed');
  expect(linkables()).toEqual(['Projects/Plan.excalidraw']);

  await index.moved([await trash(notebook, 'Projects/Plan.excalidraw', '.trash', day(6))]);
  expect(linkables()).toEqual([]);
  const back = await restore(notebook, '.trash/Projects/Plan.excalidraw', '.trash');
  await index.moved([back]);
  expect(await json('Projects/Plan.excalidraw')).not.toHaveProperty('trashed');
  expect(linkables()).toEqual(['Projects/Plan.excalidraw']);
  await back.undo();
  expect(await json('.trash/Projects/Plan.excalidraw')).toHaveProperty('trashed', stamp(6));
});

test('undo of a trash and a restore give a Drawing back byte for byte, however its JSON is laid out', async () => {
  const compact =
    '{"type":"excalidraw","version":2,"elements":[{"id":"a","text":"}\\"trashed\\""}]}';
  const pretty = drawing({ appState: { trashed: 'not the top level' } });
  const crlf = `${pretty.replace(/\n/g, '\r\n')}\r\n`;
  const empty = '{ }';
  const files = {
    'Compact.excalidraw': compact,
    'Pretty.excalidraw': pretty,
    'Crlf.excalidraw': crlf,
    'Empty.excalidraw': empty,
  };
  await notebookOf(files);
  const paths = Object.keys(files);
  const trashed = await batch(paths, (p) => trash(notebook, p, '.trash', day(6)));
  for (const path of paths)
    expect(await json(`.trash/${path}`)).toEqual({
      ...(JSON.parse(files[path as keyof typeof files]) as object),
      trashed: stamp(6),
    });
  const inTrash = Object.fromEntries(
    await Promise.all(paths.map(async (p) => [p, await read(`.trash/${p}`)] as const)),
  );
  await trashed.undo();
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);

  await batch(paths, (p) => trash(notebook, p, '.trash', day(6)));
  const restored = await batch(
    paths.map((p) => `.trash/${p}`),
    (p) => restore(notebook, p, '.trash'),
  );
  for (const [path, text] of Object.entries(files)) expect(await read(path)).toBe(text);
  await restored.undo();
  for (const path of paths) expect(await read(`.trash/${path}`)).toBe(inTrash[path]);
});

test('restore takes out a `trashed` entry another app moved, leaving the rest of the JSON as it was', async () => {
  await notebookOf({
    '.trash/First.excalidraw': `{"trashed":"${stamp(1)}", "type":"excalidraw","elements":[]}`,
    '.trash/Middle.excalidraw': `{\n  "type": "excalidraw",\n  "trashed": "${stamp(1)}",\n  "elements": []\n}`,
  });
  await batch(['.trash/First.excalidraw', '.trash/Middle.excalidraw'], (p) =>
    restore(notebook, p, '.trash'),
  );
  expect(await read('First.excalidraw')).toBe('{"type":"excalidraw","elements":[]}');
  expect(await read('Middle.excalidraw')).toBe('{\n  "type": "excalidraw",\n  "elements": []\n}');
});

test('a trashed Folder dates its Drawings too', async () => {
  await notebookOf({ 'Work/A.md': 'A', 'Work/Sub/B.excalidraw': drawing() });
  await trash(notebook, 'Work', '.trash', day(6));
  expect(await json('.trash/Work/Sub/B.excalidraw')).toHaveProperty('trashed', stamp(6));
});

test('the retention review deletes expired Drawings, dates undated ones and never deletes unreadable ones', async () => {
  await notebookOf({
    '.trash/Old.excalidraw': drawing({ trashed: stamp(1) }),
    '.trash/Recent.excalidraw': drawing({ trashed: stamp(5) }),
    '.trash/Bare.excalidraw': drawing(),
    '.trash/Broken.excalidraw': '{ not json',
  });
  await review(notebook, '.trash', 3, day(5), remove);
  expect(removed).toEqual(['.trash/Old.excalidraw']);
  expect(await json('.trash/Bare.excalidraw')).toHaveProperty('trashed', stamp(5));
  expect(await read('.trash/Broken.excalidraw')).toBe('{ not json');

  removed = [];
  await review(notebook, '.trash', 3, day(30), remove);
  expect(removed.sort()).toEqual(['.trash/Bare.excalidraw', '.trash/Recent.excalidraw']);
});

test('a trashed Folder goes only once its Notes and Drawings have all expired', async () => {
  await notebookOf({
    '.trash/Work/A.md': `---\ntrashed: ${stamp(1)}\n---\nA`,
    '.trash/Work/B.excalidraw': drawing({ trashed: stamp(5) }),
    '.trash/Sketches/C.excalidraw': drawing({ trashed: stamp(1) }),
    '.trash/Bad/D.excalidraw': '{ not json',
  });
  await review(notebook, '.trash', 3, day(5), remove);
  expect(removed.sort()).toEqual(['.trash/Sketches', '.trash/Work/A.md']);
});

test('a Todo another app saved with a byte order mark is dated, restored and expires as any other', async () => {
  const text = `\uFEFF${JSON.stringify({ type: 'neuron-todo', version: 1, tasks: [] })}`;
  await notebookOf({ 'Plan.todo': text });
  await trashAll(notebook, ['Plan.todo'], '.trash', day(1));
  expect(await read('.trash/Plan.todo')).toContain(`"trashed":`);
  await restoreAll(notebook, ['.trash/Plan.todo'], '.trash');
  expect(JSON.parse((await read('Plan.todo')).slice(1))).toEqual(JSON.parse(text.slice(1)));
  await trashAll(notebook, ['Plan.todo'], '.trash', day(1));
  await review(notebook, '.trash', 3, day(5), remove);
  expect(removed).toEqual(['.trash/Plan.todo']);
});
