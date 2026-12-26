import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { copyMoves, copyStore, keeper } from './keep';

// A test cannot make an online-only file, so the disk is a fake: `online` holds the files whose
// download cloud sync has taken away, and a download stays unfinished until the test lets it arrive.
let files: Map<string, { text: string; modified: number }>;
let online: Set<string>;
let fetching: Map<string, (ok: boolean) => void>;
let reads: string[];
let arrived: [path: string, stale: boolean][];
let progress: ({ done: number; total: number } | null)[];
let support: string;
let copies: ReturnType<typeof copyStore>;
let keep: ReturnType<typeof keeper>;
let clock: number;
/** What happens while a file is read, by path, once: run after the read began and before it gives the text. */
let meanwhile: Map<string, () => void | Promise<void>>;

function open(parallel = 2) {
  copies = copyStore(join(support, 'copies.db'));
  keep = keeper(
    {
      stat: async (path) => {
        const file = files.get(path);
        return file
          ? { modified: file.modified, size: file.text.length, online: online.has(path) }
          : null;
      },
      read: async (path) => {
        reads.push(path);
        if (online.has(path)) await new Promise(() => {}); // as on disk: it waits for the cloud
        const during = meanwhile.get(path);
        meanwhile.delete(path);
        await during?.();
        const file = files.get(path);
        if (!file) throw new Error(`ENOENT: ${path}`);
        return file.text;
      },
      download: (path) => new Promise((done) => fetching.set(path, done)),
    },
    copies,
    {
      arrived: (path, stale) => arrived.push([path, stale]),
      progress: (now) => progress.push(now),
    },
    { parallel, retryMs: 1000, now: () => clock },
  );
}

beforeEach(async () => {
  files = new Map();
  online = new Set();
  fetching = new Map();
  reads = [];
  arrived = [];
  progress = [];
  clock = 0;
  meanwhile = new Map();
  support = await mkdtemp(join(tmpdir(), 'neuron-support-'));
  open();
});

afterEach(async () => {
  vi.useRealTimers();
  keep.close();
  await rm(support, { recursive: true, force: true });
});

const put = (path: string, text: string, modified = 1) => files.set(path, { text, modified });
/** Cloud sync takes the file's download away; `text` is what the cloud holds now. */
function evict(path: string, text = files.get(path)!.text, modified = files.get(path)?.modified) {
  put(path, text, modified);
  online.add(path);
}
/** The download the keeper asked for finishes. */
async function arrive(path: string, ok = true) {
  if (ok) online.delete(path);
  fetching.get(path)!(ok);
  fetching.delete(path);
  await settled();
}
const settled = () => new Promise((done) => setTimeout(done, 5));
const tree = () => [...files].map(([path, { modified }]) => ({ path, modified }));

test('a Note on this Mac opens from its file', async () => {
  put('Plan.md', 'Steps.');
  expect(await keep.read('Plan.md')).toBe('Steps.');
  put('Plan.md', 'New steps.', 2);
  expect(await keep.read('Plan.md')).toBe('New steps.');
  expect(fetching.size).toBe(0);
});

test('a Note that went online-only opens at once from its kept copy, never waiting on the download', async () => {
  put('Plan.md', 'Steps.');
  await keep.read('Plan.md');
  evict('Plan.md');
  reads = [];
  expect(await keep.read('Plan.md')).toBe('Steps.');
  expect(reads).toEqual([]); // the file itself is never read while it is online-only
  expect([...fetching.keys()]).toEqual(['Plan.md']); // and its download is fetched again
  await arrive('Plan.md');
  expect(arrived).toEqual([['Plan.md', false]]);
});

test('the copy is kept across launches', async () => {
  put('Plan.md', 'Steps.');
  await keep.keep(tree(), online);
  keep.close();
  evict('Plan.md');
  open();
  expect(await keep.read('Plan.md')).toBe('Steps.');
});

test('a Note changed in the cloud while online-only opens as kept, then says its copy was stale', async () => {
  put('Plan.md', 'Steps.');
  await keep.read('Plan.md');
  evict('Plan.md', 'Steps from the other Mac.', 2);
  expect(await keep.read('Plan.md')).toBe('Steps.');
  await arrive('Plan.md');
  expect(arrived).toEqual([['Plan.md', true]]);
  expect(await keep.read('Plan.md')).toBe('Steps from the other Mac.');
  evict('Plan.md');
  expect(await keep.read('Plan.md')).toBe('Steps from the other Mac.'); // the copy followed
});

test('a Note never downloaded waits for its download, which jumps the queue', async () => {
  for (const name of ['A.md', 'B.md', 'C.md', 'D.md']) evict(name, name);
  void keep.keep(tree(), online);
  await settled();
  expect([...fetching.keys()]).toEqual(['A.md', 'B.md']); // two at a time
  let text: string | undefined;
  void keep.read('D.md').then((t) => (text = t));
  await settled();
  expect([...fetching.keys()]).toEqual(['A.md', 'B.md', 'D.md']); // not behind C
  expect(text).toBeUndefined();
  await arrive('D.md');
  expect(text).toBe('D.md');
});

test('keeping downloads every online-only file, the latest changed first, and copies the rest', async () => {
  put('Here.md', 'On this Mac.');
  evict('Old.md', 'Old.', 1);
  evict('New.md', 'New.', 3);
  evict('Sketch.excalidraw', '{}', 2);
  online.add('.attachment/photo.png'); // not a Note: downloaded, never copied
  open(1);
  await keep.keep(tree(), online);
  expect(copies.get('Here.md')?.text).toBe('On this Mac.');
  const order: string[] = [];
  while (fetching.size) {
    const [next] = fetching.keys();
    order.push(next!);
    await arrive(next!);
  }
  expect(order).toEqual(['New.md', 'Sketch.excalidraw', 'Old.md', '.attachment/photo.png']);
  expect(copies.get('Sketch.excalidraw')?.text).toBe('{}');
  expect(copies.get('.attachment/photo.png')).toBeUndefined();
  expect(arrived.map(([path]) => path)).toEqual(order);
});

test('keeping says how far the downloads have got, then that they are done', async () => {
  evict('A.md', 'A');
  evict('B.md', 'B');
  await keep.keep(tree(), online);
  await arrive('A.md');
  await arrive('B.md');
  expect(progress.at(1)).toEqual({ done: 0, total: 2 });
  expect(progress.at(-2)).toEqual({ done: 1, total: 2 });
  expect(progress.at(-1)).toBeNull();
});

test('keeping reads only what changed since, and forgets what is gone', async () => {
  put('A.md', 'A');
  put('B.md', 'B');
  await keep.keep(tree(), online);
  reads = [];
  put('B.md', 'B2', 2);
  files.delete('A.md');
  await keep.keep(tree(), online);
  expect(reads).toEqual(['B.md']);
  expect(copies.get('A.md')).toBeUndefined();
  expect(copies.get('B.md')?.text).toBe('B2');
});

test('keeping forgets a copy only when its file is gone, not a Note made since the Notebook was walked', async () => {
  put('Plan.md', 'Steps.');
  const walked = tree();
  // Made and saved after the walk, before the copies are brought in line with it.
  put('New.md', 'Fresh.', 2);
  keep.wrote('New.md', 'Fresh.', 2);
  await keep.keep(walked, new Set());
  expect(copies.get('New.md')?.text).toBe('Fresh.');
  expect(copies.get('Plan.md')?.text).toBe('Steps.');
});

test('what Neuron wrote is the copy, and a move takes its copies along', async () => {
  put('Projects/Plan.md', 'Typed.');
  keep.wrote('Projects/Plan.md', 'Typed.', 1);
  put('Projects/Sketch.excalidraw', '{}');
  await keep.refresh(['Projects/Sketch.excalidraw']);
  files = new Map([...files].map(([path, file]) => [path.replace('Projects', 'Work'), file]));
  keep.moved([['Projects', 'Work']]);
  evict('Work/Plan.md');
  evict('Work/Sketch.excalidraw');
  expect(await keep.read('Work/Plan.md')).toBe('Typed.');
  expect(await keep.read('Work/Sketch.excalidraw')).toBe('{}');
  expect(copies.get('Projects/Plan.md')).toBeUndefined();
});

test('Notes that swap places keep their own copies', async () => {
  put('A.md', 'was A');
  put('B.md', 'was B');
  await keep.keep(tree(), online);
  keep.moved([
    ['A.md', 'B.md'],
    ['B.md', 'A.md'],
  ]);
  expect(copies.get('A.md')?.text).toBe('was B');
  expect(copies.get('B.md')?.text).toBe('was A');
});

test('a download that fails is tried again later, and an open waiting on it shows once it arrives', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const wait = () => vi.advanceTimersByTimeAsync(5);
  evict('Plan.md', 'Steps.');
  let opened: string | undefined;
  const read = keep.read('Plan.md').then((text) => (opened = text));
  await wait();
  fetching.get('Plan.md')!(false); // offline
  fetching.delete('Plan.md');
  await wait();
  expect(opened).toBeUndefined(); // still waiting: a failed try is not an unreadable Note
  keep.fetch(['Plan.md']); // a rescan meanwhile asks again: it waits for the next try
  expect(fetching.size).toBe(0);
  await vi.advanceTimersByTimeAsync(1000);
  expect([...fetching.keys()]).toEqual(['Plan.md']);
  online.delete('Plan.md');
  fetching.get('Plan.md')!(true);
  await wait();
  expect(await read).toBe('Steps.');
  expect(copies.get('Plan.md')?.text).toBe('Steps.');
});

test('an open waiting on a download ends when the Note is gone, or its Notebook closes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const wait = () => vi.advanceTimersByTimeAsync(5);
  evict('Plan.md', 'Steps.');
  evict('Gone.md', 'Was here.');
  const gone = keep.read('Gone.md').catch((error: Error) => error.message);
  const closed = keep.read('Plan.md').catch((error: Error) => error.message);
  await wait();
  files.delete('Gone.md');
  for (const path of ['Gone.md', 'Plan.md']) fetching.get(path)!(false);
  fetching.clear();
  expect(await gone).toContain('Gone.md');
  await wait();
  keep.close();
  expect(await closed).toContain('Plan.md');
  open(); // for afterEach to close
});

test('a copy stands for an online-only file only when it is the text that file held at that date and size', async () => {
  // Neuron saved "mine" (modified 1), and an agent replaced it before the copy was taken.
  put('Plan.md', 'theirs', 2);
  keep.wrote('Plan.md', 'mine', 1);
  await settled();
  evict('Plan.md');
  const current = keep.current('Plan.md');
  await settled();
  expect([...fetching.keys()]).toEqual(['Plan.md']); // the copy is not what the file holds
  await arrive('Plan.md');
  expect(await current).toBe('theirs');

  // A file that changed while it was read for its copy: the text is not the date's it began with.
  put('Map.md', 'one', 1);
  meanwhile.set('Map.md', () => void put('Map.md', 'two', 2));
  await keep.refresh(['Map.md']);
  put('Map.md', 'one', 1); // put back as it was, date and all, by a restore
  evict('Map.md');
  const map = keep.current('Map.md');
  await settled();
  expect([...fetching.keys()]).toEqual(['Map.md']);
  await arrive('Map.md');
  expect(await map).toBe('one');
});

test('a file that changed under the read for its copy is read again, so its copy is not left behind', async () => {
  // Touched while read: the same text under a new date, which no change detector reports.
  put('Plan.md', 'one', 1);
  meanwhile.set('Plan.md', () => void put('Plan.md', 'one', 2));
  await keep.refresh(['Plan.md']);
  expect(copies.get('Plan.md')).toMatchObject({ text: 'one', modified: 2 });
  expect(reads).toEqual(['Plan.md', 'Plan.md']);

  // The same on an open, which shows what it read and leaves the copy to follow.
  put('Map.md', 'here', 1);
  meanwhile.set('Map.md', () => void put('Map.md', 'here', 2));
  expect(await keep.read('Map.md')).toBe('here');
  await settled();
  expect(copies.get('Map.md')).toMatchObject({ text: 'here', modified: 2 });
});

test('a copy read from the file never replaces what Neuron saved meanwhile', async () => {
  put('Plan.md', 'old', 1);
  put('Slow.md', 'slow', 1);
  // Plan is read for its copy; before the copies are stored, Neuron saves it.
  meanwhile.set('Slow.md', async () => {
    await settled();
    put('Plan.md', 'new', 2);
    keep.wrote('Plan.md', 'new', 2);
  });
  await keep.refresh(['Plan.md', 'Slow.md']);
  expect(copies.get('Plan.md')).toMatchObject({ text: 'new', modified: 2 });
  expect(copies.get('Slow.md')?.text).toBe('slow');
});

test('of two reads of a file for its copy, the one that began later is the one kept', async () => {
  put('Plan.md', 'old', 1);
  put('Slow.md', 'slow', 1);
  // Plan is read in a slow batch; before that batch stores its copies, Plan changes and is read again.
  meanwhile.set('Slow.md', async () => {
    await settled();
    put('Plan.md', 'new', 2);
    await keep.refresh(['Plan.md']);
  });
  await keep.refresh(['Plan.md', 'Slow.md']);
  expect(copies.get('Plan.md')).toMatchObject({ text: 'new', modified: 2 });
});

test('a read for a copy that a move or a removal overtook stores nothing under the old path', async () => {
  put('Plan.md', 'Steps.');
  put('Slow.md', 'slow');
  // Plan is read in a slow batch; before the batch stores its copies, Neuron renames it.
  meanwhile.set('Slow.md', async () => {
    await settled();
    files.set('Road.md', files.get('Plan.md')!);
    files.delete('Plan.md');
    keep.moved([['Plan.md', 'Road.md']]);
  });
  await keep.refresh(['Plan.md', 'Slow.md']);
  expect(copies.get('Plan.md')).toBeUndefined();
  expect(copies.get('Slow.md')?.text).toBe('slow');
});

test('a read for a copy stores it when the read that began later stored nothing', async () => {
  put('Plan.md', 'Steps.');
  put('Slow.md', 'slow');
  // Plan is read in a slow batch; meanwhile it is read again, and that read fails.
  meanwhile.set('Slow.md', async () => {
    await settled();
    meanwhile.set('Plan.md', () => {
      throw new Error('EIO: i/o error');
    });
    await keep.refresh(['Plan.md']);
  });
  await keep.refresh(['Plan.md', 'Slow.md']);
  expect(copies.get('Plan.md')?.text).toBe('Steps.');
});

test('an open keeps its copy through a move of another Note, and a move of its own reads it again', async () => {
  put('Plan.md', 'Steps.');
  put('Other.md', 'other');
  meanwhile.set('Plan.md', () => keep.moved([['Other.md', 'Else.md']]));
  expect(await keep.read('Plan.md')).toBe('Steps.');
  expect(copies.get('Plan.md')?.text).toBe('Steps.');
  // Renamed under the open, and a new Note of the same date and size made at its old path: the
  // copy is of the file there now, read again behind the open.
  put('Road.md', 'Road.');
  meanwhile.set('Road.md', () => {
    files.set('Away.md', files.get('Road.md')!);
    put('Road.md', 'Fork.');
    keep.moved([['Road.md', 'Away.md']]);
  });
  await keep.read('Road.md');
  await settled();
  expect(copies.get('Road.md')?.text).toBe('Fork.');
  expect(copies.get('Away.md')).toBeUndefined();
});

test('a save that cannot tell what the file holds fails, rather than take the file for gone', async () => {
  put('Plan.md', 'theirs', 2);
  meanwhile.set('Plan.md', () => {
    throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
  });
  await expect(keep.current('Plan.md')).rejects.toThrow('EIO');
  meanwhile.set('Plan.md', () => {
    files.delete('Plan.md'); // gone between the look and the read
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  });
  expect(await keep.current('Plan.md')).toBeNull();
});

test('copies follow each Note and Drawing a move names, and a Folder only when it names no Drawings', () => {
  // A rename of a Folder: its Notes by name, whatever else it holds by the Folder.
  expect(copyMoves([{ from: 'Work', to: 'Jobs', notes: ['Work/Plan.md'], written: {} }])).toEqual([
    ['Work/Plan.md', 'Jobs/Plan.md'],
    ['Work', 'Jobs'],
  ]);
  // The undo of an archive that merged into a Folder already there: only what moved back, as renamed.
  expect(
    copyMoves([
      {
        from: '.archive/Projects',
        to: 'Projects',
        notes: ['.archive/Projects/Old 2.md'],
        after: ['Projects/Old.md'],
        jsons: ['Projects/Sketch.excalidraw'],
        jsonsBefore: ['.archive/Projects/Sketch 2.excalidraw'],
        written: {},
      },
    ]),
  ).toEqual([
    ['.archive/Projects/Old 2.md', 'Projects/Old.md'],
    ['.archive/Projects/Sketch 2.excalidraw', 'Projects/Sketch.excalidraw'],
  ]);
  expect(copyMoves([{ from: 'A.md', to: 'A.md', notes: ['A.md'], written: {} }])).toEqual([]);
});

test('a save compares with what the file holds without reading an online-only file', async () => {
  put('Plan.md', 'Steps.');
  await keep.read('Plan.md'); // opened, so its copy is kept
  expect(await keep.current('Plan.md')).toBe('Steps.'); // on this Mac: read
  expect(await keep.current('Gone.md')).toBeNull();

  // Cloud sync took the download away: the same date and size, so the copy is what the file holds.
  evict('Plan.md');
  reads = [];
  expect(await keep.current('Plan.md')).toBe('Steps.');
  expect([reads, fetching.size]).toEqual([[], 0]);

  // Another Mac changed it meanwhile: only its download can say what it holds now.
  evict('Plan.md', 'Steps, revised.', 2);
  const current = keep.current('Plan.md');
  await settled();
  expect([...fetching.keys()]).toEqual(['Plan.md']);
  await arrive('Plan.md');
  expect(await current).toBe('Steps, revised.');
});

test('a Note removed is forgotten', async () => {
  put('Plan.md', 'Steps.');
  await keep.read('Plan.md');
  files.delete('Plan.md');
  keep.gone(['Plan.md']);
  expect(copies.get('Plan.md')).toBeUndefined();
  await expect(keep.read('Plan.md')).rejects.toThrow('ENOENT');
});

test('a file the Mac keeps taking away is left online-only after a few fetches, until it is opened', async () => {
  put('Plan.md', 'Steps.');
  await keep.read('Plan.md');
  for (let i = 0; i < 3; i++) {
    evict('Plan.md');
    keep.fetch(['Plan.md']);
    await arrive('Plan.md');
  }
  evict('Plan.md');
  keep.fetch(['Plan.md']);
  expect(fetching.size).toBe(0); // a fourth time within minutes: the Mac is short of room
  expect(await keep.read('Plan.md')).toBe('Steps.'); // still opens at once, and is fetched for that
  await arrive('Plan.md');

  clock += 11 * 60_000;
  evict('Plan.md');
  keep.fetch(['Plan.md']);
  expect([...fetching.keys()]).toEqual(['Plan.md']);
});

test('a file that is gone by the time its download is tried is not tried again', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  evict('Plan.md', 'Steps.');
  keep.fetch(['Plan.md']);
  files.delete('Plan.md');
  fetching.get('Plan.md')!(false);
  fetching.delete('Plan.md');
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetching.size).toBe(0);
});

test('where every file looks online-only, a Note still opens, and from its copy after the first time', async () => {
  put('Plan.md', 'Steps.');
  const real = online;
  online = new Set(['Plan.md']); // a disk that gives no size on disk: the file is here all the same
  const read = keep.read('Plan.md');
  await settled();
  online = real;
  fetching.get('Plan.md')!(true);
  expect(await read).toBe('Steps.');
  expect(copies.get('Plan.md')?.text).toBe('Steps.');
});

test('a read that may not wait gives the text at hand, or says there is none and fetches it', async () => {
  put('Here.todo', 'here');
  expect(await keep.read('Here.todo', false)).toBe('here');
  put('Kept.todo', 'kept');
  await keep.read('Kept.todo');
  evict('Kept.todo');
  expect(await keep.read('Kept.todo', false)).toBe('kept');
  // Changed on another Mac since its copy was taken: what it holds now is not here.
  put('Behind.todo', 'before');
  await keep.read('Behind.todo');
  evict('Behind.todo', 'after', 2);
  await expect(keep.read('Behind.todo', false)).rejects.toThrow('Not downloaded');
  put('Never.todo', 'never here');
  online.add('Never.todo');
  await expect(keep.read('Never.todo', false)).rejects.toThrow('Not downloaded');
  expect([...fetching.keys()]).toEqual(['Kept.todo', 'Behind.todo', 'Never.todo']);
  await arrive('Never.todo');
  expect(await keep.read('Never.todo', false)).toBe('never here');
});
