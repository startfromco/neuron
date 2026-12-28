import { Text } from '@codemirror/state';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { autosave, drawingChanges } from './autosave';

const text = (s: string) => Text.of(s.split('\n'));

let writes: [string, string][];
let failing: boolean;
let failed: boolean[];
let disk: Map<string, string>;
let changedOnDisk: string[];
/** Where a new Drawing's first write lands instead, its name taken meanwhile. */
let landsAt: string | undefined;
let saver: ReturnType<typeof autosave>;

beforeEach(() => {
  vi.useFakeTimers();
  writes = [];
  failing = false;
  failed = [];
  disk = new Map([['a.md', 'one']]);
  changedOnDisk = [];
  landsAt = undefined;
  saver = autosave(
    async (path, doc, expected) => {
      if (failing) throw new Error('disk full');
      if (landsAt) {
        const to = landsAt;
        landsAt = undefined;
        writes.push([to, doc]);
        disk.set(to, doc);
        return to;
      }
      if (expected !== undefined && disk.has(path) && disk.get(path) !== expected) return false;
      writes.push([path, doc]);
      disk.set(path, doc);
      return true;
    },
    (f) => failed.push(f),
    (path) => changedOnDisk.push(path),
  );
  saver.opened('a.md', text('one'));
});

afterEach(() => {
  vi.useRealTimers();
});

test('saves one second after typing stops', async () => {
  saver.edited('a.md', text('one t'));
  await vi.advanceTimersByTimeAsync(600);
  saver.edited('a.md', text('one tw'));
  await vi.advanceTimersByTimeAsync(999);
  expect(writes).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(writes).toEqual([['a.md', 'one tw']]);
});

test('saving now writes at once and cancels the pending timer', async () => {
  saver.edited('a.md', text('one two'));
  await saver.save();
  expect(writes).toEqual([['a.md', 'one two']]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(writes).toHaveLength(1);
});

test('writes only when the text really changed', async () => {
  await saver.save(); // opening alone never writes
  saver.edited('a.md', text('one two'));
  saver.edited('a.md', text('one')); // typed then undone
  await saver.save();
  expect(writes).toEqual([]);

  saver.edited('a.md', text('one two'));
  await saver.save();
  await saver.save();
  expect(writes).toEqual([['a.md', 'one two']]);
});

test('a failed save keeps the text, shows the notice, and retries on the next edit', async () => {
  failing = true;
  saver.edited('a.md', text('one two'));
  expect(await saver.save()).toBe(false);
  expect(failed).toEqual([true]);

  failing = false;
  saver.opened('b.md', text(''));
  saver.edited('b.md', text('other')); // any edit retries every unsaved Note
  await vi.advanceTimersByTimeAsync(1000);
  expect(writes).toEqual([
    ['a.md', 'one two'],
    ['b.md', 'other'],
  ]);
  expect(failed).toEqual([true, false]);
  expect(await saver.save()).toBe(true);
});

test('saves for the same Note never overlap, so the latest text lands last', async () => {
  let writing = 0;
  const slow = autosave(
    async (path, doc) => {
      expect(++writing).toBe(1);
      await new Promise((done) => setTimeout(done, 50));
      writes.push([path, doc]);
      writing--;
      return true;
    },
    () => {},
    () => {},
  );
  slow.opened('a.md', text('one'));
  slow.edited('a.md', text('one t'));
  const first = slow.save();
  await vi.advanceTimersByTimeAsync(10); // first write under way
  slow.edited('a.md', text('one two'));
  const second = slow.save();
  await vi.advanceTimersByTimeAsync(100);
  await Promise.all([first, second]);
  expect(writes).toEqual([
    ['a.md', 'one t'],
    ['a.md', 'one two'],
  ]);
});

test('a rename saves first, then later edits land on the new path only', async () => {
  saver.edited('a.md', text('one t'));
  let during: [string, string][] = [];
  await saver.exclusive(async () => {
    during = [...writes];
    // Typing while the rename runs is kept for after it.
    saver.edited('a.md', text('one tw'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual(during);
    saver.moved('a.md', 'b.md');
  });
  expect(during).toEqual([['a.md', 'one t']]);
  await saver.save();
  expect(writes).toEqual([
    ['a.md', 'one t'],
    ['b.md', 'one tw'],
  ]);
});

test('a Folder rename moves what is on disk too, so unchanged text is not rewritten', async () => {
  saver.opened('Work/c.md', text('c'));
  await saver.exclusive(async () => saver.moved('Work', 'Job'));
  saver.edited('Job/c.md', text('c'));
  await saver.save();
  expect(writes).toEqual([]);
});

test('knows the text last read or written, the baseline for an outside change', async () => {
  expect(saver.saved('a.md')?.toString()).toBe('one');
  saver.edited('a.md', text('one two'));
  expect(saver.saved('a.md')?.toString()).toBe('one');
  await saver.save();
  expect(saver.saved('a.md')?.toString()).toBe('one two');
});

test('a Note reloaded from disk drops the unsaved text it replaced', async () => {
  saver.edited('a.md', text('one mine'));
  saver.opened('a.md', text('theirs'));
  await vi.advanceTimersByTimeAsync(1000);
  expect(writes).toEqual([]);
});

test('a Note renamed outside saves under its new path', async () => {
  saver.edited('a.md', text('one two'));
  saver.moved('a.md', 'Archive/a.md');
  await saver.save();
  expect(writes).toEqual([['Archive/a.md', 'one two']]);
  expect(saver.saved('Archive/a.md')?.toString()).toBe('one two');
});

test('a Note changed on disk since it was read is not written but goes to the conflict path', async () => {
  saver.edited('a.md', text('one mine'));
  disk.set('a.md', 'theirs'); // an agent writes it in the second before autosave
  expect(await saver.save()).toBe(true);
  expect(writes).toEqual([]);
  expect(changedOnDisk).toEqual(['a.md']);
  expect(failed).toEqual([]);
  // The conflict path reloads it; the next save writes from there.
  saver.opened('a.md', text('theirs'));
  saver.edited('a.md', text('theirs too'));
  await saver.save();
  expect(writes).toEqual([['a.md', 'theirs too']]);
});

describe('a Drawing', () => {
  const blank = { viewBackgroundColor: '#fff', gridSize: 20, gridStep: 5, gridModeEnabled: false };
  let changed: ReturnType<typeof drawingChanges>;
  let scenes: number;
  const scene = () => `scene ${++scenes}`;

  beforeEach(() => {
    scenes = 0;
    changed = drawingChanges(saver, 'Plan.excalidraw');
    changed(1, blank, scene); // the first update after loading is the baseline
  });

  test('opening, selection, scroll and zoom never write', async () => {
    changed(
      1,
      { ...blank, scrollX: 40, zoom: 2, selectedElementIds: { a: true } } as typeof blank,
      scene,
    );
    await vi.advanceTimersByTimeAsync(2000);
    await saver.save();
    expect(writes).toEqual([]);
    expect(scenes).toBe(0);
  });

  test('saves one second after the last real change, serialized once', async () => {
    changed(2, blank, scene);
    await vi.advanceTimersByTimeAsync(600);
    changed(3, blank, scene); // a stroke goes on
    await vi.advanceTimersByTimeAsync(999);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toEqual([['Plan.excalidraw', 'scene 1']]);
  });

  test('a background or grid change is a real change', async () => {
    changed(1, { ...blank, viewBackgroundColor: '#000' }, scene);
    await saver.save();
    changed(1, { ...blank, viewBackgroundColor: '#000', gridModeEnabled: true }, scene);
    await saver.save();
    expect(writes).toEqual([
      ['Plan.excalidraw', 'scene 1'],
      ['Plan.excalidraw', 'scene 2'],
    ]);
  });

  test('saving now flushes at once, and an undone change is not written', async () => {
    changed(2, blank, scene);
    await saver.save();
    changed(3, blank, scene);
    changed(2, blank, scene); // drawn then undone
    await saver.save();
    expect(writes).toEqual([['Plan.excalidraw', 'scene 1']]);
  });

  test('is not written over an outside change since it was read, but goes to the conflict path', async () => {
    disk.set('Plan.excalidraw', 'as read');
    changed.read('as read');
    changed(1, blank, scene); // the scene read from the file
    changed(2, blank, scene);
    expect(saver.pending('Plan.excalidraw')).toBe(true);
    await saver.save();
    expect(writes).toEqual([['Plan.excalidraw', 'scene 1']]);
    expect(saver.text('Plan.excalidraw')).toBe('scene 1');
    disk.set('Plan.excalidraw', 'theirs');
    changed(3, blank, scene);
    await saver.save();
    expect(writes).toHaveLength(1);
    expect(changedOnDisk).toEqual(['Plan.excalidraw']);
    expect(saver.pending('Plan.excalidraw')).toBe(true);
  });

  test('a failed save is reported and retried as for a Note', async () => {
    failing = true;
    changed(2, blank, scene);
    expect(await saver.save()).toBe(false);
    expect(failed).toEqual([true]);
    failing = false;
    expect(await saver.save()).toBe(true);
    expect(failed).toEqual([true, false]);
    expect(writes).toEqual([['Plan.excalidraw', 'scene 1']]);
  });

  test('left after a failed save, it comes back as the unsaved scene and keeps its baseline when a retry succeeds', async () => {
    failing = true;
    changed(2, blank, scene);
    await saver.save();
    saver.left('Plan.excalidraw');
    expect(saver.unsaved('Plan.excalidraw')).toBe('scene 1');
    // Returning shows the unsaved scene; its first update is not a reload from disk, and leaving is cleared.
    const again = drawingChanges(saver, 'Plan.excalidraw');
    again.read(saver.unsaved('Plan.excalidraw')!);
    again(5, blank, scene);
    failing = false;
    await saver.save();
    expect(writes).toEqual([['Plan.excalidraw', 'scene 1']]);
    expect(saver.text('Plan.excalidraw')).toBe('scene 1');
  });

  test('a clash-renamed unwritten Drawing left while saving drops its baseline at the renamed path', async () => {
    const fresh = drawingChanges(saver, 'Untitled.excalidraw');
    fresh(1, blank, scene);
    landsAt = 'Untitled 2.excalidraw';
    fresh(2, blank, scene);
    // Leaving before save() tracks the path in leaving so moved() follows the clash rename and drops onDisk.
    saver.left('Untitled.excalidraw');
    await saver.save();
    expect(writes).toEqual([['Untitled 2.excalidraw', 'scene 1']]);
    expect(saver.text('Untitled.excalidraw')).toBeUndefined();
    expect(saver.text('Untitled 2.excalidraw')).toBeUndefined();
  });

  test('StrictMode cleanup and re-enter keeps a clean Drawing baseline intact and drops it on real unmount', async () => {
    disk.set('Sketch.excalidraw', 'as read');
    const c = drawingChanges(saver, 'Sketch.excalidraw');
    c.read('as read');
    c(1, blank, scene);
    expect(saver.text('Sketch.excalidraw')).toBe('as read');

    // Simulated StrictMode cleanup + immediate remount restores the clean baseline.
    saver.left('Sketch.excalidraw');
    await saver.save();
    c.enter();
    expect(saver.text('Sketch.excalidraw')).toBe('as read');

    // Outside change detection still works against the restored baseline.
    disk.set('Sketch.excalidraw', 'theirs');
    c(2, blank, scene);
    await saver.save();
    expect(changedOnDisk).toEqual(['Sketch.excalidraw']);
    expect(writes).toEqual([]);

    // Real unmount drops the baseline once saved.
    disk.set('Sketch.excalidraw', 'as read');
    saver.left('Sketch.excalidraw');
    await saver.save();
    expect(saver.text('Sketch.excalidraw')).toBeUndefined();
  });

  test('StrictMode cleanup and re-enter on a dirty Drawing with a failed save keeps onDisk until real unmount', async () => {
    failing = true;
    changed(2, blank, scene);
    await saver.save();
    saver.left('Plan.excalidraw');

    const again = drawingChanges(saver, 'Plan.excalidraw');
    again.read(saver.unsaved('Plan.excalidraw')!);
    again(5, blank, scene);
    again.enter();

    // StrictMode cleanup starts save() and marks leaving; immediate synchronous re-enter cancels leaving before save settles.
    saver.left('Plan.excalidraw');
    failing = false;
    const saving = saver.save();
    again.enter();
    await saving;
    expect(writes).toEqual([['Plan.excalidraw', 'scene 1']]);
    expect(saver.text('Plan.excalidraw')).toBe('scene 1');

    // Real unmount frees onDisk.
    saver.left('Plan.excalidraw');
    await saver.save();
    expect(saver.text('Plan.excalidraw')).toBeUndefined();
  });

  test('says which updates are real changes', () => {
    expect(changed(1, blank, scene)).toBe(false);
    expect(changed(2, blank, scene)).toBe(true);
    expect(changed(2, blank, scene)).toBe(false);
  });

  test('a first write that lands at another path carries on there, later changes included', async () => {
    landsAt = 'Plan 2.excalidraw';
    changed(2, blank, scene);
    const saved = saver.save();
    await Promise.resolve(); // the write is out
    changed(3, blank, scene);
    await saved;
    await saver.save();
    expect(writes.map(([path]) => path)).toEqual(['Plan 2.excalidraw', 'Plan 2.excalidraw']);
    expect(saver.unsaved('Plan 2.excalidraw')).toBeUndefined();
    expect(saver.text('Plan.excalidraw')).toBeUndefined();
  });

  test('left and saved, nothing of it stays in memory', async () => {
    changed(2, blank, scene);
    await saver.save();
    expect(saver.unsaved('Plan.excalidraw')).toBeUndefined();
    saver.left('Plan.excalidraw');
    expect(saver.text('Plan.excalidraw')).toBeUndefined();
  });
});

describe('leaving a Note', () => {
  test('left while a save is under way keeps its baseline until the write settles, then drops it', async () => {
    let finish!: () => void;
    const slow = autosave(
      async (path, doc) => {
        await new Promise<void>((done) => (finish = done));
        writes.push([path, doc]);
        return true;
      },
      () => {},
      () => {},
    );
    slow.opened('a.md', text('one'));
    slow.edited('a.md', text('one two'));
    const saving = slow.save();
    await Promise.resolve(); // write is in flight
    slow.left('a.md');
    expect(slow.saved('a.md')?.toString()).toBe('one');
    finish();
    await saving;
    // Once unsaved drains for the left path, its onDisk baseline is freed without a second left() call.
    expect(slow.saved('a.md')).toBeUndefined();
  });

  test('reopening or editing a left Note before its in-flight save settles keeps its baseline', async () => {
    let finish!: () => void;
    const slow = autosave(
      async (path, doc) => {
        await new Promise<void>((done) => (finish = done));
        writes.push([path, doc]);
        return true;
      },
      () => {},
      () => {},
    );
    slow.opened('a.md', text('one'));
    slow.edited('a.md', text('one two'));
    const saving = slow.save();
    await Promise.resolve();
    slow.left('a.md');
    slow.edited('a.md', text('one two three'));
    finish();
    await saving;
    expect(slow.saved('a.md')?.toString()).toBe('one two');
    const saving2 = slow.save();
    await Promise.resolve();
    finish();
    await saving2;
    expect(slow.saved('a.md')?.toString()).toBe('one two three');
  });

  test('a left Note whose in-flight save fails keeps its baseline until a retry succeeds', async () => {
    failing = true;
    saver.edited('a.md', text('one two'));
    await saver.save();
    saver.left('a.md');
    expect(saver.saved('a.md')?.toString()).toBe('one');
    expect(saver.unsaved('a.md')).toBe('one two');

    failing = false;
    await saver.save();
    expect(writes).toEqual([['a.md', 'one two']]);
    expect(saver.saved('a.md')).toBeUndefined();
  });

  test('moving a Note or Folder while left and saving drops its baseline at the moved path', async () => {
    let finish!: () => void;
    const slow = autosave(
      async (path, doc) => {
        await new Promise<void>((done) => (finish = done));
        writes.push([path, doc]);
        return true;
      },
      () => {},
      () => {},
    );
    slow.opened('Work/a.md', text('one'));
    slow.edited('Work/a.md', text('one two'));
    const saving = slow.save();
    await Promise.resolve();
    slow.left('Work/a.md');
    slow.moved('Work', 'Job');
    finish();
    await saving;
    expect(slow.saved('Work/a.md')).toBeUndefined();
    expect(slow.saved('Job/a.md')).toBeUndefined();
  });
});
