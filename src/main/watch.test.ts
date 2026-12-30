import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { autosave, drawingChanges } from '../renderer/autosave';
import { textHash } from '../shared/hash';
import { drawingDiskChanged, leftJsonChanged } from '../renderer/outside';
import { readJson, writeConflictedCopy, writeJson } from './notebook';
import { changeDetector, contentHash, ONLINE_ONLY, type Changes } from './watch';

// The Notebook on disk, and the contents Neuron last saw (what the Search index holds).
let files: Map<string, string>;
let known: Map<string, string>;
let reports: Changes[];
let detector: ReturnType<typeof changeDetector>;
// Neuron's own actions: how many began, the one under way (ended when it settles), and what a read does besides.
let begun: number;
let action: Promise<void> | null;
let onRead: ((path: string) => void) | undefined;
/** The names on disk of what other names open, as on a disk that ignores case. */
let otherCases: Map<string, string>;

beforeEach(() => {
  files = new Map();
  known = new Map();
  reports = [];
  begun = 0;
  action = null;
  onRead = undefined;
  otherCases = new Map();
  detector = changeDetector(
    {
      read: async (path) => {
        const text = files.get(path) ?? null;
        onRead?.(path);
        return text;
      },
      // A Folder exists while a file is in it.
      linkablesUnder: async (dir) => {
        const inside = [...files.keys()].filter((p) => p.startsWith(`${dir}/`));
        return inside.length ? inside.filter((p) => p.endsWith('.md')) : null;
      },
      online: async () => new Set(),
      otherCaseOf: async (path) => otherCases.get(path) ?? null,
    },
    {
      hashOf: (path) => known.get(path),
      writing: () => [],
      under: (dir) => [...known.keys()].filter((p) => p.startsWith(`${dir}/`)),
      ownBegun: () => begun,
      ownDone: () => action ?? Promise.resolve(),
    },
    async (changes) => {
      reports.push(changes);
    },
  );
});

/** A Note on disk that Neuron has already seen. */
function seen(path: string, text: string) {
  files.set(path, text);
  known.set(path, contentHash(text));
}

/** Plays a recorded fs.watch sequence, then lets the detector look. */
async function play(...events: string[]) {
  for (const path of events) detector.event(path);
  await detector.flush();
}

/** Begins an action of Neuron's own; the returned function ends it. */
function ownAction() {
  begun++;
  let end!: () => void;
  action = new Promise((resolve) => (end = resolve));
  return () => {
    action = null;
    end();
  };
}

/** Neuron moves the Note at `from` to `to` on disk, as an action of its own does before the index is told. */
function moveOnDisk(from: string, to: string) {
  files.set(to, files.get(from)!);
  files.delete(from);
}

/** The index takes in Neuron's own move. */
function moveKnown(from: string, to: string) {
  known.set(to, known.get(from)!);
  known.delete(from);
}

const none: Changes = { changed: [], removed: [], moved: [], online: [], folders: [] };

test('repeated events with no change in contents report nothing', async () => {
  seen('a.md', 'one');
  await play('a.md', 'a.md', 'a.md', 'a.md');
  expect(reports).toEqual([]);
});

test('a change fired several times is one change', async () => {
  seen('a.md', 'one');
  files.set('a.md', 'two');
  await play('a.md', 'a.md', 'a.md');
  expect(reports).toEqual([{ ...none, changed: ['a.md'] }]);
});

test.each([
  ['while the look reads', 0],
  ['after it', 40],
])('a Note moved just after a save is a move, its new path heard of %s', async (_when, late) => {
  seen('a.md', 'one');
  // The save's event is looked at with the file already moved, and the move's own events are still to come.
  moveOnDisk('a.md', 'Home/a.md');
  onRead = () => {
    onRead = undefined;
    const heard = () => ['a.md', 'Home/a.md'].forEach((path) => detector.event(path));
    if (late) setTimeout(heard, late);
    else heard();
  };
  await play('a.md');
  await new Promise((resolve) => setTimeout(resolve, 250)); // what a second look would say
  expect(reports).toEqual([{ ...none, moved: [{ from: 'a.md', to: 'Home/a.md' }] }]);
});

test("Dropbox's swapped-in file is a change to the same Note", async () => {
  seen('Projects/a.md', 'one');
  files.set('Projects/a.md', 'two');
  // Dropbox writes into its cache, then renames over the Note: both arrive as `rename`.
  await play('.dropbox.cache/2026-12-06/a (deleted 1).md', 'Projects/a.md', 'Projects/a.md');
  expect(reports).toEqual([{ ...none, changed: ['Projects/a.md'] }]);
});

test("Neuron's own save, already in the index, is not an outside change", async () => {
  seen('a.md', 'saved by Neuron');
  await play('.a.md.saving', 'a.md', '.a.md.saving', 'a.md');
  expect(reports).toEqual([]);
});

test("files Neuron's own action is moving are looked at only once it has ended, and the index knows them", async () => {
  seen('a.md', 'one');
  const end = ownAction();
  moveOnDisk('a.md', 'b.md');
  const looked = play('a.md', 'b.md');
  await new Promise((resolve) => setTimeout(resolve, 10));
  moveKnown('a.md', 'b.md');
  end();
  await looked;
  expect(reports).toEqual([]);
});

test("a look that one of Neuron's own actions ran into looks again once it has ended", async () => {
  seen('b.md', 'one'); // moved by Neuron's last action, which has ended
  onRead = (path) => {
    if (path !== 'b.md' || begun) return;
    // Its undo begins as the detector reads, and moves the Note back.
    const end = ownAction();
    moveOnDisk('b.md', 'a.md');
    setTimeout(() => {
      moveKnown('b.md', 'a.md');
      end();
    }, 10);
  };
  await play('b.md', 'a.md');
  expect(reports).toEqual([]);
});

test('a new Note is a change', async () => {
  files.set('b.md', 'new');
  await play('b.md');
  expect(reports).toEqual([{ ...none, changed: ['b.md'] }]);
});

test('a Note that disappears is removed', async () => {
  seen('a.md', 'one');
  files.delete('a.md');
  await play('a.md', 'a.md');
  expect(reports).toEqual([{ ...none, removed: ['a.md'] }]);
});

test('identical contents appearing as the old file disappears is a move', async () => {
  seen('a.md', 'one');
  seen('c.md', 'one'); // another Note with the same text stays put
  files.delete('a.md');
  files.set('Archive/b.md', 'one');
  await play('a.md', 'Archive/b.md');
  expect(reports).toEqual([{ ...none, moved: [{ from: 'a.md', to: 'Archive/b.md' }] }]);
});

test('a rename that also changes the text is a removal and a new Note', async () => {
  seen('a.md', 'one');
  files.delete('a.md');
  files.set('b.md', 'one, edited');
  await play('a.md', 'b.md');
  expect(reports).toEqual([{ ...none, changed: ['b.md'], removed: ['a.md'] }]);
});

test('a Folder renamed outside moves every Note in it', async () => {
  seen('Old/x.md', 'x');
  seen('Old/Deep/y.md', 'y');
  for (const p of ['Old/x.md', 'Old/Deep/y.md']) files.delete(p);
  files.set('New/x.md', 'x');
  files.set('New/Deep/y.md', 'y');
  await play('Old', 'New');
  expect(reports).toEqual([
    {
      ...none,
      folders: ['Old', 'New'],
      moved: [
        { from: 'Old/x.md', to: 'New/x.md' },
        { from: 'Old/Deep/y.md', to: 'New/Deep/y.md' },
      ],
    },
  ]);
});

test('a name that opens an item only in another case is gone, and the item is looked at under its own name', async () => {
  // Work was work: both names had an event, or only the old one.
  for (const events of [['work', 'Work'], ['work']]) {
    reports.length = 0;
    known.clear();
    known.set('work/a.md', contentHash('one'));
    files.set('Work/a.md', 'one');
    otherCases.set('work', 'Work');
    await play(...events);
    expect(reports).toEqual([
      { ...none, moved: [{ from: 'work/a.md', to: 'Work/a.md' }], folders: ['work', 'Work'] },
    ]);
  }

  // Another program replaced Plan.md through the name PLAN.md: the disk keeps the old name.
  reports.length = 0;
  seen('Plan.md', 'before');
  files.set('Plan.md', 'after');
  otherCases.set('PLAN.md', 'Plan.md');
  await play('PLAN.md');
  expect(reports).toEqual([{ ...none, changed: ['Plan.md'] }]);
});

test('a Folder that appears or disappears outside is reported, empty or not; one already so is not', async () => {
  files.set('Fresh/.keep', '');
  seen('Gone/x.md', 'x');
  files.delete('Gone/x.md');
  await play('Fresh', 'Gone');
  expect(reports).toEqual([{ ...none, removed: ['Gone/x.md'], folders: ['Fresh', 'Gone'] }]);
  // As main has it after: Gone/x.md forgotten, and a Note seen in Fresh.
  known.delete('Gone/x.md');
  seen('Fresh/a.md', 'a');
  await play('Fresh', 'Gone', 'photo.png');
  expect(reports).toHaveLength(1);
});

test('the report carries the text of each changed Note as read, so nothing reads it again', async () => {
  let given: ReadonlyMap<string, string> | undefined;
  detector = changeDetector(
    {
      read: async (path) => files.get(path) ?? null,
      linkablesUnder: async () => null,
      online: async () => new Set(),
      otherCaseOf: async () => null,
    },
    { hashOf: (path) => known.get(path), writing: () => [], under: () => [] },
    async (_, texts) => void (given = texts),
  );
  seen('a.md', 'one');
  seen('gone.md', 'two');
  files.set('a.md', 'one, edited');
  files.set('new.md', 'new');
  await play('a.md', 'new.md', 'gone.md');
  expect(given).toEqual(
    new Map([
      ['a.md', 'one, edited'],
      ['new.md', 'new'],
    ]),
  );
});

test('a Drawing is changed, moved and removed as a Note is', async () => {
  seen('Plan.excalidraw', '{"elements":[]}');
  seen('Old.excalidraw', '{"elements":[1]}');
  files.set('Plan.excalidraw', '{"elements":[2]}');
  files.delete('Old.excalidraw');
  files.set('Projects/Old.excalidraw', '{"elements":[1]}');
  await play('Plan.excalidraw', 'Old.excalidraw', 'Projects/Old.excalidraw', 'Plan.png');
  expect(reports).toEqual([
    {
      ...none,
      changed: ['Plan.excalidraw'],
      moved: [{ from: 'Old.excalidraw', to: 'Projects/Old.excalidraw' }],
    },
  ]);
});

test("Neuron's own Settings, Theme and state files are never looked at", async () => {
  const read: string[] = [];
  detector = changeDetector(
    {
      read: async (path) => (read.push(path), files.get(path) ?? null),
      linkablesUnder: async () => null,
      online: async () => new Set(),
      otherCaseOf: async () => null,
    },
    { hashOf: (path) => known.get(path), writing: () => [], under: () => [] },
    async (changes) => void reports.push(changes),
  );
  files.set('.neuron/settings.json', '{"zoom":120}');
  files.set('.neuron/themes/Paper.json', '{}');
  await play('.neuron/settings.json', '.neuron/settings.json.tmp', '.neuron/themes/Paper.json');
  files.set('.neuron/settings.json', '{"zoom":130}');
  await play('.neuron/settings.json', '.neuron');
  expect(reports).toEqual([]);
  expect(read).toEqual([]);
});

test('Notes in other dot folders are never looked at', async () => {
  files.set('.trash/a.md', 'x');
  files.set('.git/HEAD', 'x');
  await play('.trash/a.md', '.git/HEAD', '.git');
  expect(reports).toEqual([]);
});

test('a Note that goes or appears online-only is reported without being read; deleted, it is removed; downloaded again, it is changed', async () => {
  const read: string[] = [];
  const online = new Set<string>();
  files.set('Projects/new.md', 'x');
  seen('a.md', 'one');
  detector = changeDetector(
    {
      read: async (path) => (read.push(path), files.get(path) ?? null),
      linkablesUnder: async (dir) => {
        const inside = [...files.keys()].filter((p) => p.startsWith(`${dir}/`));
        return inside.length ? inside : null;
      },
      online: async (paths) => new Set(paths.filter((p) => online.has(p))),
      otherCaseOf: async () => null,
    },
    // Neuron lists Projects already: only what is in it changed.
    {
      hashOf: (path) => known.get(path),
      writing: () => [],
      under: () => [],
      folder: (path) => path === 'Projects',
    },
    async (changes) => {
      reports.push(changes);
      for (const path of changes.online) known.set(path, ONLINE_ONLY); // the index knows it as online-only until it is read again
    },
  );
  online.add('a.md');
  online.add('Projects/new.md');
  await play('a.md', 'Projects');
  await play('a.md', 'Projects/new.md');
  expect(read).toEqual([]);
  expect(reports).toEqual([{ ...none, online: ['a.md', 'Projects/new.md'] }]);

  files.delete('Projects/new.md');
  online.delete('Projects/new.md');
  await play('Projects/new.md');
  expect(reports[1]).toEqual({ ...none, removed: ['Projects/new.md'] });

  online.clear();
  await play('a.md');
  expect(reports[2]).toEqual({ ...none, changed: ['a.md'] });
});

describe('an Open drawing changed outside, on a temp Notebook', () => {
  let notebook: string;
  let saver: ReturnType<typeof autosave>;
  let changed: ReturnType<typeof drawingChanges>;
  const blank = { viewBackgroundColor: '#fff', gridSize: 20, gridStep: 5, gridModeEnabled: false };
  const plan = 'Plan.excalidraw';
  const file = () => join(notebook, plan);

  beforeEach(async () => {
    notebook = await mkdtemp(join(tmpdir(), 'neuron-watch-'));
    await writeFile(file(), '{"elements":[]}');
    // What main knows: the Drawing as the board read it.
    known.set(plan, contentHash(await readJson(notebook, plan)));
    detector = changeDetector(
      {
        read: (path) => readFile(join(notebook, path), 'utf8').catch(() => null),
        linkablesUnder: async () => null,
        online: async () => new Set(),
        otherCaseOf: async () => null,
      },
      { hashOf: (path) => known.get(path), writing: () => [], under: () => [] },
      async (changes) => {
        reports.push(changes);
      },
    );
    saver = autosave(
      // As the renderer saves: the text last read or written goes as its hash.
      async (path, text, expected) =>
        (await writeJson(
          notebook,
          path,
          text,
          expected === undefined ? undefined : await textHash(expected),
        )) !== false,
      () => {},
      () => {},
    );
    changed = drawingChanges(saver, plan);
    changed.read(await readJson(notebook, plan));
    changed(1, blank, () => 'never'); // the scene as opened
  });
  afterEach(() => rm(notebook, { recursive: true, force: true }));

  test('with nothing unsaved it reloads, and the file is left as written', async () => {
    await writeFile(file(), '{"elements":["theirs"]}');
    await play(plan);
    expect(reports).toEqual([{ ...none, changed: [plan] }]);
    const disk = await readJson(notebook, plan);
    expect(drawingDiskChanged(saver, plan, disk, false)).toBe('reload');
    changed.read(disk);
    changed(2, blank, () => 'never'); // the reloaded scene is the new baseline
    await saver.save();
    expect(await readJson(notebook, plan)).toBe('{"elements":["theirs"]}');
    expect(drawingDiskChanged(saver, plan, disk, false)).toBeNull();
  });

  test('unsaved changes, or a stroke in progress, are kept as a Conflicted copy and never written over theirs', async () => {
    changed(2, blank, () => '{"elements":["mine"]}');
    await writeFile(file(), '{"elements":["theirs"]}');
    await play(plan);
    expect(await saver.save()).toBe(true); // refused: theirs came first
    const disk = await readJson(notebook, plan);
    expect(disk).toBe('{"elements":["theirs"]}');
    expect(drawingDiskChanged(saver, plan, disk, false)).toBe('conflict');
    expect(drawingDiskChanged(saver, plan, disk.replace('theirs', 'x'), true)).toBe('conflict');
    const copy = await writeConflictedCopy(
      notebook,
      plan,
      '{"elements":["mine"]}',
      new Date(2026, 11, 11),
    );
    expect(copy).toBe('Plan (conflicted copy 2026-12-11).excalidraw');
    expect(await readdir(notebook)).toEqual([copy, plan]);
  });

  test('left with unsaved changes and refused on leaving, the drawing is kept as a Conflicted copy', async () => {
    changed(2, blank, () => '{"elements":["mine"]}');
    await writeFile(file(), '{"elements":["theirs"]}');
    expect(await saver.save()).toBe(true); // refused as the board goes
    saver.left(plan);
    const keep = (path: string, text: string) =>
      writeConflictedCopy(notebook, path, text, new Date(2026, 11, 11));
    const read = (path: string) => readJson(notebook, path);
    const copy = await leftJsonChanged(saver, plan, read, keep);
    expect(copy).toBe('Plan (conflicted copy 2026-12-11).excalidraw');
    expect(await readJson(notebook, copy!)).toBe('{"elements":["mine"]}');
    expect(await readJson(notebook, plan)).toBe('{"elements":["theirs"]}');
    // Nothing unsaved is left, nor anything of it in memory.
    expect(saver.unsaved(plan)).toBeUndefined();
    expect(saver.text(plan)).toBeUndefined();
    expect(await leftJsonChanged(saver, plan, read, keep)).toBeNull();
  });
});
