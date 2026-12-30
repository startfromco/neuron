import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename as move,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { applyChanges, applySpecial, type Listings } from '../shared/changes';
import { linkablesIn } from '../shared/links';
import type { Folder, Moved } from '../shared/notebook';
import { textHash } from '../shared/hash';
import { stamp } from '../shared/frontmatter';
import { DEFAULTS, type Settings } from '../shared/settings';
import { otherCaseOf, readTree, writeConflictedCopy, writeJson, writeNote } from './notebook';
import {
  notebookIndex,
  type NotebookIndex,
  type NotebookIndexOptions,
  type Outside,
} from './notebook-index';
import { batch, bookmarkAll, mirror, moveAll, rename, stillMoved, why } from './rename';
import { restoreAll, trashAll } from './trash';
import { changeDetector, contentHash, ONLINE_ONLY, type Changes } from './watch';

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
let index: NotebookIndex;
/** Every path the index read through its reader, in order. */
let reads: string[];

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-index-'));
  support = await mkdtemp(join(tmpdir(), 'neuron-index-support-'));
  reads = [];
});
afterEach(async () => {
  index?.close();
  await rm(notebook, { recursive: true, force: true });
  await rm(support, { recursive: true, force: true });
});

async function put(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(notebook, path, '..'), { recursive: true });
    await writeFile(join(notebook, path), text);
  }
}

/** A Notebook index over the temp Notebook, its reader counting reads. */
function open(options: Partial<NotebookIndexOptions> = {}) {
  index = notebookIndex({
    notebook,
    database: join(support, 'search.db'),
    settings: async () => DEFAULTS,
    read: (path) => {
      reads.push(path);
      return readFile(join(notebook, path), 'utf8');
    },
    ...options,
  });
  return index;
}

/** What the index answers: the listing, where Links resolve and from where, Search with and without the Archive, Bookmarks and Tags. */
async function answers(of: NotebookIndex, words: string[]) {
  const paths = [...of.resolver().paths].sort();
  const hits = async (word: string, archived: boolean) =>
    (await of.search(word, 0, archived)).hits.map((hit) => hit.path).sort();
  return {
    listing: linkablesIn(await of.listing()).sort(),
    paths,
    links: paths.map((path) => [path, of.linksTo([path]).sort()]),
    search: await Promise.all(
      words.map(async (w) => [w, await hits(w, false), await hits(w, true)]),
    ),
    bookmarks: of.bookmarks().sort(),
    tags: of.tags().sort(),
    scheduled: (await of.scheduled()).tasks,
  };
}

let fresh = 0;
/** Checks the index answers as one built from the files now on disk would. */
async function agreesWithDisk(words: string[]) {
  const disk = notebookIndex({
    notebook,
    database: join(support, `fresh-${fresh++}.db`),
    settings: async () => DEFAULTS,
  });
  try {
    await disk.reconcile();
    await disk.settled();
    expect(await answers(index, words)).toEqual(await answers(disk, words));
  } finally {
    disk.close();
  }
}

/** Every path the change detector in `detect` read, in order. */
let detectorReads: string[] = [];

/** What the change detector reports for file events at `paths`, comparing with what the index has seen. */
async function detect(...paths: string[]) {
  let reported: Changes | null = null;
  const detector = changeDetector(
    {
      read: (path) => {
        detectorReads.push(path);
        return readFile(join(notebook, path), 'utf8').catch(() => null);
      },
      modified: (path) =>
        stat(join(notebook, path)).then(
          (s) => s.mtimeMs,
          () => null,
        ),
      linkablesUnder: (dir) => readTree(notebook, [], dir).then(linkablesIn, () => null),
      online: async () => new Set(),
      otherCaseOf: (path) => otherCaseOf(notebook, path),
    },
    index,
    async (changes) => void (reported = changes),
  );
  for (const path of paths) detector.event(path);
  await detector.flush();
  return reported as Changes | null;
}

/**
 * Runs the change detector over file events at `paths`, wired to the index as main wires it, and
 * returns what the index made of the changes; null when nothing was reported. `disk` counts each file the detector reads.
 */
async function outsideChange(
  paths: string[],
  disk: { reads: string[]; online?: string[] } = { reads: [] },
) {
  let outside: Outside | null = null;
  const detector = changeDetector(
    {
      read: (path) => {
        disk.reads.push(path);
        return readFile(join(notebook, path), 'utf8').catch(() => null);
      },
      modified: (path) =>
        stat(join(notebook, path)).then(
          (s) => s.mtimeMs,
          () => null,
        ),
      linkablesUnder: (dir) => readTree(notebook, [], dir).then(linkablesIn, () => null),
      online: async (paths) => new Set(paths.filter((p) => disk.online?.includes(p))),
      otherCaseOf: (path) => otherCaseOf(notebook, path),
    },
    index,
    async (changes, texts) => void (outside = await index.changedOutside(changes, texts)),
  );
  for (const path of paths) detector.event(path);
  await detector.flush();
  return outside as Outside | null;
}

/** The Notebook as a walk lists it now, without the Special folders. */
const walked = () =>
  readTree(notebook, [DEFAULTS.attachmentFolder, DEFAULTS.archiveFolder, DEFAULTS.trashFolder]);

/** Writes `text` to the Note or Drawing at `path` as main does on a save: refused when the file no longer holds `expected`. */
const writing = (path: string, text: string, expected?: string) => async () =>
  (path.endsWith('.md') ? writeNote : writeJson)(
    notebook,
    path,
    text,
    expected === undefined ? undefined : await textHash(expected),
  );

/**
 * A change detector's look at `path` that stops at its read: with 'before', before it reads the file;
 * with 'after', once it has read it, before it compares. `reading` resolves once it is held there,
 * `done` lets it go on and resolves to what it reported.
 */
function gatedLook(path: string, at: 'before' | 'after' = 'before') {
  let held = () => {};
  const reading = new Promise<void>((resolve) => (held = resolve));
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reported: Changes | null = null;
  const detector = changeDetector(
    {
      read: async (file) => {
        if (at === 'before') {
          held();
          await gate;
        }
        const text = await readFile(join(notebook, file), 'utf8').catch(() => null);
        if (at === 'after') {
          held();
          await gate;
        }
        return text;
      },
      linkablesUnder: async () => null,
      online: async () => new Set(),
      otherCaseOf: (path) => otherCaseOf(notebook, path),
    },
    index,
    async (changes) => void (reported = changes),
  );
  detector.event(path);
  const looked = detector.flush();
  return {
    reading,
    done: async () => {
      release();
      await looked;
      return reported as Changes | null;
    },
  };
}

const found = async (query: string, archived = false) =>
  (await index.search(query, 0, archived)).hits.map((hit) => hit.path).sort();

test('a reconcile lists the Notebook and answers Search, Bookmarks and Links from disk', async () => {
  await put({
    'Plan.md': '---\nbookmark: true\n---\nThe harbour plan. #boats',
    'Inbox.md': 'See [[Plan]].',
    'Work/Daily.md': 'Harbour again, [[Board.excalidraw]].',
    'Board.excalidraw': '{"elements":[]}',
    '.archive/Old.md': 'An old harbour.',
    '.trash/Gone.md': 'A trashed harbour.',
  });
  open();
  const tree = await index.reconcile();
  await index.settled();

  expect(linkablesIn(tree).sort()).toEqual([
    'Board.excalidraw',
    'Inbox.md',
    'Plan.md',
    'Work/Daily.md',
  ]);
  expect(await index.listing()).toBe(tree);
  expect(await found('harbour')).toEqual(['Plan.md', 'Work/Daily.md']);
  expect(await found('harbour', true)).toEqual(['.archive/Old.md']);
  expect(index.bookmarks()).toEqual(['Plan.md']);
  expect(index.tags()).toEqual(['boats']);
  expect(index.linksTo(['Plan.md'])).toEqual(['Inbox.md']);
  expect(index.linksTo(['Board.excalidraw'])).toEqual(['Work/Daily.md']);
  expect(reads).not.toContain('Board.excalidraw'); // Drawings hold no Links and stay out of Search
});

test('a reconcile’s `before` has the tree before a Note is read for the indexes, and only while it is wanted', async () => {
  await put({ 'Plan.md': 'The harbour plan.', 'Inbox.md': 'See [[Plan]].' });
  open();
  const readsBefore: string[][] = [];
  const before = async (tree: Folder) => {
    readsBefore.push(linkablesIn(tree).sort(), [...reads]);
    await new Promise((resolve) => setTimeout(resolve, 20)); // a save of the listing, say
    readsBefore.push([...reads]);
  };
  await index.reconcile(() => true, before);
  await index.settled();
  expect(readsBefore).toEqual([['Inbox.md', 'Plan.md'], [], []]);
  expect(await found('harbour')).toEqual(['Plan.md']);

  // Not run for a caller that no longer wants the tree, and a `before` that fails still lets the pass run.
  await put({ 'Plan.md': 'The harbour plan, changed.' });
  await utimes(join(notebook, 'Plan.md'), new Date(), new Date(Date.now() + 5000));
  readsBefore.length = 0;
  await index.reconcile(() => false, before);
  expect(readsBefore).toEqual([]);
  const failing = index.reconcile(
    () => true,
    () => Promise.reject(new Error('disk full')),
  );
  await expect(failing).rejects.toThrow('disk full');
  await index.settled();
  expect(await found('changed')).toEqual(['Plan.md']);
});

test('Neuron’s saves, new Notes and Drawings show at once in Search, Bookmarks, Links and the listing', async () => {
  await put({ 'Plan.md': 'meeting', 'Inbox.md': '[[Plan]]', 'Board.excalidraw': '{}' });
  open();
  await index.reconcile();
  await index.settled();
  reads.length = 0;

  const plan = '---\nbookmark: true\n---\nreview #boats [[Inbox]]';
  const created = 'review [[Board.excalidraw]]';
  const board = '{"elements":["harbour"]}';
  expect(await index.save('Plan.md', plan, writing('Plan.md', plan, 'meeting'))).toBe(
    (await stat(join(notebook, 'Plan.md'))).mtimeMs,
  );
  expect(
    await index.save('Board.excalidraw', board, writing('Board.excalidraw', board, '{}')),
  ).toEqual(expect.any(Number)); // written, at its modified time
  expect(reads).toEqual([]); // a save reads nothing back: the index takes the text it was given
  await index.created(created, async () => (await put({ 'New.md': created }), 'New.md'));
  expect(reads).toEqual([]); // nor does creating a Note

  expect(await found('review')).toEqual(['New.md', 'Plan.md']);
  expect(await found('meeting')).toEqual([]);
  expect(await found('harbour')).toEqual([]); // Drawings stay out of Search
  expect(index.bookmarks()).toEqual(['Plan.md']);
  expect(index.tags()).toEqual(['boats']);
  expect(index.linksTo(['Inbox.md'])).toEqual(['Plan.md']);
  expect(index.linksTo(['Board.excalidraw'])).toEqual(['New.md']);
  // The change detector knows each as Neuron's own: nothing to report.
  expect(index.hashOf('Plan.md')).toBe(contentHash(plan));
  expect(index.hashOf('Board.excalidraw')).toBe(contentHash(board));
  expect(await detect('Plan.md', 'New.md', 'Board.excalidraw')).toBeNull();
  await agreesWithDisk(['review', 'meeting', 'harbour']);
});

test('a renamed Drawing is still known, so its rename is not an outside change and its removal is', async () => {
  await put({ 'Work/Board.excalidraw': '{}', 'Inbox.md': 'hello' });
  open();
  await index.reconcile();
  await index.settled();
  index.seen('Work/Board.excalidraw', '{}'); // the board read it
  await index.moved([await rename(notebook, 'Work/Board.excalidraw', 'Sketch', index)]);
  expect(index.hashOf('Work/Sketch.excalidraw')).toBe(contentHash('{}'));
  expect(await detect('Work/Board.excalidraw', 'Work/Sketch.excalidraw')).toBeNull();
  await rm(join(notebook, 'Work/Sketch.excalidraw'));
  expect((await detect('Work/Sketch.excalidraw'))?.removed).toEqual(['Work/Sketch.excalidraw']);
});

test('a new Note, Drawing or Conflicted copy is Neuron’s own from before its write: a look meanwhile reports nothing', async () => {
  await put({ 'Plan.md': 'meeting' });
  open();
  await index.reconcile();
  await index.settled();
  const reported: Changes[] = [];
  // Wired as main wires it: it looks once none of Neuron's own actions is under way.
  const detector = changeDetector(
    {
      read: (path) => readFile(join(notebook, path), 'utf8').catch(() => null),
      linkablesUnder: (dir) => readTree(notebook, [], dir).then(linkablesIn, () => null),
      online: async () => new Set(),
      otherCaseOf: (path) => otherCaseOf(notebook, path),
    },
    {
      ...index,
      ownBegun: () => index.actions().begun,
      ownDone: () => index.actions().done,
    },
    async (changes) => void reported.push(changes),
  );
  for (const [path, text] of [
    ['New.md', 'review [[Plan]]'],
    ['Sketch.excalidraw', '{}'],
    ['Plan (Conflicted copy).md', 'meeting, typed'],
  ] as const) {
    let looked: Promise<void> | undefined;
    const made = await index.created(text, async () => {
      await put({ [path]: text });
      detector.event(path); // the watcher hears the write and looks before the index is told
      looked = detector.flush();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return path;
    });
    expect(made.path).toBe(path);
    expect(made.listings.notebook.put.map((item) => item.path)).toEqual([path]);
    await looked;
  }
  expect(reported).toEqual([]);
});

test('a save into the Trash folder leaves the Note out of Search', async () => {
  await put({ '.trash/Old.md': 'harbour' });
  open();
  await index.reconcile();
  await index.settled();
  expect(
    await index.save('.trash/Old.md', 'harbour again', writing('.trash/Old.md', 'harbour again')),
  ).toEqual(expect.any(Number)); // written, at its modified time
  expect(await found('harbour')).toEqual([]);
  expect(await found('harbour', true)).toEqual([]);
});

for (const [path, before, after, outside] of [
  ['Plan.md', 'meeting', 'review', 'theirs'],
  ['Board.excalidraw', '{"elements":[]}', '{"elements":["mine"]}', '{"elements":["theirs"]}'],
] as const)
  describe(`Neuron’s own save of ${path}`, () => {
    beforeEach(async () => {
      await put({ [path]: before });
      open();
      await index.reconcile();
      await index.settled();
      if (path.endsWith('.excalidraw')) index.seen(path, before); // the board read it
    });

    test('is never reported by a watcher look at any point around it', async () => {
      let text: string = before;
      let saves = 0;
      const save = (gate: (step: 'written' | 'renamed') => Promise<void>) => {
        const was = text;
        const now = (text = `${after} ${++saves}`);
        return index.save(path, now, async () => {
          await gate('written');
          const done = await writing(path, now, was)();
          await gate('renamed');
          return done;
        });
      };

      // Before the write, and once it is on disk but not yet answered.
      for (const at of ['written', 'renamed'] as const) {
        let looked: Changes | null | undefined;
        expect(
          await save(async (step) => {
            if (step === at) looked = await detect(path);
          }),
        ).toEqual(expect.any(Number)); // written, at its modified time
        expect(looked).toBeNull();
      }
      // A look that took its hash before the save and read the file after it.
      const late = gatedLook(path);
      await late.reading;
      expect(await save(async () => {})).toEqual(expect.any(Number)); // written, at its modified time
      expect(await late.done()).toBeNull();
      // A look that read the file before the save and compares after it.
      const early = gatedLook(path, 'after');
      await early.reading;
      expect(await save(async () => {})).toEqual(expect.any(Number)); // written, at its modified time
      expect(await early.done()).toBeNull();
      // A look that read the file mid-save, after the rename, and compares once it is answered.
      let mid: ReturnType<typeof gatedLook> | undefined;
      expect(
        await save(async (step) => {
          if (step !== 'renamed') return;
          mid = gatedLook(path, 'after');
          await mid.reading;
        }),
      ).toEqual(expect.any(Number)); // written, at its modified time
      expect(await mid!.done()).toBeNull();
      // After it.
      expect(await detect(path)).toBeNull();
      // A change made outside is still reported.
      await put({ [path]: outside });
      expect((await detect(path))?.changed).toEqual([path]);
    });

    test('clashing with a change made outside writes nothing, and keeps both versions as a Conflicted copy', async () => {
      await put({ [path]: outside }); // an agent writes it
      reads.length = 0;
      expect(await index.save(path, after, writing(path, after, before))).toBe(false);
      expect(await readFile(join(notebook, path), 'utf8')).toBe(outside);
      expect(index.hashOf(path)).toBe(contentHash(before)); // not taken for Neuron's own
      expect((await detect(path))?.changed).toEqual([path]);

      reads.length = 0;
      const { path: copy } = await index.created(after, () =>
        writeConflictedCopy(notebook, path, after, new Date(2026, 11, 11)),
      );
      expect(reads).toEqual([]); // the copy is not read back
      expect(await readFile(join(notebook, copy), 'utf8')).toBe(after);
      expect(await readFile(join(notebook, path), 'utf8')).toBe(outside);
      expect(await found('review')).toEqual(path.endsWith('.md') ? [copy] : []);
    });
  });

test('rename, move, archive, trash, restore, bookmark and each undo leave the index as the files are', async () => {
  await put({
    'Plan.md': 'The harbour plan. [[Work/Daily]]',
    'Inbox.md': 'See [[Plan]] and [[Board.excalidraw]].',
    'Work/Daily.md': 'Daily harbour. #boats [[Plan]]',
    'Work/Sub/Deep.md': 'Deep harbour.',
    'Board.excalidraw': '{"elements":["harbour"]}',
    'Dest/Other.md': 'Other harbour.',
  });
  open();
  await index.reconcile();
  await index.settled();
  const words = ['harbour', 'plan', 'roadmap', 'daily', 'deep', 'board', 'sketch'];
  await agreesWithDisk(words);

  const renamed = await rename(notebook, 'Plan.md', 'Roadmap', index);
  await index.moved([renamed]);
  expect(index.linksTo(['Roadmap.md']).sort()).toEqual(['Inbox.md', 'Work/Daily.md']);
  await agreesWithDisk(words);
  await index.moved([await renamed.undo()]);
  await agreesWithDisk(words);

  const drawing = await rename(notebook, 'Board.excalidraw', 'Sketch.excalidraw', index);
  await index.moved([drawing]);
  await agreesWithDisk(words); // a renamed Drawing stays out of Search
  await index.moved([await drawing.undo()]);

  const moved = await moveAll(notebook, ['Work', 'Plan.md'], 'Dest', index);
  await index.moved(moved.moved);
  await agreesWithDisk(words);
  await index.moved(await moved.undo());
  await agreesWithDisk(words);

  const archived = await batch(['Work', 'Board.excalidraw'], (p) =>
    mirror(notebook, p, '', '.archive'),
  );
  await index.moved(archived.moved);
  expect(await found('harbour')).toEqual(['Dest/Other.md', 'Plan.md']);
  await agreesWithDisk(words);
  const unarchived = await batch(['.archive/Work/Sub'], (p) => mirror(notebook, p, '.archive', ''));
  await index.moved(unarchived.moved);
  await agreesWithDisk(words);
  await index.moved(await unarchived.undo());
  await index.moved(await archived.undo());
  await agreesWithDisk(words);

  const now = new Date(2026, 11, 6);
  const trashed = await batch(['Plan.md', 'Work/Sub', 'Board.excalidraw'], (p) =>
    trash(notebook, p, '.trash', now),
  );
  await index.moved(trashed.moved);
  expect(await found('harbour')).toEqual(['Dest/Other.md', 'Work/Daily.md']);
  expect(index.linksTo(['Work/Daily.md'])).toEqual([]);
  await agreesWithDisk(words);
  const restored = await batch(['.trash/Plan.md'], (p) => restore(notebook, p, '.trash'));
  await index.moved(restored.moved);
  await agreesWithDisk(words);
  await index.moved(await restored.undo());
  await index.moved(await trashed.undo());
  await agreesWithDisk(words);

  const bookmarked = await bookmarkAll(notebook, ['Inbox.md', 'Work']);
  await index.moved(bookmarked.moved);
  expect(index.bookmarks().sort()).toEqual(['Inbox.md', 'Work/Daily.md', 'Work/Sub/Deep.md']);
  await agreesWithDisk(words);
  await index.moved(await bookmarked.undo());
  await agreesWithDisk(words);
});

/** A Todo's file with one Task per title, the Task due on `due` when given. */
const todoFile = (titles: string[], rest: Record<string, unknown> = {}, due?: string) =>
  `${JSON.stringify(
    {
      type: 'neuron-todo',
      version: 1,
      ...rest,
      tasks: titles.map((title, i) => ({
        id: `t${i}`,
        title,
        ...(due ? { due } : {}),
        created: '2026-12-25T10:12',
      })),
    },
    null,
    2,
  )}\n`;

test('a Todo is listed, searched by its Tasks, tagged, linked to and never linked from, as the files are', async () => {
  await put({
    'Inbox.md': 'See [[Moving.todo]] and [[Plan]].',
    'Plan.md': 'The plan.',
    'Moving.todo': todoFile(
      ['Book the harbour van', 'See [[Plan]]'],
      { tags: ['home'] },
      '2026-12-28',
    ),
    'Work/Errands.todo': todoFile(['Post the keys']),
  });
  open();
  await index.reconcile();
  await index.settled();

  expect(linkablesIn(await index.listing())).toContain('Moving.todo');
  expect(await found('harbour')).toEqual(['Moving.todo']);
  expect(await found('#home')).toEqual(['Moving.todo']);
  expect(index.linksTo(['Moving.todo'])).toEqual(['Inbox.md']);
  // A Link typed in a Task is text: a Todo links nowhere.
  expect(index.linksTo(['Plan.md'])).toEqual(['Inbox.md']);
  expect((await index.scheduled()).tasks).toEqual({
    'Moving.todo': [
      { id: 't0', title: 'Book the harbour van', due: '2026-12-28' },
      { id: 't1', title: 'See [[Plan]]', due: '2026-12-28' },
    ],
  });
});

test('a saved, renamed, moved, archived, trashed, restored or bookmarked Todo leaves the index as the files are', async () => {
  await put({
    'Inbox.md': 'See [[Moving.todo]].',
    'Moving.todo': todoFile(['Book the harbour van'], { tags: ['home'] }, '2026-12-28'),
    'Work/Errands.todo': todoFile(['Post the harbour keys'], {}, '2026-12-26'),
    'Work/Daily.md': 'Daily harbour.',
  });
  open();
  await index.reconcile();
  await index.settled();
  const words = ['harbour', 'van', 'ferry', 'keys', 'moving', 'house', '#home', '#move'];
  await agreesWithDisk(words);

  const next = todoFile(['Book the ferry'], { tags: ['move'], bookmark: true }, '2027-01-04');
  await index.save('Moving.todo', next, writing('Moving.todo', next));
  expect(await found('ferry')).toEqual(['Moving.todo']);
  expect(index.bookmarks()).toEqual(['Moving.todo']);
  await agreesWithDisk(words);
  expect(await detect('Moving.todo')).toBeNull(); // Neuron's own save is no outside change

  const made = await index.created(todoFile(['Sell the desk']), async () => {
    await put({ 'New.todo': todoFile(['Sell the desk']) });
    return 'New.todo';
  });
  expect(made.path).toBe('New.todo');
  expect(await found('desk')).toEqual(['New.todo']);

  const renamed = await rename(notebook, 'Moving.todo', 'House.todo', index);
  await index.moved([renamed]);
  expect(renamed.to).toBe('House.todo');
  expect(await readFile(join(notebook, 'Inbox.md'), 'utf8')).toBe('See [[House.todo]].');
  expect(Object.keys((await index.scheduled()).tasks)).toEqual(['House.todo', 'Work/Errands.todo']);
  await agreesWithDisk(words);
  await index.moved([await renamed.undo()]);
  await agreesWithDisk(words);

  const moved = await moveAll(notebook, ['Moving.todo'], 'Work', index);
  await index.moved(moved.moved);
  await agreesWithDisk(words);
  await index.moved(await moved.undo());
  await agreesWithDisk(words);

  const archived = await batch(['Work', 'Moving.todo'], (p) => mirror(notebook, p, '', '.archive'));
  await index.moved(archived.moved);
  expect(await found('harbour')).toEqual([]);
  expect((await index.search('ferry', 0, true)).hits.map((hit) => hit.path)).toEqual([
    '.archive/Moving.todo',
  ]);
  expect((await index.scheduled()).tasks).toEqual({}); // an archived Todo's Tasks are not Scheduled tasks
  await agreesWithDisk(words);
  await index.moved(await archived.undo());
  await agreesWithDisk(words);

  const now = new Date(2026, 11, 6);
  const trashed = await batch(['Moving.todo', 'Work'], (p) => trash(notebook, p, '.trash', now));
  await index.moved(trashed.moved);
  expect(JSON.parse(await readFile(join(notebook, '.trash/Moving.todo'), 'utf8')).trashed).toBe(
    stamp(now),
  );
  expect(await found('ferry')).toEqual([]);
  expect((await index.scheduled()).tasks).toEqual({});
  await agreesWithDisk(words);
  const restored = await batch(['.trash/Moving.todo'], (p) => restore(notebook, p, '.trash'));
  await index.moved(restored.moved);
  expect(await readFile(join(notebook, 'Moving.todo'), 'utf8')).toBe(next);
  expect(await found('ferry')).toEqual(['Moving.todo']);
  await agreesWithDisk(words);
  await index.moved(await restored.undo());
  await index.moved(await trashed.undo());
  expect(await readFile(join(notebook, 'Moving.todo'), 'utf8')).toBe(next);
  await agreesWithDisk(words);

  const bookmarked = await bookmarkAll(notebook, ['Work', 'Moving.todo']);
  await index.moved(bookmarked.moved);
  expect(index.bookmarks().sort()).toEqual(['Moving.todo', 'Work/Daily.md', 'Work/Errands.todo']);
  await agreesWithDisk(words);
  await index.moved(await bookmarked.undo());
  expect(index.bookmarks()).toEqual(['Moving.todo']);
  await agreesWithDisk(words);
});

test('a Todo that fails its check is never written to: Trash leaves it undated and a Bookmark skips it', async () => {
  const locked = '{"type":"neuron-todo","version":2,"tasks":[]}';
  await put({ 'Later.todo': locked, 'Plan.md': 'Plan.' });
  open();
  await index.reconcile();
  await index.settled();

  const bookmarked = await bookmarkAll(notebook, ['Later.todo', 'Plan.md']);
  await index.moved(bookmarked.moved);
  expect(index.bookmarks()).toEqual(['Plan.md']);
  // Skipped again, it does not stand in the way of removing the others' Bookmarks.
  const removed = await bookmarkAll(notebook, ['Later.todo', 'Plan.md']);
  await index.moved(removed.moved);
  expect(index.bookmarks()).toEqual([]);
  const trashed = await trash(notebook, 'Later.todo', '.trash', new Date(2026, 11, 6));
  await index.moved([trashed]);
  expect(await readFile(join(notebook, '.trash/Later.todo'), 'utf8')).toBe(locked);
});

test('a Todo changed outside reaches Search and the Scheduled tasks, and counts as updated', async () => {
  await put({ 'Moving.todo': todoFile(['Book the van'], {}, '2026-12-28') });
  open();
  await index.reconcile();
  await index.settled();

  await put({ 'Moving.todo': todoFile(['Book the ferry'], {}, '2027-01-04') });
  const outside = await outsideChange(['Moving.todo']);
  expect(outside?.updated).toEqual(['Moving.todo']);
  expect(await found('ferry')).toEqual(['Moving.todo']);
  expect((await index.scheduled()).tasks).toEqual({
    'Moving.todo': [{ id: 't0', title: 'Book the ferry', due: '2027-01-04' }],
  });
});

/** The Notebook, the Archive and the Trash as the window reads them. */
const views = async () => ({
  notebook: await walked(),
  archive: await readTree(notebook, [], DEFAULTS.archiveFolder).catch(() => null),
  trash: await readTree(notebook, [], DEFAULTS.trashFolder).catch(() => null),
});

test('each of Neuron’s own actions answers with what it changed in the Notebook, the Archive and the Trash, and never walks the Notebook', async () => {
  await put({
    'Plan.md': 'The harbour plan. [[Work/Daily]]',
    'Inbox.md': 'See [[Plan]] and [[Board.excalidraw]].',
    'Work/Daily.md': 'Daily harbour. #boats [[Plan]]',
    'Work/Sub/Deep.md': 'Deep harbour.',
    'Board.excalidraw': '{"elements":["harbour"]}',
    'Dest/Other.md': 'Other harbour.',
  });
  const notebookWalks: string[] = [];
  const folderWalks: string[] = [];
  open({
    walk: (hidden, path) => {
      if (!path) notebookWalks.push('walk');
      else folderWalks.push(path);
      return readTree(notebook, hidden, path);
    },
  });
  await index.reconcile();
  await index.settled();
  notebookWalks.length = 0;
  let held = await views();
  /** Applies an answer to the trees the window holds, which must then be what a read finds. */
  const follow = async (answer: Listings) => {
    held = {
      notebook: applyChanges(held.notebook, answer.notebook),
      archive: applySpecial(held.archive, answer.archive),
      trash: applySpecial(held.trash, answer.trash),
    };
    expect(held).toEqual(await views());
  };

  const renamed = await rename(notebook, 'Plan.md', 'Roadmap', index);
  await follow(await index.moved([renamed]));
  await follow(await index.moved([await renamed.undo()]));
  const folder = await rename(notebook, 'Work', 'Job', index);
  await follow(await index.moved([folder]));
  await follow(await index.moved([await folder.undo()]));
  const drawing = await rename(notebook, 'Board.excalidraw', 'Sketch.excalidraw', index);
  await follow(await index.moved([drawing]));
  await follow(await index.moved([await drawing.undo()]));

  const moved = await moveAll(notebook, ['Work', 'Plan.md'], 'Dest', index);
  await follow(await index.moved(moved.moved));
  await follow(await index.moved(await moved.undo()));

  const archived = await batch(['Work', 'Board.excalidraw'], (p) =>
    mirror(notebook, p, '', '.archive'),
  );
  await follow(await index.moved(archived.moved));
  const unarchived = await batch(['.archive/Work/Sub'], (p) => mirror(notebook, p, '.archive', ''));
  await follow(await index.moved(unarchived.moved));
  await follow(await index.moved(await unarchived.undo()));
  await follow(await index.moved(await archived.undo()));

  const now = new Date(2026, 11, 6);
  const trashed = await trashAll(
    notebook,
    ['Plan.md', 'Work/Sub', 'Board.excalidraw'],
    '.trash',
    now,
  );
  await follow(await index.moved(trashed.moved));
  const restored = await restoreAll(notebook, ['.trash/Plan.md'], '.trash');
  await follow(await index.moved(restored.moved));
  await follow(await index.moved(await restored.undo()));
  await follow(await index.moved(await trashed.undo()));

  const bookmarked = await bookmarkAll(notebook, ['Inbox.md', 'Work']);
  await follow(await index.moved(bookmarked.moved));
  await follow(await index.moved(await bookmarked.undo()));

  // Part-way: Inbox stays archived, Daily never moved.
  const locked = Object.assign(new Error('locked'), { code: 'EACCES' });
  const failed = await batch(['Inbox.md', 'Work/Daily.md'], async (path) => {
    if (path === 'Work/Daily.md') throw locked;
    return {
      ...(await mirror(notebook, path, '', '.archive')),
      undo: () => Promise.reject(locked),
    };
  }).catch((error: unknown) => error);
  await follow(await index.moved(stillMoved(failed)));

  const created = 'New [[Plan]]';
  const make = (path: string, text: string) =>
    index.created(text, async () => (await put({ [path]: text }), path));
  await follow((await make('Work/New.md', created)).listings);
  await follow((await make('Sketch.excalidraw', '{}')).listings);
  await mkdir(join(notebook, 'Work/Empty'));
  folderWalks.length = 0;
  await follow(await index.madeFolder('Work/Empty'));
  expect(folderWalks).toEqual([]); // a Folder just made holds nothing to walk

  const plan = 'The harbour plan, saved.';
  const modified = await index.save('Plan.md', plan, writing('Plan.md', plan));
  expect(modified).toBe((await stat(join(notebook, 'Plan.md'))).mtimeMs);

  expect(await index.listing()).toEqual(await walked());
  expect(index.held()).toEqual(await walked()); // what main saves for the next launch, unwalked
  expect(notebookWalks).toEqual([]);
  await agreesWithDisk(['harbour', 'plan', 'new']);
});

test("Neuron's own action is under way from its marks until they end, and its undo from `again` until they end once more", async () => {
  open();
  const ended = async () => {
    let done = false;
    void index.actions().done.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    return done;
  };
  const before = index.actions().begun;
  expect(await ended()).toBe(true);

  const one = index.ownWrites();
  const two = index.ownWrites();
  expect(index.actions().begun).toBe(before + 2);
  one.end();
  expect(await ended()).toBe(false); // the other is still under way
  two.end();
  expect(await ended()).toBe(true);
  two.end(); // ending again does nothing
  expect(await ended()).toBe(true);

  one.again(); // its undo
  expect(index.actions().begun).toBe(before + 3);
  expect(await ended()).toBe(false);
  one.end();
  expect(await ended()).toBe(true);
});

test('a rename waiting for the first indexing is not under way meanwhile, so outside changes are not held behind it', async () => {
  await put({ 'Plan.md': 'The plan.', 'Inbox.md': 'See [[Plan]].' });
  let onWalk = () => {};
  let release = () => {};
  open({
    walk: async (hidden, path) => {
      const tree = await readTree(notebook, hidden, path);
      if (!path) {
        onWalk();
        await new Promise<void>((done) => (release = done));
      }
      return tree;
    },
  });
  const wasWalked = new Promise<void>((done) => (onWalk = done));
  const launch = index.reconcile();
  await wasWalked;
  const begun = index.actions().begun;
  const own = index.ownWrites();
  const renaming = rename(notebook, 'Plan.md', 'Goals', own.links);
  let done = false;
  void index.actions().done.then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(done).toBe(true); // the change detector may look: nothing of the rename is on disk yet
  expect(await readFile(join(notebook, 'Plan.md'), 'utf8')).toBe('The plan.');

  release();
  await launch;
  const renamed = await renaming;
  expect(index.actions().begun).toBeGreaterThan(begun);
  expect(renamed.written).toEqual({ 'Inbox.md': 'See [[Goals]].' }); // every Link known by then
  let ended = false;
  void index.actions().done.then(() => (ended = true));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(ended).toBe(false); // under way from the move until the index is told
  await index.moved([renamed]);
  own.end();
  await index.actions().done;
});

test('what a rename, Move, Trash, Restore or Bookmark writes, and its undo, is never reported by a watcher look before the index is told of it', async () => {
  await put({
    'Plan.md': 'The plan. [[Inbox]]',
    'Inbox.md': 'See [[Plan]].',
    'Board.excalidraw': '{"elements":[]}',
    'Work/Daily.md': 'Daily.',
  });
  open();
  await index.reconcile();
  await index.settled();
  const own = index.ownWrites();
  const { links } = own;
  /** Looks at `paths` once written and before the index is told, then tells it and looks again. */
  const unreported = async (done: readonly Moved[], ...paths: string[]) => {
    expect(await detect(...paths)).toBeNull();
    await index.moved(done);
    own.end();
    expect(await detect(...paths)).toBeNull();
  };

  const renamed = await rename(notebook, 'Plan.md', 'Roadmap', links);
  expect(Object.keys(renamed.written)).toEqual(['Inbox.md']);
  await unreported([renamed], 'Inbox.md');
  await unreported([await renamed.undo()], 'Inbox.md');
  const moved = await moveAll(notebook, ['Plan.md'], 'Work', links);
  await unreported(moved.moved, 'Inbox.md');
  await unreported(await moved.undo(), 'Inbox.md');

  const bookmarked = await bookmarkAll(notebook, ['Inbox.md'], own.mark);
  await unreported(bookmarked.moved, 'Inbox.md');
  await unreported(await bookmarked.undo(), 'Inbox.md');

  const now = new Date(2026, 11, 6);
  const trashed = await trashAll(
    notebook,
    ['Inbox.md', 'Board.excalidraw'],
    '.trash',
    now,
    own.mark,
  );
  await unreported(trashed.moved, '.trash/Inbox.md', '.trash/Board.excalidraw');
  await unreported(await trashed.undo(), 'Inbox.md', 'Board.excalidraw');
  const again = await trashAll(notebook, ['Inbox.md', 'Board.excalidraw'], '.trash', now);
  await index.moved(again.moved);
  const restored = await restoreAll(
    notebook,
    ['.trash/Inbox.md', '.trash/Board.excalidraw'],
    '.trash',
    own.mark,
  );
  await unreported(restored.moved, 'Inbox.md', 'Board.excalidraw');
  await unreported(await restored.undo(), '.trash/Inbox.md', '.trash/Board.excalidraw');

  // The marks all ended, so a change made outside is still reported.
  for (const path of ['Inbox.md', 'Board.excalidraw', '.trash/Inbox.md', '.trash/Board.excalidraw'])
    expect(index.writing(path)).toEqual([]);
  await put({ 'Work/Daily.md': 'theirs' });
  expect((await detect('Work/Daily.md'))?.changed).toEqual(['Work/Daily.md']);
});

test('a batch Archive, Trash or Restore answers as its items done one at a time, and its undo as before', async () => {
  await put({
    'Plan.md': 'The harbour plan. [[Daily]] [[Board.excalidraw]]',
    'Inbox.md': '---\nbookmark: true\n---\nSee [[Plan]] and [[Deep]]. #inbox',
    'Work/Daily.md': 'Daily harbour. #boats [[Plan]]',
    'Work/Sub/Deep.md': 'Deep harbour. [[Inbox]]',
    'Board.excalidraw': '{"elements":["harbour"]}',
    'Keep.md': 'Keep [[Plan]] [[Daily]] [[Deep]] [[Inbox]] [[Board.excalidraw]]',
  });
  open();
  await index.reconcile();
  await index.settled();
  const words = ['harbour', 'plan', 'daily', 'deep', 'see', 'keep'];
  const now = new Date(2026, 11, 6);
  const runs = {
    archive: (paths: string[]) => batch(paths, (p) => mirror(notebook, p, '', '.archive')),
    trash: (paths: string[]) => trashAll(notebook, paths, '.trash', now),
    restore: (paths: string[]) => restoreAll(notebook, paths, '.trash'),
  };
  const selection = ['Plan.md', 'Inbox.md', 'Work/Sub', 'Board.excalidraw'];
  for (const [kind, run] of Object.entries(runs)) {
    const paths = kind === 'restore' ? selection.map((p) => `.trash/${p}`) : selection;
    const trashed = kind === 'restore' ? await trashAll(notebook, selection, '.trash', now) : null;
    if (trashed) await index.moved(trashed.moved);
    const before = await answers(index, words);

    const all = await run(paths);
    await index.moved(all.moved);
    const batched = await answers(index, words);
    expect({ kind, answers: batched }).not.toEqual({ kind, answers: before });
    await agreesWithDisk(words);
    await index.moved(await all.undo());
    expect({ kind, undone: await answers(index, words) }).toEqual({ kind, undone: before });

    const undos = [];
    for (const path of paths) {
      const one = await run([path]);
      await index.moved(one.moved);
      undos.push(one.undo);
    }
    expect({ kind, oneByOne: await answers(index, words) }).toEqual({ kind, oneByOne: batched });
    for (const undo of undos.toReversed()) await index.moved(await undo());
    expect({ kind, undone: await answers(index, words) }).toEqual({ kind, undone: before });
    if (trashed) await index.moved(await trashed.undo());
  }
  await agreesWithDisk(words);
});

test('Notes coming back from the Archive or the Trash are not read: Search kept them, or Neuron just wrote them', async () => {
  await put({
    'Plan.md': 'The harbour plan. [[Daily]]',
    'Work/Daily.md': 'Daily harbour. [[Plan]]',
    'Work/Deep.md': '---\nbookmark: true\n---\nDeep harbour. #boats',
    'Work/Near.md': 'Near harbour, see [the plan](../Plan.md).',
  });
  open();
  await index.reconcile();
  await index.settled();
  const words = ['harbour', 'plan', 'daily', 'deep', 'near'];
  const paths = ['Plan.md', 'Work'];

  const archived = await batch(paths, (p) => mirror(notebook, p, '', '.archive'));
  await index.moved(archived.moved);
  reads = [];
  await index.moved(await archived.undo());
  expect(reads).toEqual([]); // their Links come from what Search stored
  await agreesWithDisk(words);

  // Indexed while archived, a relative Link was read at the Archive path: it resolves from the Note's place now.
  const again = await batch(paths, (p) => mirror(notebook, p, '', '.archive'));
  await index.moved(again.moved);
  index.close();
  open({ database: join(support, 'archived.db') });
  await index.reconcile();
  await index.settled();
  reads = [];
  await index.moved(await again.undo());
  expect(reads).toEqual([]);
  expect(index.linksTo(['Plan.md']).sort()).toEqual(['Work/Daily.md', 'Work/Near.md']);
  await agreesWithDisk(words);

  const now = new Date(2026, 11, 6);
  reads = [];
  const trashed = await trashAll(notebook, paths, '.trash', now);
  await index.moved(trashed.moved);
  await index.moved(await trashed.undo());
  await index.moved((await trashAll(notebook, paths, '.trash', now)).moved);
  const restored = await restoreAll(notebook, ['.trash/Plan.md', '.trash/Work'], '.trash');
  await index.moved(restored.moved);
  expect(reads).toEqual([]);
  await agreesWithDisk(words);
});

test('an online-only Note in the Archive is never read, and stays out of Search', async () => {
  await put({ 'Plan.md': 'The harbour plan.', '.archive/Old.md': 'An old harbour.' });
  open({ online: async (paths) => new Set(paths.filter((p) => p === '.archive/Old.md')) });
  await index.reconcile();
  await index.settled();
  expect(reads).toEqual(['Plan.md']);
  expect((await index.search('harbour', 0, true)).hits).toEqual([]);
});

test('a Note coming back from the Archive is read only when Search cannot give its Links, and never when online-only: that one stays as Search holds it', async () => {
  await put({
    'Plan.md': 'The harbour plan.',
    'Work/Daily.md': 'Daily harbour.',
    'Work/Up.md': '---\nup: "[[Plan]]"\n---\nUp harbour.',
    'Work/Cloud.md': 'Cloud harbour. [[Plan]]',
  });
  const online = new Set<string>();
  open({ online: async (paths) => new Set(paths.filter((p) => online.has(p))) });
  await index.reconcile();
  await index.settled();
  const archived = await batch(['Work'], (p) => mirror(notebook, p, '', '.archive'));
  await index.moved(archived.moved);
  // Daily is edited while archived, where no watcher looks; Cloud, unchanged, goes online-only.
  await writeFile(join(notebook, '.archive/Work/Daily.md'), 'Daily harbour, revised. [[Plan]]');
  const later = new Date(Date.now() + 60_000);
  await utimes(join(notebook, '.archive/Work/Daily.md'), later, later);
  online.add('Work/Cloud.md');

  reads = [];
  await index.moved(await archived.undo());
  // Daily changed since Search read it; Up has a Link in its Frontmatter, which Search does not keep.
  expect(reads.sort()).toEqual(['Work/Daily.md', 'Work/Up.md']);
  expect(index.linksTo(['Plan.md']).sort()).toEqual([
    'Work/Cloud.md',
    'Work/Daily.md',
    'Work/Up.md',
  ]);
  expect(index.hashOf('Work/Cloud.md')).toBe(ONLINE_ONLY);
  expect((await index.search('revised', 0, false)).hits.map((hit) => hit.path)).toEqual([
    'Work/Daily.md',
  ]);
  expect((await index.search('cloud', 0, false)).hits.map((hit) => hit.path)).toEqual([
    'Work/Cloud.md',
  ]);
});

test('after a batch Move, the change detector reads none of the Notes it moved, nor a Note Neuron saved', async () => {
  const notes = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [`Work/Note ${i}.md`, `Note ${i}. [[Plan]]`]),
  );
  await put({ ...notes, 'Plan.md': 'The plan.' });
  await mkdir(join(notebook, 'Dest'));
  open();
  await index.reconcile();
  await index.settled();
  const moved = await moveAll(notebook, ['Work'], 'Dest', index);
  await index.moved(moved.moved);
  const events = Object.keys(notes).flatMap((path) => [path, `Dest/${path}`]);
  detectorReads = [];
  const after = await detect('Work', 'Dest/Work', ...events);
  expect([after?.changed, after?.removed, after?.moved].flat().filter(Boolean)).toEqual([]);
  expect(detectorReads.filter((path) => path.startsWith('Dest/'))).toEqual([]);

  // A Note Neuron saved is not read back either; one changed outside since still is, and reported.
  const saved = 'The plan, saved.';
  await index.save('Plan.md', saved, async () => {
    await writeFile(join(notebook, 'Plan.md'), saved);
    return (await stat(join(notebook, 'Plan.md'))).mtimeMs;
  });
  detectorReads = [];
  expect(await detect('Plan.md')).toBeNull();
  expect(detectorReads).toEqual([]);
  await writeFile(join(notebook, 'Dest/Work/Note 1.md'), 'Note 1, changed outside.');
  expect((await detect('Dest/Work/Note 1.md'))?.changed).toEqual(['Dest/Work/Note 1.md']);
  expect(detectorReads).toEqual(['Dest/Work/Note 1.md']);
});

test('a Note replaced outside keeping its modified time is read and reported, even once Neuron moved or saved it', async () => {
  await put({ 'Plan.md': 'The plan.', 'Work/Note.md': 'A note.' });
  await mkdir(join(notebook, 'Dest'));
  // What `cp -p` or `rsync -t` does: new contents, the modified time kept (a whole second here, so it is kept exactly).
  const at = new Date('2026-01-01T00:00:00Z');
  const replace = async (path: string, text: string) => {
    await writeFile(join(notebook, path), text);
    await utimes(join(notebook, path), at, at);
  };
  await replace('Plan.md', 'The plan.');
  await replace('Work/Note.md', 'A note.');
  open();
  await index.reconcile();
  await index.settled();
  const reported = (changes: Changes | null) =>
    [changes?.changed, changes?.removed, changes?.moved].flat().filter(Boolean);

  await replace('Plan.md', 'The plan, replaced.');
  expect((await detect('Plan.md'))?.changed).toEqual(['Plan.md']);

  // Neuron's own save is not read back; a replacement that keeps its modified time after it is.
  const saved = 'The plan, saved.';
  await index.save('Plan.md', saved, async () => {
    await replace('Plan.md', saved);
    return (await stat(join(notebook, 'Plan.md'))).mtimeMs;
  });
  detectorReads = [];
  expect(await detect('Plan.md')).toBeNull();
  expect(detectorReads).toEqual([]);
  await replace('Plan.md', 'The plan, saved and replaced.');
  expect((await detect('Plan.md'))?.changed).toEqual(['Plan.md']);

  // So is one moved by Neuron, once the detector has looked at the move.
  const moved = await moveAll(notebook, ['Work'], 'Dest', index);
  await index.moved(moved.moved);
  detectorReads = [];
  expect(reported(await detect('Work', 'Dest/Work', 'Work/Note.md', 'Dest/Work/Note.md'))).toEqual(
    [],
  );
  expect(detectorReads.filter((path) => path.startsWith('Dest/'))).toEqual([]);
  await replace('Dest/Work/Note.md', 'A note, replaced.');
  expect((await detect('Dest/Work/Note.md'))?.changed).toEqual(['Dest/Work/Note.md']);
});

test('a batch that fails part-way and cannot put everything back says what stayed moved, and the index follows it', async () => {
  await put({
    'Plan.md': 'The harbour plan. [[Inbox]]',
    'Inbox.md': 'See [[Plan]]. #inbox',
    'Daily.md': 'Daily harbour. [[Plan]]',
  });
  open();
  await index.reconcile();
  await index.settled();
  const words = ['harbour', 'plan', 'see', 'daily'];
  const locked = Object.assign(new Error('locked'), { code: 'EACCES' });
  /** Archives `path`; the undo of `stuck` fails, so it stays archived. */
  const archive = (stuck: string, fails?: string) => async (path: string) => {
    if (path === fails) throw locked;
    const done = await mirror(notebook, path, '', '.archive');
    return path === stuck ? { ...done, undo: () => Promise.reject(locked) } : done;
  };

  // Daily fails to move: Plan comes back, Inbox cannot.
  const failed = await batch(
    ['Plan.md', 'Inbox.md', 'Daily.md'],
    archive('Inbox.md', 'Daily.md'),
  ).catch((error: unknown) => error);
  expect(why(failed)).toBe('it is locked by another app');
  expect(stillMoved(failed).map((m) => [m.from, m.to])).toEqual([
    ['Inbox.md', '.archive/Inbox.md'],
  ]);
  await index.moved(stillMoved(failed));
  await agreesWithDisk(words);

  // Its undo fails for Plan, Daily comes back.
  const done = await batch(['Plan.md', 'Daily.md'], archive('Plan.md'));
  await index.moved(done.moved);
  const undone = await done.undo().catch((error: unknown) => error);
  expect(why(undone)).toBe('it is locked by another app');
  expect(stillMoved(undone).map((m) => [m.from, m.to])).toEqual([
    ['.archive/Daily.md', 'Daily.md'],
  ]);
  await index.moved(stillMoved(undone));
  await agreesWithDisk(words);
  expect(stillMoved(new Error('other'))).toEqual([]);
});

test('a Trash undo that fails part-way takes the dates out of the Notes that came back, and the index follows them', async () => {
  await put({
    'Plan.md': 'The harbour plan. [[Daily]]',
    'Work/Daily.md': 'Daily harbour. [[Plan]]',
    'Keep.md': '[[Plan]] [[Daily]]',
  });
  open();
  await index.reconcile();
  await index.settled();
  const words = ['harbour', 'plan', 'daily'];
  const trashed = await trashAll(
    notebook,
    ['Plan.md', 'Work/Daily.md'],
    '.trash',
    new Date(2026, 11, 6),
  );
  await index.moved(trashed.moved);
  await chmod(notebook, 0o555); // Plan.md cannot come back to the Notebook's top
  try {
    const undone = await trashed.undo().catch((error: unknown) => error);
    expect(why(undone)).toBe('it is locked by another app');
    await index.moved(stillMoved(undone));
  } finally {
    await chmod(notebook, 0o755);
  }
  expect(await readFile(join(notebook, 'Work/Daily.md'), 'utf8')).toBe('Daily harbour. [[Plan]]');
  expect(await readFile(join(notebook, '.trash/Plan.md'), 'utf8')).toContain('trashed:');
  await agreesWithDisk(words);
});

test('changes made outside Neuron reach Search, Links and the listing, and only Notes the Explorer shows are reported', async () => {
  await put({
    'Plan.md': 'meeting',
    'Inbox.md': '[[Plan]] [[Daily]] [[Board.excalidraw]]',
    'Work/Daily.md': 'Daily harbour.',
    'Board.excalidraw': '{}',
    'Gone.md': 'harbour [[Plan]]',
  });
  open();
  const before = await index.reconcile();
  await index.settled();
  index.seen('Board.excalidraw', '{}'); // opened, so Neuron knows it

  await put({
    'Plan.md': 'review',
    'New.md': '[[Plan]] harbour',
    'Sketch.excalidraw': '{"elements":[]}',
  });
  await rm(join(notebook, 'Board.excalidraw'));
  await rm(join(notebook, 'Gone.md'));
  await move(join(notebook, 'Work/Daily.md'), join(notebook, 'Daily.md'));
  const changes = await detect(
    'Plan.md',
    'New.md',
    'Sketch.excalidraw',
    'Board.excalidraw',
    'Gone.md',
    'Work/Daily.md',
    'Daily.md',
  );
  const outside = await index.changedOutside(changes!);
  expect(outside.changed.sort()).toEqual(['New.md', 'Plan.md', 'Sketch.excalidraw']);
  expect(outside.removed.sort()).toEqual(['Board.excalidraw', 'Gone.md']);
  expect(index.linksTo(['Plan.md']).sort()).toEqual(['Inbox.md', 'New.md']); // not Gone.md
  expect(await found('harbour')).toEqual(['Daily.md', 'New.md']);
  expect(outside.moved).toEqual([{ from: 'Work/Daily.md', to: 'Daily.md' }]);
  expect(applyChanges(before, outside.listing)).toEqual(await walked());
  expect(linkablesIn(await index.listing()).sort()).toEqual(
    ['Daily.md', 'Inbox.md', 'New.md', 'Plan.md', 'Sketch.excalidraw'].sort(),
  );
  expect(index.linksTo(['Board.excalidraw'])).toEqual([]);
  expect(index.linksTo(['Sketch.excalidraw'])).toEqual([]);
  expect(index.resolver().link('Sketch.excalidraw', 'Inbox.md')).toBe('Sketch.excalidraw');
  await agreesWithDisk(['meeting', 'review', 'harbour', 'daily']);
  // Seen now: the same events again report nothing.
  expect(await detect('Plan.md', 'New.md', 'Sketch.excalidraw', 'Daily.md')).toBeNull();

  // A Note added to the Archive outside is not reported, and waits for the next reconcile, as at launch.
  await put({ '.archive/Old.md': 'Old harbour.' });
  expect(await detect('.archive/Old.md')).toBeNull();
  expect(await found('harbour', true)).not.toContain('.archive/Old.md');
  await index.reconcile();
  await index.settled();
  expect(await found('harbour', true)).toContain('.archive/Old.md');
  await agreesWithDisk(['meeting', 'review', 'harbour', 'daily']);
});

test('one Note changed outside reads one file and walks no folder', async () => {
  await put({ 'Plan.md': 'meeting', 'Inbox.md': '[[Plan]]', 'Work/Daily.md': 'daily' });
  let walks = 0;
  open({ walk: (hidden, path) => (walks++, readTree(notebook, hidden, path)) });
  const before = await index.reconcile();
  await index.settled();
  walks = 0;
  reads = [];

  await put({ 'Plan.md': 'review [[Daily]]' });
  const disk = { reads: [] as string[] };
  const outside = await outsideChange(['Plan.md'], disk);

  expect([...disk.reads, ...reads]).toEqual(['Plan.md']);
  expect(walks).toBe(0);
  expect(outside!.changed).toEqual(['Plan.md']);
  expect(applyChanges(before, outside!.listing)).toEqual(await walked());
  expect(await found('review')).toEqual(['Plan.md']);
  expect(index.linksTo(['Work/Daily.md'])).toEqual(['Plan.md']);
});

test('Folders added, renamed or removed outside, empty or not, change the listing as a walk finds it', async () => {
  await put({
    'Work/Plan.md': 'plan',
    'Work/Sub/Deep.md': 'deep',
    'Old/Note.md': 'note',
    'Inbox.md': '',
  });
  await mkdir(join(notebook, 'Empty'));
  open();
  let tree = await index.reconcile();
  await index.settled();

  await move(join(notebook, 'Work'), join(notebook, 'Done'));
  await mkdir(join(notebook, 'Fresh/Inner'), { recursive: true });
  await rm(join(notebook, 'Old'), { recursive: true });
  await rm(join(notebook, 'Empty'), { recursive: true });
  const outside = await outsideChange([
    'Work',
    'Done',
    'Fresh',
    'Fresh/Inner',
    'Old/Note.md',
    'Old',
    'Empty',
  ]);
  expect(outside!.moved.sort((a, b) => a.from.localeCompare(b.from))).toEqual([
    { from: 'Work/Plan.md', to: 'Done/Plan.md' },
    { from: 'Work/Sub/Deep.md', to: 'Done/Sub/Deep.md' },
  ]);
  expect(outside!.removed).toEqual(['Old/Note.md']);
  tree = applyChanges(tree, outside!.listing);
  expect(tree).toEqual(await walked());
  await agreesWithDisk(['plan', 'deep', 'note']);

  // A Folder made outside with nothing in it yet is reported too, and nothing for the same events again.
  await mkdir(join(notebook, 'Later'));
  const later = await outsideChange(['Later']);
  expect(applyChanges(tree, later!.listing)).toEqual(await walked());
  expect(await outsideChange(['Later'])).toBeNull();

  // Neuron's own save leaves the index no listing until the next walk: an empty Folder removed
  // outside meanwhile still leaves the window's listing.
  await index.created('', async () => 'Inbox.md');
  await rm(join(notebook, 'Later'), { recursive: true });
  expect((await outsideChange(['Later']))?.listing).toEqual({ removed: ['Later'], put: [] });
});

describe('a rename that changes only case (#268)', () => {
  /** An item's path before, its new name, and its path after. */
  const renames: [what: string, from: string, name: string, to: string][] = [
    ['a Folder', 'work', 'Work', 'Work'],
    ['a nested Folder', 'work/sub', 'Sub', 'work/Sub'],
    ['an empty Folder', 'empty', 'Empty', 'Empty'],
    ['a Folder with an accent', 'caf\u00e9', 'CAF\u00c9', 'CAF\u00c9'],
    ['a Folder with its accent stored the other way', 'the\u0301', 'Th\u00e9', 'Th\u00e9'],
    ['a Note', 'work/plan.md', 'Plan', 'work/Plan.md'],
    ['a Drawing', 'work/map.excalidraw', 'Map', 'work/Map.excalidraw'],
    ['a Todo', 'work/list.todo', 'List', 'work/List.todo'],
  ];
  let tree: Folder;
  beforeEach(async () => {
    await put({
      'work/plan.md': 'plan',
      'work/map.excalidraw': '{"elements":[]}',
      'work/list.todo': '{"tasks":[]}',
      'work/sub/deep.md': 'deep [[plan]]',
      'caf\u00e9/menu.md': 'menu',
      'the\u0301/leaf.md': 'leaf',
    });
    await mkdir(join(notebook, 'empty'));
    open();
    tree = await index.reconcile();
    await index.settled();
    // A Drawing's contents are known once it was opened.
    index.seen('work/map.excalidraw', '{"elements":[]}');
  });
  /** The window's listing, and the index's own, are what a walk finds, each item once. */
  const listsWhatIsThere = async () => {
    expect(tree).toEqual(await walked());
    expect(await index.listing()).toEqual(tree);
    await agreesWithDisk(['plan', 'deep', 'menu', 'leaf']);
  };

  test.each(renames)('in Neuron leaves %s listed once, and so does its undo', async (...row) => {
    const [, from, name, to] = row;
    const marks = index.ownWrites();
    const done = await rename(notebook, from, name, marks.links);
    expect(done.to).toBe(to);
    tree = applyChanges(tree, (await index.moved([done])).notebook);
    marks.end();
    // The Mac reports the item at both names, just after.
    expect(await outsideChange([from, to])).toBeNull();
    await listsWhatIsThere();

    const undone = await done.undo();
    expect(undone.to).toBe(from);
    tree = applyChanges(tree, (await index.moved([undone])).notebook);
    expect(await outsideChange([from, to])).toBeNull();
    await listsWhatIsThere();
  });

  test.each(renames)('outside Neuron leaves %s listed once', async (...row) => {
    const [, from, , to] = row;
    await move(join(notebook, from), join(notebook, to));
    const outside = await outsideChange([from, to]);
    tree = applyChanges(tree, outside!.listing);
    // What it held moved with it, so an Open note follows.
    const held = (await answers(index, [])).listing.filter((path) => `${path}/`.startsWith(to));
    expect(outside!.moved.map((moved) => moved.to).sort()).toEqual(held);
    expect(outside!.removed).toEqual([]);
    await listsWhatIsThere();
    expect(await outsideChange([from, to])).toBeNull();
  });

  test('of a Folder of online-only Notes keeps their text and Links, and reads none', async () => {
    const held = ['plan.md', 'map.excalidraw', 'list.todo', 'sub/deep.md'];
    const before = held.map((path) => `work/${path}`);
    const online = held.map((path) => `Work/${path}`);
    await outsideChange(before, { reads: [], online: before });
    const drawing = index.hashOf('work/map.excalidraw');
    expect(drawing).toBe(ONLINE_ONLY);
    await move(join(notebook, 'work'), join(notebook, 'Work'));
    reads = [];
    const disk = { reads: [] as string[], online };
    const outside = await outsideChange(['work', 'Work'], disk);

    expect([...disk.reads, ...reads]).toEqual([]);
    // As moves, so the Tabs and Neuron's own copies follow.
    expect(outside!.moved.map(({ to }) => to).sort()).toEqual([...online].sort());
    expect(outside!.removed).toEqual([]);
    tree = applyChanges(tree, outside!.listing);
    expect(linkablesIn(tree).sort()).toEqual(linkablesIn(await walked()).sort());
    expect(await found('deep')).toEqual(['Work/sub/deep.md']);
    expect(index.linksTo(['Work/plan.md'])).toEqual(['Work/sub/deep.md']);
    expect(online.map((path) => index.hashOf(path))).toEqual(online.map(() => ONLINE_ONLY));
    expect(before.map((path) => index.hashOf(path))).toEqual(before.map(() => undefined));
    expect(await outsideChange(['work', 'Work'], disk)).toBeNull();
  });

  test('of a Drawing never opened leaves it listed once', async () => {
    index.seen('work/map.excalidraw', null);
    await move(join(notebook, 'work/map.excalidraw'), join(notebook, 'work/Map.excalidraw'));
    const outside = await outsideChange(['work/map.excalidraw', 'work/Map.excalidraw']);
    tree = applyChanges(tree, outside!.listing);
    expect(outside!.removed).toEqual(['work/map.excalidraw']);
    await listsWhatIsThere();
  });

  test('of a Folder is followed when a Note in it changed just before', async () => {
    await put({ 'work/plan.md': 'plan changed' });
    await move(join(notebook, 'work'), join(notebook, 'Work'));
    const outside = await outsideChange(['work/plan.md', 'work', 'Work']);
    expect(outside).not.toBeNull();
    tree = applyChanges(tree, outside!.listing);
    await listsWhatIsThere();
  });
});

test.each(['V1.md', 'v2.md'])(
  'a Folder named as a Note is, renamed outside to %s, is listed there with what it holds',
  async (to) => {
    await put({ 'v1.md/Plan.md': 'plan' });
    open();
    const tree = await index.reconcile();
    await index.settled();
    await move(join(notebook, 'v1.md'), join(notebook, to));
    const outside = await outsideChange(['v1.md', to]);
    expect(applyChanges(tree, outside!.listing)).toEqual(await walked());
    expect(outside!.moved).toEqual([{ from: 'v1.md/Plan.md', to: `${to}/Plan.md` }]);
    await agreesWithDisk(['plan']);
  },
);

test('a Drawing never opened leaves its old place when renamed or removed outside (#268)', async () => {
  await put({ 'Map.excalidraw': '{}', 'Old.excalidraw': '{"elements":[]}', 'Plan.md': 'plan' });
  open();
  const tree = await index.reconcile();
  await index.settled();
  await move(join(notebook, 'Map.excalidraw'), join(notebook, 'Harbour.excalidraw'));
  await rm(join(notebook, 'Old.excalidraw'));
  const events = ['Map.excalidraw', 'Harbour.excalidraw', 'Old.excalidraw'];
  const outside = await outsideChange(events);
  expect(applyChanges(tree, outside!.listing)).toEqual(await walked());
  await agreesWithDisk(['plan']);
  // One that is there but cannot be read is not reported gone, nor is a path that was never listed.
  await chmod(join(notebook, 'Harbour.excalidraw'), 0o000);
  index.seen('Harbour.excalidraw', null);
  expect(await outsideChange([...events, 'Never.excalidraw'])).toBeNull();
});

/** Walks as `readTree` does, then marks the Notes at `online` online-only, as Dropbox leaves them. */
const walkWith =
  (online: string[]) =>
  async (hidden: string[], path?: string): Promise<Folder> => {
    const tree = await readTree(notebook, hidden, path);
    const mark = (folder: Folder) => {
      for (const item of folder.children)
        if ('children' in item) mark(item);
        else if (online.includes(item.path)) Object.assign(item, { online: true });
    };
    mark(tree);
    return tree;
  };

test('online-only Notes are never read, and stay listed, searched and linked as Neuron last read them', async () => {
  await put({ 'Local.md': 'harbour [[Cloud]]', 'Cloud.md': 'harbour [[Local]]' });
  const online: string[] = [];
  open({ walk: walkWith(online) });
  await index.reconcile();
  await index.settled();
  expect(await found('harbour')).toEqual(['Cloud.md', 'Local.md']);

  // Dropbox made Cloud.md online-only.
  online.push('Cloud.md');
  reads = [];
  await index.changedOutside({
    changed: [],
    removed: [],
    moved: [],
    online: ['Cloud.md'],
    folders: [],
  });
  await index.reconcile();
  await index.settled();
  expect(reads).not.toContain('Cloud.md');
  // Cloud sync took its download away, not its text: Search and its Links stand until it is back.
  expect(await found('harbour')).toEqual(['Cloud.md', 'Local.md']);
  expect(index.hashOf('Cloud.md')).toBe(ONLINE_ONLY); // so the watcher reports it once, and its deletion
  expect(index.linksTo(['Cloud.md'])).toEqual(['Local.md']);
  expect(index.linksTo(['Local.md'])).toEqual(['Cloud.md']);
  expect(linkablesIn(await index.listing())).toContain('Cloud.md');

  // A Notebook opened with it online-only never reads it either.
  index.close();
  reads = [];
  open({ walk: walkWith(online), database: join(support, 'other.db') });
  await index.reconcile();
  await index.settled();
  expect(reads).toEqual(['Local.md']); // once, for Search and Links alike
  expect(await found('harbour')).toEqual(['Local.md']); // never read here, so not searched yet
  expect(index.linksTo(['Cloud.md'])).toEqual(['Local.md']);
  expect(index.linksTo(['Local.md'])).toEqual([]); // its Links are unknown until it is downloaded
  expect(index.hashOf('Cloud.md')).toBe(ONLINE_ONLY);
  // Moved by Neuron, it stays known as online-only, and as under its new Folder.
  const move = (from: string, to: string) => ({ from, to, notes: [from], written: {} });
  await index.moved([move('Cloud.md', 'Sky/Cloud.md')]);
  expect([index.hashOf('Cloud.md'), index.hashOf('Sky/Cloud.md')]).toEqual([
    undefined,
    ONLINE_ONLY,
  ]);
  expect(index.under('Sky')).toEqual(['Sky/Cloud.md']);
  await index.moved([move('Sky/Cloud.md', 'Cloud.md')]);

  // Downloaded again: searched and linked from once more.
  online.length = 0;
  await index.reconcile();
  await index.settled();
  expect(await found('harbour')).toEqual(['Cloud.md', 'Local.md']);
  expect(index.linksTo(['Local.md'])).toEqual(['Cloud.md']);
  expect(index.hashOf('Cloud.md')).toBe(contentHash('harbour [[Local]]'));
});

test('a changed Note counts as updated only when Neuron had it and its text is different now', async () => {
  await put({ 'Plan.md': 'The plan.', 'Cloud.md': 'In the cloud.' });
  const online: string[] = [];
  open({ walk: walkWith(online) });
  await index.reconcile();
  await index.settled();
  const outside = (changes: Partial<Changes>) =>
    index.changedOutside({
      changed: [],
      removed: [],
      moved: [],
      online: [],
      folders: [],
      ...changes,
    });

  // An agent edits Plan and adds New.
  await put({ 'Plan.md': 'The plan, revised.', 'New.md': 'New.' });
  expect((await outside({ changed: ['Plan.md', 'New.md'] })).updated).toEqual(['Plan.md']);

  // Cloud sync takes Cloud's download away and brings it back as it was: nothing to say.
  online.push('Cloud.md');
  expect((await outside({ online: ['Cloud.md'] })).updated).toEqual([]);
  online.length = 0;
  const back = await outside({ changed: ['Cloud.md'] });
  expect([back.changed, back.updated]).toEqual([['Cloud.md'], []]);
  expect(index.hashOf('Cloud.md')).toBe(contentHash('In the cloud.'));

  // Taken away again, it comes back as another Mac changed it.
  online.push('Cloud.md');
  await outside({ online: ['Cloud.md'] });
  online.length = 0;
  await put({ 'Cloud.md': 'In the cloud, revised.' });
  expect((await outside({ changed: ['Cloud.md'] })).updated).toEqual(['Cloud.md']);
});

test('a save while the launch walk reads the Notebook still leaves the listing held, the save in it', async () => {
  await put({ 'Plan.md': 'The plan.', 'Inbox.md': '[[Plan]]' });
  await utimes(join(notebook, 'Plan.md'), 1, 1); // so the save gives it a new modified time
  let onWalk = () => {};
  let release = () => {};
  open({
    walk: async (hidden, path) => {
      const tree = await readTree(notebook, hidden, path);
      if (!path) {
        onWalk();
        await new Promise<void>((done) => (release = done));
      }
      return tree;
    },
  });
  const wasWalked = new Promise<void>((done) => (onWalk = done));
  const launch = index.reconcile(); // reads Plan.md before the save
  await wasWalked;
  const plan = 'The plan, typed in at launch.';
  await index.save('Plan.md', plan, writing('Plan.md', plan));
  release();
  await launch;
  await index.settled();

  expect(index.held()).toEqual(await walked()); // what main saves for the next launch
});

test('a reconcile that read the Notebook before a move does not undo it: it walks the Notebook again', async () => {
  await put({ 'Plan.md': 'The plan.', 'Inbox.md': '[[Plan]]' });
  let walked = () => {};
  let release = () => {};
  let hold = false;
  open({
    walk: async (hidden, path) => {
      const tree = await readTree(notebook, hidden, path);
      if (hold && !path) {
        walked();
        await new Promise<void>((done) => (release = done));
      }
      return tree;
    },
  });
  await index.reconcile();
  await index.settled();

  hold = true;
  const wasWalked = new Promise<void>((done) => (walked = done));
  const stale = index.reconcile(); // reads Plan.md before the rename
  await wasWalked;
  hold = false;
  const renamed = await rename(notebook, 'Plan.md', 'Goals', index);
  await index.moved([renamed]);
  reads = [];
  release();
  await stale;
  await index.settled();

  expect(reads).not.toContain('Plan.md'); // nothing from the stale walk
  expect([...index.resolver().paths].sort()).toEqual(['Goals.md', 'Inbox.md']);
  expect(index.linksTo(['Goals.md'])).toEqual(['Inbox.md']);
  expect(await found('plan')).toEqual(['Goals.md']);
  await agreesWithDisk(['plan', 'goals']);
});

test('overlapping reconciles run one at a time, and one that finds the same files does nothing more', async () => {
  await put({ 'a.md': '[[b]] harbour', 'b.md': 'harbour', 'W/c.md': '[[a]]' });
  open();
  await index.reconcile();
  await index.settled();
  const once = reads.length;
  index.close();

  reads = [];
  open({ database: join(support, 'other.db') });
  await Promise.all([index.reconcile(), index.reconcile(), index.reconcile()]);
  await index.settled();
  expect(reads.length).toBe(once);
  expect(index.linksTo(['a.md'])).toEqual(['W/c.md']);
  expect(await found('harbour')).toEqual(['a.md', 'b.md']);

  // Files that changed since are brought in line.
  await put({ 'b.md': '[[a]] harbour' });
  await index.reconcile();
  await index.settled();
  expect(index.linksTo(['a.md'])).toEqual(['W/c.md', 'b.md']);
});

test('settled waits for a reconcile still walking the Notebook', async () => {
  await put({ 'Plan.md': 'The harbour plan.', 'Inbox.md': '[[Plan]]' });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  open({
    walk: async (hidden, path) => {
      if (!path) await held;
      return readTree(notebook, hidden, path);
    },
  });
  void index.reconcile();
  let settled = false;
  const settling = index.settled().then(() => (settled = true));
  await new Promise((done) => setTimeout(done, 20));
  expect(settled).toBe(false);
  release();
  await settling;
  expect(index.linksTo(['Plan.md'])).toEqual(['Inbox.md']);
  expect(await found('harbour')).toEqual(['Plan.md']);
});

test('a Note that cannot be read is listed but neither searched nor linked from', async () => {
  await put({ 'Open.md': 'harbour [[Locked]]', 'Locked.md': 'harbour [[Open]]' });
  await chmod(join(notebook, 'Locked.md'), 0o000);
  try {
    open();
    await index.reconcile();
    await index.settled();
    expect(await found('harbour')).toEqual(['Open.md']);
    expect(index.linksTo(['Open.md'])).toEqual([]);
    expect(index.linksTo(['Locked.md'])).toEqual(['Open.md']);
    expect(linkablesIn(await index.listing()).sort()).toEqual(['Locked.md', 'Open.md']);
  } finally {
    await chmod(join(notebook, 'Locked.md'), 0o644);
  }
});

test('a Note reported changed or gone but still on disk is searched and linked from as it reads now, or neither when it cannot be read', async () => {
  await put({
    'Open.md': 'harbour [[Other]]',
    'Other.md': 'harbour [[Open]]',
    'Locked.md': 'harbour [[Other]]',
    'Shut.md': 'harbour [[Open]]',
  });
  open();
  await index.reconcile();
  await index.settled();
  await chmod(join(notebook, 'Locked.md'), 0o000);
  await chmod(join(notebook, 'Shut.md'), 0o000);
  try {
    const none = { changed: [], removed: [], moved: [], online: [], folders: [] };
    // A watcher's false alarm, and two Notes locked since: each still on disk.
    await index.changedOutside({
      ...none,
      removed: ['Open.md', 'Shut.md'],
      changed: ['Locked.md'],
    });
    expect(await found('harbour')).toEqual(['Open.md', 'Other.md']);
    expect(index.linksTo(['Other.md'])).toEqual(['Open.md']);
    await agreesWithDisk(['harbour']);
  } finally {
    await chmod(join(notebook, 'Locked.md'), 0o644);
    await chmod(join(notebook, 'Shut.md'), 0o644);
  }
});

test('what Neuron writes after a reconcile’s walk, before its pass reaches Search, is not undone by the pass', async () => {
  await put({ 'Plan.md': 'meeting', 'Inbox.md': '[[Plan]]' });
  await utimes(join(notebook, 'Plan.md'), new Date(2026, 0, 1), new Date(2026, 0, 1)); // the walk's time, older than the save's
  open();
  const plan = 'review the meeting';
  const created = 'review [[Plan]]';
  let saved: number | false = false;
  // `before` runs once the walk is done, before the pass syncs Search with it.
  await index.reconcile(undefined, async () => {
    saved = await index.save('Plan.md', plan, writing('Plan.md', plan, 'meeting'));
    await index.created(created, async () => (await put({ 'New.md': created }), 'New.md'));
  });
  await index.settled();
  expect(await found('review')).toEqual(['New.md', 'Plan.md']);
  // Kept at the save's time, not the walk's, so the change detector does not read the Note again.
  expect(index.seenModified('Plan.md')).toBe(saved);
  detectorReads = [];
  expect(await detect('Plan.md')).toBeNull();
  expect(detectorReads).not.toContain('Plan.md');
});

test('a save while a reconcile reads the Note is not undone by the reconcile’s older read', async () => {
  await put({ 'a.md': 'old [[b]]', 'b.md': '' });
  let hold = true;
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let holding = 0;
  open({
    read: async (path) => {
      const text = await readFile(join(notebook, path), 'utf8');
      if (path === 'a.md' && hold) {
        holding++;
        await held;
      }
      return text;
    },
  });
  await index.reconcile();
  // The one read of the pass holds the old text.
  while (holding < 1) await new Promise((done) => setTimeout(done, 1));
  hold = false;
  expect(
    await index.save('a.md', 'new, no links', writing('a.md', 'new, no links', 'old [[b]]')),
  ).toEqual(expect.any(Number)); // written, at its modified time
  release();
  await index.settled();

  expect(index.linksTo(['b.md'])).toEqual([]);
  expect(await found('old')).toEqual([]);
  expect(await found('new')).toEqual(['a.md']);
});

test('a rename while a reconcile reads the Note leaves it at its new path, and nothing at its old one', async () => {
  await put({ 'a.md': 'harbour [[b]]', 'b.md': '' });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let holding = 0;
  open({
    read: async (path) => {
      const text = await readFile(join(notebook, path), 'utf8');
      if (path === 'a.md') {
        holding++;
        await held;
      }
      return text;
    },
  });
  await index.reconcile();
  // The one read of the pass holds a.md's text.
  while (holding < 1) await new Promise((done) => setTimeout(done, 1));
  await move(join(notebook, 'a.md'), join(notebook, 'z.md'));
  await index.moved([{ from: 'a.md', to: 'z.md', notes: ['a.md'], written: {} }]);
  release();
  await index.settled();

  expect(index.linksTo(['b.md'])).toEqual(['z.md']);
  expect(await found('harbour')).toEqual(['z.md']);
  await agreesWithDisk(['harbour']);
});

test('a Notebook opened again over its Search database drops Notes gone since and picks up changed ones', async () => {
  await put({ 'Gone.md': 'budget [[Kept]]', 'Kept.md': 'budget', 'Changed.md': 'budget' });
  await utimes(join(notebook, 'Changed.md'), new Date('2026-01-01'), new Date('2026-01-01'));
  open();
  await index.reconcile();
  await index.settled();
  index.close();

  await rm(join(notebook, 'Gone.md'));
  await put({ 'Changed.md': 'sketch [[Kept]]' });
  await utimes(join(notebook, 'Changed.md'), new Date('2026-02-01'), new Date('2026-02-01'));
  open();
  await index.reconcile();
  await index.settled();
  expect(await found('budget')).toEqual(['Kept.md']);
  expect(await found('sketch')).toEqual(['Changed.md']);
  expect(index.linksTo(['Kept.md'])).toEqual(['Changed.md']);
  await agreesWithDisk(['budget', 'sketch']);
});

test('a first reconcile that read the Notebook before a move still brings the indexes in line, from a fresh walk', async () => {
  await put({ 'Plan.md': 'The plan. [[Inbox]]', 'Inbox.md': '' });
  let walked = () => {};
  let release = () => {};
  let hold = true;
  open({
    walk: async (hidden, path) => {
      const tree = await readTree(notebook, hidden, path);
      if (hold && !path) {
        walked();
        await new Promise<void>((done) => (release = done));
      }
      return tree;
    },
  });
  const wasWalked = new Promise<void>((done) => (walked = done));
  const first = index.reconcile(); // at launch, reads Plan.md before the rename
  await wasWalked;
  hold = false;
  await move(join(notebook, 'Plan.md'), join(notebook, 'Goals.md'));
  await index.moved([{ from: 'Plan.md', to: 'Goals.md', notes: ['Plan.md'], written: {} }]);
  release();
  await first;
  await index.settled();

  expect(index.linksTo(['Inbox.md'])).toEqual(['Goals.md']);
  expect(await found('plan')).toEqual(['Goals.md']);
  await agreesWithDisk(['plan', 'goals']);
});

test('a first open reads each Note exactly once, for Search and Links alike', async () => {
  await put({
    'Plan.md': '---\nbookmark: true\n---\nharbour #boats',
    'Inbox.md': '[[Plan]] [[Board.excalidraw]]',
    'Work/Daily.md': '[[Inbox]] harbour',
    'Board.excalidraw': '{}',
    '.archive/Old.md': '[[Plan]] harbour',
  });
  open();
  await index.reconcile();
  await index.settled();

  expect(reads.toSorted()).toEqual(['.archive/Old.md', 'Inbox.md', 'Plan.md', 'Work/Daily.md']);
  expect(index.linksTo(['Plan.md'])).toEqual(['Inbox.md']);
  expect(index.linksTo(['Inbox.md'])).toEqual(['Work/Daily.md']);
  expect(index.linksTo(['Board.excalidraw'])).toEqual(['Inbox.md']);
  expect(index.bookmarks()).toEqual(['Plan.md']);
  expect(await found('harbour')).toEqual(['Plan.md', 'Work/Daily.md']);
});

test('a Notebook opened again reads no Note when none changed, one when one did, and answers Links without reading', async () => {
  await put({
    'Plan.md': 'The plan.',
    'Inbox.md': '[[Plan]] and [plan](Plan.md)',
    'Work/Daily.md': '[[Plan#Goal]] [[Inbox]]',
    'Changed.md': 'nothing yet',
    'Board.excalidraw': '{}',
  });
  await utimes(join(notebook, 'Changed.md'), new Date('2026-01-01'), new Date('2026-01-01'));
  open();
  await index.reconcile();
  await index.settled();
  index.close();

  reads = [];
  open();
  await index.reconcile();
  await index.settled();
  expect(reads).toEqual([]);
  expect(index.linksTo(['Plan.md']).sort()).toEqual(['Inbox.md', 'Work/Daily.md']);
  expect(index.linksTo(['Inbox.md'])).toEqual(['Work/Daily.md']);
  expect(index.linksTo(['Board.excalidraw'])).toEqual([]);
  index.close();

  await put({ 'Changed.md': '[[Board.excalidraw]] [[Plan]]' });
  reads = [];
  open();
  await index.reconcile();
  await index.settled();
  expect(reads).toEqual(['Changed.md']);
  expect(index.linksTo(['Plan.md']).sort()).toEqual(['Changed.md', 'Inbox.md', 'Work/Daily.md']);
  expect(index.linksTo(['Board.excalidraw'])).toEqual(['Changed.md']);

  // The same within a session: a reconcile reads only the Note changed since the last.
  await put({ 'Inbox.md': 'no links now' });
  reads = [];
  await index.reconcile();
  await index.settled();
  expect(reads).toEqual(['Inbox.md']);
  expect(index.linksTo(['Plan.md']).sort()).toEqual(['Changed.md', 'Work/Daily.md']);
  await agreesWithDisk(['plan']);
});

test('a Search database stored with another schema is rebuilt from the Notes', async () => {
  await put({ 'Plan.md': 'harbour', 'Inbox.md': '[[Plan]] harbour' });
  // An index as an older Neuron left it, up to date with the files but storing no Links.
  const old = new DatabaseSync(join(support, 'search.db'));
  old.exec(`
    CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, modified REAL NOT NULL, hash TEXT NOT NULL, bookmark INTEGER NOT NULL DEFAULT 0);
    PRAGMA user_version = 5;
  `);
  const row = old.prepare('INSERT INTO files (path, modified, hash) VALUES (?, ?, ?)');
  for (const path of ['Plan.md', 'Inbox.md'])
    row.run(path, (await stat(join(notebook, path))).mtimeMs, '');
  old.close();

  open();
  await index.reconcile();
  await index.settled();
  expect(reads.toSorted()).toEqual(['Inbox.md', 'Plan.md']);
  expect(index.linksTo(['Plan.md'])).toEqual(['Inbox.md']);
  expect(await found('harbour')).toEqual(['Inbox.md', 'Plan.md']);
});

test('a rename straight after launch, before the Links are in, still rewrites every Link (#177)', async () => {
  await put({
    'Plan.md': 'The plan.',
    'Hub.md': 'See [[Plan]] and [[Plan#Goal]]',
    'Other.md': '[[Plan|the plan]] and [the plan](Plan.md)',
  });
  open();
  void index.reconcile(); // the launch's rescan, still walking
  const renamed = await rename(notebook, 'Plan.md', 'Roadmap', index);
  await index.moved([renamed]);
  expect(await readFile(join(notebook, 'Hub.md'), 'utf8')).toBe(
    'See [[Roadmap]] and [[Roadmap#Goal]]',
  );
  expect(await readFile(join(notebook, 'Other.md'), 'utf8')).toBe(
    '[[Roadmap|the plan]] and [the plan](Roadmap.md)',
  );
  await index.settled();
  expect(index.linksTo(['Roadmap.md']).sort()).toEqual(['Hub.md', 'Other.md']);

  // A reconcile whose window no longer wants it brings nothing in: the rename starts its own.
  index.close();
  open({ database: join(support, 'unwanted.db') });
  void index.reconcile(() => false);
  const away = await rename(notebook, 'Roadmap.md', 'Goals', index);
  await index.moved([away]);
  expect(await readFile(join(notebook, 'Hub.md'), 'utf8')).toBe('See [[Goals]] and [[Goals#Goal]]');
  const roadmap = await rename(notebook, 'Goals.md', 'Roadmap', index);
  await index.moved([roadmap]);

  // Before any reconcile at all, the rename brings the Links in itself.
  index.close();
  open({ database: join(support, 'other.db') });
  const back = await rename(notebook, 'Roadmap.md', 'Plan', index);
  await index.moved([back]);
  expect(await readFile(join(notebook, 'Hub.md'), 'utf8')).toBe('See [[Plan]] and [[Plan#Goal]]');
  await agreesWithDisk(['plan']);
});

test('the index loads the Settings once, not for each Search or listing', async () => {
  await put({ 'Plan.md': 'The harbour plan.', '.archive/Old.md': 'An old harbour.' });
  let loads = 0;
  open({
    settings: async () => {
      loads++;
      return DEFAULTS;
    },
  });
  await index.reconcile();
  await index.settled();
  await found('harbour');
  await found('harbour', true);
  await index.created('The harbour plan, changed.', async () => 'Plan.md');
  await index.listing();
  await index.moved([]);

  expect(loads).toBe(1);
});

test('a Settings change that keeps the Special folders reads nothing and keeps the listing', async () => {
  await put({ 'Plan.md': 'The harbour plan.', 'Inbox.md': 'See [[Plan]].' });
  open();
  await index.reconcile();
  await index.settled();
  const listing = await index.listing();
  reads = [];

  const next: Settings = { ...DEFAULTS, zoom: 150, pinTabs: !DEFAULTS.pinTabs };
  expect(index.settingsChanged(next)).toBe(false);
  expect(await index.listing()).toBe(listing);
  expect(await found('harbour')).toEqual(['Plan.md']);
  expect(reads).toEqual([]);
});

test('renaming a Special folder takes the new one out of the listing, Search and Links, and brings the old one back', async () => {
  await put({
    'Inbox.md': 'See [[Kept]] and [[Box]].',
    'Attic/Kept.md': 'A kept harbour.',
    'Shelf/Box.md': 'A boxed harbour.',
  });
  open({ settings: async () => ({ ...DEFAULTS, archiveFolder: 'Attic' }) });
  await index.reconcile();
  await index.settled();
  expect(linkablesIn(await index.listing()).sort()).toEqual(['Inbox.md', 'Shelf/Box.md']);

  expect(index.settingsChanged({ ...DEFAULTS, archiveFolder: 'Shelf' })).toBe(true);
  expect(linkablesIn(await index.listing()).sort()).toEqual(['Attic/Kept.md', 'Inbox.md']);
  await index.reconcile();
  await index.settled();

  expect(await found('harbour')).toEqual(['Attic/Kept.md']);
  expect(await found('harbour', true)).toEqual(['Shelf/Box.md']);
  expect(index.linksTo(['Attic/Kept.md'])).toEqual(['Inbox.md']);
  expect(index.linksTo(['Shelf/Box.md'])).toEqual([]);
});

test('the Special folders the index answers are the ones it lists by: loaded once, then as told, whatever the file says meanwhile', async () => {
  let file = { ...DEFAULTS, archiveFolder: 'Attic' };
  let loads = 0;
  open({ settings: async () => (loads++, file) });
  expect((await index.specials()).archiveFolder).toBe('Attic');
  // Edited by hand: until main is told, the index still lists by the old name, and answers it.
  file = { ...DEFAULTS, archiveFolder: 'Shelf' };
  expect((await index.specials()).archiveFolder).toBe('Attic');
  index.settingsChanged(file);
  expect(await index.specials()).toEqual({
    attachmentFolder: DEFAULTS.attachmentFolder,
    archiveFolder: 'Shelf',
    trashFolder: DEFAULTS.trashFolder,
  });
  expect(loads).toBe(1);
});

test('a reconcile that walked with the old Special folders walks again once one is renamed', async () => {
  await put({
    'Inbox.md': 'See [[Kept]] and [[Box]].',
    'Attic/Kept.md': 'A kept harbour.',
    'Shelf/Box.md': 'A boxed harbour.',
  });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let first = true;
  open({
    settings: async () => ({ ...DEFAULTS, archiveFolder: 'Attic' }),
    walk: async (hidden, path) => {
      const tree = await readTree(notebook, hidden, path);
      if (!path && first) {
        first = false;
        await held;
      }
      return tree;
    },
  });
  void index.reconcile();
  await new Promise((done) => setTimeout(done, 20));
  index.settingsChanged({ ...DEFAULTS, archiveFolder: 'Shelf' });
  release();
  await index.settled();

  expect(await found('harbour')).toEqual(['Attic/Kept.md']);
  expect(await found('harbour', true)).toEqual(['Shelf/Box.md']);
  expect(index.linksTo(['Attic/Kept.md'])).toEqual(['Inbox.md']);
  expect(index.linksTo(['Shelf/Box.md'])).toEqual([]);
  expect(linkablesIn(await index.listing()).sort()).toEqual(['Attic/Kept.md', 'Inbox.md']);
});

test('a Note created after a reconcile’s walk, before its pass takes in the Links, still links and resolves', async () => {
  await put({ 'Inbox.md': '[[New]]' });
  open();
  const created = 'review [[Inbox]]';
  // `before` runs once the walk is done, before the pass builds the Link index from it.
  await index.reconcile(undefined, async () => {
    await index.created(created, async () => (await put({ 'New.md': created }), 'New.md'));
  });
  await index.settled();
  expect(index.resolver().paths).toContain('New.md');
  expect(index.linksTo(['New.md'])).toEqual(['Inbox.md']);
  expect(index.linksTo(['Inbox.md'])).toEqual(['New.md']);
  await agreesWithDisk(['review']);
});

test('a Note or Folder removed outside after a reconcile’s walk, before its pass takes in the Links, stays gone', async () => {
  await put({
    'Inbox.md': '[[Old]] [[Deep]]',
    'Old.md': 'harbour [[Inbox]]',
    'W/Deep.md': '[[Inbox]]',
  });
  open();
  await index.reconcile(undefined, async () => {
    await rm(join(notebook, 'Old.md'));
    await rm(join(notebook, 'W'), { recursive: true });
    await index.changedOutside({
      changed: [],
      moved: [],
      online: [],
      removed: ['Old.md', 'W/Deep.md'],
      folders: ['W'],
    });
  });
  await index.settled();
  expect(index.resolver().paths).toEqual(['Inbox.md']);
  expect(index.linksTo(['Inbox.md'])).toEqual([]);
  await agreesWithDisk(['harbour']);
});

test('the Scheduled tasks say whether they are all: not before the files are read, and then every window is told', async () => {
  await put({ 'Moving.todo': todoFile(['Book the van'], {}, '2026-12-28'), 'Plan.md': 'Plan.' });
  const told: boolean[] = [];
  const answers: Promise<unknown>[] = [];
  open({
    searchChanged: () =>
      void answers.push(index.scheduled().then(({ complete }) => told.push(complete))),
  });
  expect(await index.scheduled()).toEqual({ tasks: {}, complete: false });
  await index.reconcile();
  await index.settled();
  await Promise.all(answers);
  expect(told.at(-1)).toBe(true);
  expect(await index.scheduled()).toEqual({
    tasks: { 'Moving.todo': [{ id: 't0', title: 'Book the van', due: '2026-12-28' }] },
    complete: true,
  });
});

test('an online-only Todo new to the index gives its Scheduled tasks from its kept copy, and without one they are not all', async () => {
  await put({
    'Kept.todo': todoFile(['Changed since'], {}, '2026-12-29'),
    'Never.todo': todoFile(['Unknown'], {}, '2026-12-30'),
  });
  const online = ['Kept.todo', 'Never.todo'];
  const copy = { modified: 1, text: todoFile(['As kept'], {}, '2026-12-28') };
  const kept = (path: string) => (path === 'Kept.todo' ? copy : undefined);
  open({ walk: walkWith(online), kept });
  await index.reconcile();
  await index.settled();
  expect(reads).toEqual([]);
  expect(await index.scheduled()).toEqual({
    tasks: { 'Kept.todo': [{ id: 't0', title: 'As kept', due: '2026-12-28' }] },
    complete: false,
  });

  // Their downloads arrive.
  online.length = 0;
  await index.reconcile();
  await index.settled();
  expect(await index.scheduled()).toEqual({
    tasks: {
      'Kept.todo': [{ id: 't0', title: 'Changed since', due: '2026-12-29' }],
      'Never.todo': [{ id: 't0', title: 'Unknown', due: '2026-12-30' }],
    },
    complete: true,
  });
});
