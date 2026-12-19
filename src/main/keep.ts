import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { through } from '../shared/links';
import { kindOf } from '../shared/notebook';

/** Bump when the schema changes: copies with another version are thrown away and read again. */
const SCHEMA = 1;
/** Downloads fetched at once, besides the ones an open waits on. */
const PARALLEL = 12;
/** How long after a download failed (offline, most likely) it is tried again. */
const RETRY = 60_000;
/**
 * A file fetched again this often within `AGAIN_WITHIN` is left online-only until it is opened: when
 * the Mac is short of room it takes downloads away as fast as Neuron fetches them.
 */
const AGAIN = 3;
const AGAIN_WITHIN = 10 * 60_000;
/** Files read per step of `keep`, between which main gets the event loop back. */
const BATCH = 100;

/**
 * A file's modified date and size, which tell a changed file without reading it. A copy's stamp is
 * the one its file had while it held the copy's text, never one read after: taken from Neuron's own
 * write, or from before a read the file did not change under. So an online-only file with a copy's
 * stamp holds that copy's text, which a save relies on (`current`).
 */
type Stamp = { modified: number; size: number };

function open(file: string, retry = true): DatabaseSync {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (user_version === 0)
      db.exec(
        `CREATE TABLE copies (path TEXT PRIMARY KEY, modified REAL NOT NULL, size INTEGER NOT NULL, text BLOB NOT NULL);
         PRAGMA user_version = ${SCHEMA};`,
      );
    else if (user_version !== SCHEMA) throw new Error(`copies schema ${user_version}`);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
    return db;
  } catch (error) {
    db.close();
    if (!retry) throw error;
    for (const f of [file, `${file}-wal`, `${file}-shm`]) rmSync(f, { force: true });
    return open(file, false);
  }
}

/**
 * Neuron's own copy of each Note's and Drawing's text, kept on this Mac at `file` and never synced.
 * Cloud sync may take a file's download away at any time (spec section 16); its copy opens then.
 */
export function copyStore(file: string) {
  const db = open(file);
  const select = db.prepare('SELECT modified, size, text FROM copies WHERE path = ?');
  const selectStamp = db.prepare('SELECT modified, size FROM copies WHERE path = ?');
  const selectAll = db.prepare('SELECT path, modified FROM copies');
  const insert = db.prepare(
    'INSERT OR REPLACE INTO copies (path, modified, size, text) VALUES (?, ?, ?, ?)',
  );
  const remove = db.prepare('DELETE FROM copies WHERE path = ?');
  // A move goes by way of a path no file can have: one copy's new path may be another's old one.
  const moveOut = db.prepare('UPDATE OR REPLACE copies SET path = char(1) || ? WHERE path = ?');
  const moveIn = db.prepare(
    'UPDATE OR REPLACE copies SET path = substr(path, 2) WHERE substr(path, 1, 1) = char(1)',
  );
  const write = (run: () => void) => {
    db.exec('BEGIN');
    try {
      run();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  return {
    get(path: string): (Stamp & { text: string }) | undefined {
      const row = select.get(path) as (Stamp & { text: Uint8Array }) | undefined;
      // Kept as bytes, so the text comes back exactly as read.
      return row && { ...row, text: Buffer.from(row.text).toString('utf8') };
    },
    stamp: (path: string) => selectStamp.get(path) as Stamp | undefined,
    /** Every copy's modified date, by path. */
    stamps: () =>
      new Map(
        (selectAll.all() as { path: string; modified: number }[]).map((row) => [
          row.path,
          row.modified,
        ]),
      ),
    put(path: string, text: string, { modified, size }: Stamp) {
      insert.run(path, modified, size, Buffer.from(text, 'utf8'));
    },
    /** Several copies in one write. */
    putAll: (rows: readonly (Stamp & { path: string; text: string })[]) =>
      write(() =>
        rows.forEach((row) =>
          insert.run(row.path, row.modified, row.size, Buffer.from(row.text, 'utf8')),
        ),
      ),
    drop: (paths: readonly string[]) => write(() => paths.forEach((path) => remove.run(path))),
    /** Each Note, Drawing or Folder at a `from` of `pairs` is now at its `to`: their copies follow. */
    moved(pairs: readonly (readonly [string, string])[]) {
      const move = through(pairs);
      const paths = (selectAll.all() as { path: string }[]).map((row) => row.path);
      write(() => {
        for (const path of paths) if (move(path) !== path) moveOut.run(move(path), path);
        moveIn.run();
      });
    },
    close: () => db.close(),
  };
}

export type Disk = {
  /** A file's date and size without reading it, and whether it is online-only; null when it is gone. */
  stat: (path: string) => Promise<(Stamp & { online: boolean }) | null>;
  /** A file's text. Reading an online-only file waits on the cloud, so the keeper never does. */
  read: (path: string) => Promise<string>;
  /** Downloads an online-only file, however long that takes; false when it could not. */
  download: (path: string) => Promise<boolean>;
};

type Tell = {
  /**
   * A file's download finished. `stale` when it is a Note or Drawing whose kept copy, which may have
   * opened meanwhile, differs from what arrived.
   */
  arrived: (path: string, stale: boolean) => void;
  /** How far the downloads have got, or null once none is left. */
  progress: (now: { done: number; total: number } | null) => void;
};

/**
 * Keeps the whole Notebook on this Mac (spec section 16): every online-only file is downloaded in
 * the background, and every Note and Drawing has a copy of its text in `copies`. So opening one
 * never waits on the cloud: a file on this Mac is read, and one whose download cloud sync took
 * away opens from its copy while the download is fetched again. Paths are inside the Notebook.
 */
export function keeper(
  disk: Disk,
  copies: ReturnType<typeof copyStore>,
  tell: Tell,
  { parallel = PARALLEL, retryMs = RETRY, now = Date.now } = {},
) {
  /** Downloads asked for and not finished. */
  const jobs = new Map<string, { done: Promise<boolean>; settle: (ok: boolean) => void }>();
  /** Those not started yet, the next one first. */
  const waiting: string[] = [];
  let running = 0;
  let run = { done: 0, total: 0 };
  const failed = new Set<string>();
  /** When each file was last fetched in the background, for `AGAIN`. */
  const fetched = new Map<string, number[]>();
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** Opens waiting on a download that failed, each let go at the next try. */
  const retried: (() => void)[] = [];
  let closed = false;

  /** Sets the next try of what failed, unless one is already set. */
  function tryLater() {
    retry ??= setTimeout(() => {
      retry = undefined;
      const again = [...failed];
      failed.clear();
      again.forEach((path) => void download(path));
      for (const go of retried.splice(0)) go();
    }, retryMs);
  }

  /** Whether the file at `path` is as `stamp` found it: only then is text read since the text of that date and size. */
  async function still(path: string, stamp: Stamp) {
    const now = await disk.stat(path).catch(() => null);
    return !!now && now.modified === stamp.modified && now.size === stamp.size;
  }

  /** Copies the Note or Drawing that arrived, and says whether a copy kept before differs from it. */
  async function arrive(path: string) {
    if (!kindOf(path)) return false;
    const stamp = await disk.stat(path);
    if (!stamp) throw new Error(`Gone: ${path}`);
    // Just downloaded, so this read does not wait, whatever the file's size on disk says.
    const text = await disk.read(path);
    const same = await still(path, stamp);
    if (closed) return false;
    const kept = copies.get(path);
    if (same) copies.put(path, text, stamp); // changed while read: the look that follows copies it
    return kept !== undefined && kept.text !== text;
  }

  async function start(path: string) {
    running++;
    const stale = (await disk.download(path).catch(() => false))
      ? await arrive(path).catch(() => null)
      : null;
    // A file that is gone is not one to try again.
    const gone = stale === null && (await disk.stat(path).catch(() => null)) === null;
    running--;
    if (closed) return;
    const job = jobs.get(path)!;
    jobs.delete(path);
    run.done++;
    if (stale !== null) tell.arrived(path, stale);
    else {
      fetched.get(path)?.pop(); // a fetch that failed is not the Mac taking a download away
      if (!gone) {
        // Offline, most likely: what failed waits for the next try, rather than fail over and over.
        failed.add(path);
        tryLater();
      }
    }
    job.settle(stale !== null);
    if (running || waiting.length) tell.progress({ ...run });
    else {
      run = { done: 0, total: 0 };
      tell.progress(null);
    }
    pump();
  }

  function pump() {
    while (running < parallel && waiting.length) void start(waiting.shift()!);
  }

  /** Resolves once `path` is on this Mac, or false when it could not be downloaded. `first` for one an open waits on. */
  function download(path: string, first = false): Promise<boolean> {
    if (closed) return Promise.resolve(false);
    const queued = jobs.get(path);
    if (queued && !first) return queued.done;
    if (first) failed.delete(path);
    else if (failed.has(path)) return Promise.resolve(false); // its next try is already set
    if (!queued && !first) {
      const times = (fetched.get(path) ?? []).filter((at) => now() - at < AGAIN_WITHIN);
      if (times.length >= AGAIN) return Promise.resolve(false);
      fetched.set(path, [...times, now()]);
    }
    const at = waiting.indexOf(path);
    if (queued && at === -1) return queued.done; // already on its way
    if (queued) waiting.splice(at, 1);
    else {
      let settle!: (ok: boolean) => void;
      const done = new Promise<boolean>((resolve) => (settle = resolve));
      jobs.set(path, { done, settle });
      run.total++;
      tell.progress({ ...run });
    }
    // An open never queues behind the background downloads.
    if (first) void start(path);
    else {
      waiting.push(path);
      pump();
    }
    return jobs.get(path)!.done;
  }

  /** The file at `path` as it is on this Mac now, to copy; one that is online-only is downloaded instead. */
  async function readOne(path: string) {
    const stamp = await disk.stat(path);
    if (!stamp) return null;
    if (stamp.online) return void download(path);
    const text = await disk.read(path);
    // Changed while read: the text is not that stamp's, and the change's own look copies it.
    return (await still(path, stamp)) ? { path, text, ...stamp } : undefined;
  }
  /** Copies these files as they are on this Mac now, in one write, and forgets those that are gone. */
  async function refresh(paths: readonly string[]) {
    const read = await Promise.all(paths.map((path) => readOne(path).catch(() => undefined)));
    if (closed) return;
    copies.putAll(read.filter((row) => !!row));
    const gone = paths.filter((_, i) => read[i] === null);
    if (gone.length) copies.drop(gone);
  }

  return {
    /**
     * The text of the Note or Drawing at `path`, for opening it. Never waits on the cloud unless
     * Neuron has not had the text yet: then its download goes ahead of every other, and the open
     * waits through each try that fails (offline, most likely) until the file is here or gone.
     */
    async read(path: string): Promise<string> {
      const stamp = await disk.stat(path);
      if (!stamp?.online) {
        const text = await disk.read(path); // gone: this says so
        const kept = stamp && copies.stamp(path);
        if (
          stamp &&
          (kept?.modified !== stamp.modified || kept.size !== stamp.size) &&
          (await still(path, stamp)) &&
          !closed
        )
          copies.put(path, text, stamp);
        return text;
      }
      const kept = copies.get(path);
      if (kept) {
        void download(path, true);
        return kept.text;
      }
      while (!(await download(path, true))) {
        // A try that failed is not an unreadable Note: only one that is gone ends the wait.
        if (closed || !(await disk.stat(path).catch(() => null)))
          throw new Error(`Not downloaded: ${path}`);
        tryLater();
        await new Promise<void>((again) => retried.push(again));
        if (closed) throw new Error(`Not downloaded: ${path}`);
      }
      return disk.read(path);
    },

    /**
     * What the file at `path` holds now, for a save to compare with what it expects, without
     * main reading an online-only file: one on this Mac is read; an online-only one unchanged
     * since its copy was taken (the same date and size) holds what the copy does; any other is
     * downloaded first, ahead of every other, and the save fails when it cannot be. Null when the
     * file is gone or cannot be read.
     */
    async current(path: string): Promise<string | null> {
      const stamp = await disk.stat(path);
      if (!stamp) return null;
      if (stamp.online) {
        const kept = copies.get(path);
        if (kept && kept.modified === stamp.modified && kept.size === stamp.size) return kept.text;
        if (!(await download(path, true))) throw new Error(`Not downloaded: ${path}`);
      }
      return disk.read(path).catch(() => null);
    },

    /** Whether Neuron has a copy of the text at `path`, to open or read in place of an online-only file. */
    has: (path: string) => copies.stamp(path) !== undefined,
    /** The kept copy of the text at `path`, if any. Unlike `read`, it asks for nothing. */
    kept: (path: string) => copies.get(path)?.text,

    /**
     * Brings the copies in line with the Notebook as just read. `items` are its Notes and Drawings,
     * wherever they are; `online` the online-only files of any kind, which are all downloaded, the
     * Notes and Drawings first and the latest changed of them first. The copying, which reads every
     * Note changed since the last time, waits for `after`: the Search index reads the same files.
     */
    async keep(
      items: readonly { path: string; modified: number }[],
      online: ReadonlySet<string>,
      after: Promise<unknown> = Promise.resolve(),
    ) {
      const live = new Set(items.map((item) => item.path));
      const away = items.filter((item) => online.has(item.path));
      for (const { path } of away.sort((a, b) => b.modified - a.modified)) void download(path);
      for (const path of online) if (!live.has(path)) void download(path);
      await after.catch(() => {});
      if (closed) return;
      const known = copies.stamps();
      const gone = [...known.keys()].filter((path) => !live.has(path));
      if (gone.length) copies.drop(gone);
      const stale = items
        .filter((item) => !online.has(item.path) && known.get(item.path) !== item.modified)
        .map((item) => item.path);
      for (let i = 0; i < stale.length && !closed; i += BATCH) {
        await refresh(stale.slice(i, i + BATCH));
        await new Promise(setImmediate);
      }
    },

    /** Downloads these files in the background: cloud sync took their downloads away, or they are new. */
    fetch(paths: readonly string[]) {
      for (const path of paths) void download(path);
    },

    /**
     * Neuron saved `text` to the Note or Drawing at `path`, which gave the file the date `modified`.
     * The copy takes its stamp from the write, never from the file after it: a change landing since
     * has another date, so the copy is not taken for it.
     */
    wrote(path: string, text: string, modified: number) {
      if (!closed) copies.put(path, text, { modified, size: Buffer.byteLength(text) });
    },

    /** These Notes and Drawings changed on disk, or Neuron wrote them without their date: their copies are read again. */
    refresh: async (paths: readonly string[]) => {
      if (paths.length) await refresh(paths);
    },

    /** Each Note, Drawing or Folder at a `from` of `pairs` is now at its `to`. */
    moved: (pairs: readonly (readonly [string, string])[]) => {
      if (pairs.length) copies.moved(pairs);
    },

    /** These Notes and Drawings are gone from the Notebook. */
    gone: (paths: readonly string[]) => {
      if (paths.length) copies.drop(paths);
    },

    close() {
      closed = true;
      clearTimeout(retry);
      // Nothing is left waiting: an open or a save on a download ends here.
      for (const job of jobs.values()) job.settle(false);
      for (const go of retried.splice(0)) go();
      copies.close();
    },
  };
}
