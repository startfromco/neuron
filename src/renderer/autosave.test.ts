import { Text } from '@codemirror/state';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { autosave } from './autosave';

const text = (s: string) => Text.of(s.split('\n'));

let writes: [string, string][];
let failing: boolean;
let failed: boolean[];
let disk: Map<string, string>;
let changedOnDisk: string[];
let saver: ReturnType<typeof autosave>;

beforeEach(() => {
  vi.useFakeTimers();
  writes = [];
  failing = false;
  failed = [];
  disk = new Map([['a.md', 'one']]);
  changedOnDisk = [];
  saver = autosave(
    async (path, doc, expected) => {
      if (failing) throw new Error('disk full');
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
