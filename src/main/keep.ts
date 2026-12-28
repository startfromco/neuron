import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { movedPath, through } from '../shared/links';
import { kindOf, type Moved } from '../shared/notebook';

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
/** Reads of a file for its copy before giving up on one that keeps changing under them: it is being written. */
const TRIES = 3;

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
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -500');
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

/**
 * Where the copies go after Neuron's own moves, each [path before, path now]: every Note and
 * Drawing a move names goes by name, as a clash may have renamed it. A move that names no Drawings
 * (a rename, a move) takes whatever else its Folder holds along; one that names them (archive,
 * trash, restore) may leave items behind in a Folder that merged, so nothing else follows.
 */
export function copyMoves(moved: readonly Moved[]): (readonly [string, string])[] {
  return moved
    .flatMap((done) => [
      ...done.notes.map(
        (note, i) => [note, done.after?.[i] ?? movedPath(note, done.from, done.to)] as const,
      ),
      ...(done.jsons
        ? done.jsons.map((now, i) => [done.jsonsBefore?.[i] ?? now, now] as const)
        : [[done.from, done.to] as const]),
    ])
    .filter(([from, to]) => from !== to);
}

export type Disk = {
  /** Every call may reject for a file it cannot look at; only a file that is gone is null (`stat`) or ENOENT (`read`). */
  /** A file's date and size without reading it, and whether it is online-only; null when it is gone. */
  stat: (path: string) => Promise<(Stamp & { online: boolean }) | null>;
  /** A file's text. Reading an online-only file waits on the cloud, so the keeper never does. */
  read: (path: string) => Promise<string>;
  /** Downloads an online-only file, however long that takes; false when it could not, or when `stop` ended it. */
  download: (path: string, stop: AbortSignal) => Promise<boolean>;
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
  /** Ends the downloads under way when the keeper closes. */
  const stop = new AbortController();
  /**
   * The moves and removals, counted, each with the paths it touched (both ends of a move): a read
   * begun before one that touched its path, or a Folder above it, may be of a file that is somewhere
   * else now. Only the latest are remembered; a read older than all of them counts as touched.
   */
  let shifts = 0;
  const shifted: { at: number; paths: readonly string[] }[] = [];
  const SHIFTS_KEPT = 256;
  function shift(paths: readonly string[]) {
    shifted.push({ at: ++shifts, paths });
    if (shifted.length > SHIFTS_KEPT) shifted.shift();
  }
  const under = (path: string, top: string) => path === top || path.startsWith(`${top}/`);
  function touched(path: string, since: number) {
    if (since === shifts) return false;
    if (!shifted.length || shifted[0]!.at > since + 1) return true;
    return shifted.some(({ at, paths }) => at > since && paths.some((top) => under(path, top)));
  }

  /** Sets the next try of what failed, unless one is already set. */
  function tryLater() {
    if (closed) return;
    retry ??= setTimeout(() => {
      retry = undefined;
      const again = [...failed];
      failed.clear();
      again.forEach((path) => void download(path));
      for (const go of retried.splice(0)) go();
    }, retryMs);
  }

  /**
   * Each taking of a copy, counted by path as it begins: a read of the file for one, or Neuron's
   * own save. A taking stores its copy unless one that began later has stored already, so a read
   * that began before a save, or before a later read, never replaces the newer copy with what it
   * saw, and one whose later read failed still stores.
   */
  const takes = new Map<string, number>();
  /** The turn of the copy each path holds now (or of its removal). */
  const stored = new Map<string, number>();
  const begin = (path: string) => {
    const turn = (takes.get(path) ?? 0) + 1;
    takes.set(path, turn);
    return turn;
  };
  const newest = (path: string, turn: number) => turn > (stored.get(path) ?? 0);
  /** Keeps `text`, read in `turn` under `stamp`, as the copy of `path`, unless a newer one is kept. */
  function keepCopy(path: string, turn: number, text: string, stamp: Stamp) {
    if (!newest(path, turn)) return;
    stored.set(path, turn);
    copies.put(path, text, stamp);
  }
  const same = (a: Stamp, b: Stamp) => a.modified === b.modified && a.size === b.size;

  /**
   * The text of the file at `path`, found as `stamp`, and the stamp it held that text under: read
   * again when the file changed under the read, since no one else may look at it again (a file
   * touched keeps its text, and the Archive and Trash are not watched). The stamp is null for a file
   * that will not hold still or went away: its copy waits for the next look.
   */
  async function steady(
    path: string,
    stamp: Stamp,
  ): Promise<{ text: string; stamp: Stamp | null }> {
    let text = '';
    for (let tries = 0; tries < TRIES; tries++) {
      text = await disk.read(path);
      const now = await disk.stat(path).catch(() => null);
      if (!now) break;
      if (same(now, stamp)) return { text, stamp: { modified: now.modified, size: now.size } };
      stamp = now;
    }
    return { text, stamp: null };
  }

  /** Copies the Note or Drawing that arrived, and says whether a copy kept before differs from it. */
  async function arrive(path: string) {
    if (!kindOf(path)) return false;
    const turn = begin(path);
    const since = shifts;
    const stamp = await disk.stat(path);
    if (!stamp) throw new Error(`Gone: ${path}`);
    // Just downloaded, so this read does not wait, whatever the file's size on disk says.
    const read = await steady(path, stamp);
    if (closed) return false;
    const kept = copies.get(path);
    // Moved or removed under the read: the path may name another file now, so it is looked at again.
    if (touched(path, since)) void refresh([path]).catch(() => {});
    else if (read.stamp) keepCopy(path, turn, read.text, read.stamp);
    return kept !== undefined && kept.text !== read.text;
  }

  async function start(path: string) {
    running++;
    const stale = (await disk.download(path, stop.signal).catch(() => false))
      ? await arrive(path).catch(() => null)
      : null;
    // A file that is gone is not one to try again.
    const gone = stale === null && (await disk.stat(path).catch(() => undefined)) === null;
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
    const read = await steady(path, stamp);
    return read.stamp ? { path, text: read.text, ...read.stamp } : undefined;
  }
  /** Copies these files as they are on this Mac now, in one write, and forgets those that are gone. */
  async function refresh(paths: readonly string[], tries = TRIES): Promise<void> {
    const since = shifts;
    const turns = paths.map(begin);
    const read = await Promise.all(paths.map((path) => readOne(path).catch(() => undefined)));
    if (closed) return;
    // Moved or removed since these reads began: a path may name another file now, so it is looked at again.
    const moved = paths.filter((path) => touched(path, since));
    // Saved by Neuron, or read again and kept, since this read began: that copy is the newer one.
    const fresh = paths.map(
      (path, i) => read[i] !== undefined && !moved.includes(path) && newest(path, turns[i]!),
    );
    paths.forEach((path, i) => fresh[i] && stored.set(path, turns[i]!));
    copies.putAll(read.flatMap((row, i) => (row && fresh[i] ? [row] : [])));
    const gone = paths.filter((_, i) => fresh[i] && read[i] === null);
    if (gone.length) copies.drop(gone);
    if (moved.length && tries > 1) await refresh(moved, tries - 1);
  }

  return {
    /**
     * The text of the Note or Drawing at `path`, for opening it. Never waits on the cloud unless
     * Neuron has not had the text yet: then its download goes ahead of every other, and the open
     * waits through each try that fails (offline, most likely) until the file is here or gone.
     * With `wait` false it fails then instead, and for a copy older than its file too: a text to
     * change is what the file holds now.
     */
    async read(path: string, wait = true): Promise<string> {
      const turn = begin(path);
      const since = shifts;
      const stamp = await disk.stat(path);
      if (!stamp?.online) {
        const text = await disk.read(path); // gone: this says so
        if (closed) return text;
        const kept = stamp && copies.stamp(path);
        if (stamp && !(kept && same(kept, stamp))) {
          const now = await disk.stat(path).catch(() => null);
          if (closed) return text;
          // Changed, moved or removed under the read: copied again, behind the open.
          if (!now || !same(now, stamp) || touched(path, since))
            void refresh([path]).catch(() => {});
          else keepCopy(path, turn, text, stamp);
        }
        return text;
      }
      if (closed) throw new Error(`Not downloaded: ${path}`);
      const kept = copies.get(path);
      if (!wait || kept) void download(path, true);
      if (kept && (wait || same(kept, stamp))) return kept.text;
      if (!wait) throw new Error(`Not downloaded: ${path}`);
      while (!(await download(path, true))) {
        // A try that failed is not an unreadable Note: only one that is gone ends the wait.
        if (closed || (await disk.stat(path).catch(() => undefined)) === null)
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
     * downloaded first, ahead of every other, and the save fails when it cannot be, or when the
     * file cannot be read. Null only when the file is gone.
     */
    async current(path: string): Promise<string | null> {
      const stamp = await disk.stat(path);
      if (!stamp) return null;
      if (closed) throw new Error(`Not downloaded: ${path}`);
      if (stamp.online) {
        const kept = copies.get(path);
        if (kept && same(kept, stamp)) return kept.text;
        if (!(await download(path, true))) throw new Error(`Not downloaded: ${path}`);
      }
      // Only a file that is gone is null: one that cannot be read may hold a change, and the save fails.
      return disk.read(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
    },

    /** Whether Neuron has a copy of the text at `path`, to open or read in place of an online-only file. */
    has: (path: string) => copies.stamp(path) !== undefined,
    /** The kept copy of the text at `path` and the date its file had with it, if any. Unlike `read`, it asks for nothing. */
    kept: (path: string): { modified: number; text: string } | undefined => copies.get(path),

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
      // Not in the walk: gone, or made since the walk, which only the file itself can say.
      const missing = [...known.keys()].filter((path) => !live.has(path));
      const found = await Promise.all(
        missing.map((path) => disk.stat(path).catch(() => undefined)),
      );
      if (closed) return;
      const gone = missing.filter((_, i) => found[i] === null);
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
     * has another date, so the copy is not taken for it. Call it as the write ends, before anything
     * else can look at the file: a read begun after this is taken for the newer.
     */
    wrote(path: string, text: string, modified: number) {
      if (closed) return;
      keepCopy(path, begin(path), text, { modified, size: Buffer.byteLength(text) });
    },

    /** These Notes and Drawings changed on disk, or Neuron wrote them without their date: their copies are read again. */
    refresh: async (paths: readonly string[]) => {
      if (paths.length) await refresh(paths);
    },

    /** Each Note, Drawing or Folder at a `from` of `pairs` is now at its `to`. */
    moved: (pairs: readonly (readonly [string, string])[]) => {
      if (!pairs.length || closed) return;
      shift(pairs.flat());
      copies.moved(pairs);
    },

    /** These Notes and Drawings are gone from the Notebook. */
    gone: (paths: readonly string[]) => {
      if (!paths.length || closed) return;
      shift(paths);
      copies.drop(paths);
    },

    close() {
      closed = true;
      clearTimeout(retry);
      stop.abort();
      // Nothing is left waiting: an open or a save on a download ends here.
      for (const job of jobs.values()) job.settle(false);
      for (const go of retried.splice(0)) go();
      copies.close();
    },
  };
}
