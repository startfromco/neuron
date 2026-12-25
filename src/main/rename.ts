import { mkdir, readdir, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  jsonsIn,
  movedPath,
  notesIn,
  searchedIn,
  rewriteLinks,
  through,
  undoRewrites,
  type Edit,
} from '../shared/links';
import { textHash } from '../shared/hash';
import { resolverOf, type Resolver } from '../shared/resolver';
import { isBookmarked, removeProperty, setProperty } from '../shared/frontmatter';
import { readTodo, setBookmark, writeTodo } from '../shared/todo';
import {
  isIn,
  isJson,
  isSearched,
  isTodo,
  kindOf,
  nameOf,
  outermost,
  parentOf,
  type Moved,
} from '../shared/notebook';
import type { NotebookIndex } from './notebook-index';
import { readJson, readNote, readTree, renameItem, writeJson, writeNote } from './notebook';

/**
 * Marks `text` as about to be written to `path` by Neuron, before it is: the change detector then
 * never takes the write for an outside change, though the index is told of it only once the whole
 * action is done (`ownWrites` in `notebook-index.ts`).
 */
export type Own = (path: string, text: string) => void;
const unowned: Own = () => {};

/** What a move asks the Notebook index: that it holds every Note's Links, where Links resolve now, and which Notes a move would change; and `own`, which marks each Link rewrite as Neuron's own before it is written. It tells the index what moved through `moved`, once done. */
export type Links = Pick<NotebookIndex, 'linked' | 'resolver' | 'changedBy'> & { own?: Own };

/** One item of a move: the Note, Drawing or Folder at `path`, to go to `folder` as `name`. */
type Item = { path: string; folder: string; name: string };

/** Each move made, as its path before and its path now. */
type Pairs = [from: string, to: string][];

/**
 * Moves each of `items` in turn, then rewrites the Notes `sources` names (by their paths before) with
 * `rewrite`, each through the atomic save. A move that fails, or a source that cannot be read, moves
 * back what moved; a write that fails puts every file back and moves back what moved. When something
 * cannot be put back, it throws `PartlyDone` with what `report` makes of what stayed moved and the
 * texts that stayed written, by their paths now (#180).
 */
async function moveAndWrite(
  notebook: string,
  items: Item[],
  sources: (move: (p: string) => string) => string[],
  rewrite: (at: string, text: string, move: (p: string) => string) => string,
  own: Own,
  report: (stuck: Pairs, written: Record<string, string>) => Moved[],
) {
  const write = (path: string, text: string) => {
    own(path, text);
    return writeNote(notebook, path, text);
  };
  const done: Pairs = [];
  /** Moves back what moved, last first, past any that fails; gives what did not come back to its place. */
  const back = async () => {
    const stuck: Pairs = [];
    for (const [from, to] of done.toReversed()) {
      // A name taken meanwhile puts the item back beside it, under a number: that is not its place.
      const at = await renameItem(notebook, to, nameOf(from), parentOf(from)).catch(() => to);
      if (at !== from) stuck.unshift([from, at]);
    }
    return stuck;
  };
  /** Puts back what moved and throws `error`, as `PartlyDone` when anything stayed changed. */
  const undone = async (
    error: unknown,
    kept: string[] = [],
    texts: string[] = [],
  ): Promise<never> => {
    const stuck = await back();
    const now = through(stuck);
    const written = Object.fromEntries(kept.map((s, k) => [now(s), texts[k]!]));
    if (!stuck.length && !kept.length) throw error;
    throw new PartlyDone(error, report(stuck, written));
  };
  const list = await (async () => {
    for (const { path, folder, name } of items)
      done.push([path, await renameItem(notebook, path, name, folder)]);
    return sources(through(done));
  })().catch(undone);
  const move = through(done);
  const texts = await Promise.all(list.map((s) => readNote(notebook, move(s)))).catch(undone);
  const next = list.map((s, i) => rewrite(s, texts[i]!, move));
  const changed = list.flatMap((s, i) => (next[i] === texts[i] ? [] : [i]));
  const writes = await Promise.allSettled(changed.map((i) => write(move(list[i]!), next[i]!)));
  const failed = writes.find((w) => w.status === 'rejected');
  if (failed) {
    const restores = await Promise.allSettled(
      changed.map((i, k) =>
        writes[k]!.status === 'fulfilled' ? write(move(list[i]!), texts[i]!) : null,
      ),
    );
    // A rewrite written and not put back keeps its new text.
    const kept = changed.filter((_, k) => restores[k]!.status === 'rejected');
    return undone(
      failed.reason,
      kept.map((i) => list[i]!),
      kept.map((i) => next[i]!),
    );
  }
  const written = Object.fromEntries(changed.map((i) => [move(list[i]!), next[i]!]));
  return { done, written };
}

/** What a rename or move did, and the one step that undoes it. */
export type Renamed = Moved & { undo: () => Promise<Moved> };

/** What a batch Move did, item by item, and the one step that undoes all of it. */
export type MovedAll = {
  moved: Moved[];
  /** The Todos left as they were because their files failed their check (spec section 27). */
  skipped?: string[];
  undo: () => Promise<Moved[]>;
};

/**
 * Move (spec sections 6 and 13): puts each item in its Folder, under its name, all or none, and
 * rewrites in one pass every Link that would open a different Note: Links to them or to anything
 * under them, Links their Titles would take over, and their own. Every rewritten Note of the batch
 * rides on its first item's `written`. `notes` holds the Drawings that moved too.
 * The caller tells the Notebook index what moved, and what the undo moved.
 */
async function moveItems(notebook: string, items: Item[], links: Links): Promise<MovedAll> {
  await links.linked(); // straight after launch, the Links may not all be in yet (#177)
  const before = links.resolver();
  const edits = new Map<string, Edit[]>();
  let after: Resolver | undefined;
  // The Notes each item held, by its path before: one pass over the Notebook, not one per item.
  const held = new Map(items.map(({ path }) => [path, [] as string[]]));
  for (const n of before.paths) for (let at = n; at; at = parentOf(at)) held.get(at)?.push(n);
  const notesOf = (path: string) => held.get(path)!;
  const { done, written } = await moveAndWrite(
    notebook,
    items,
    (move) => links.changedBy(move),
    (at, text, move) => {
      after ??= resolverOf(before.paths.map(move));
      const result = rewriteLinks(text, at, move(at), move, before, after);
      edits.set(move(at), result.edits);
      return result.text;
    },
    links.own ?? unowned,
    (stuck, written) => movedOf(stuck, written, notesOf),
  );
  return {
    moved: movedOf(done, written, notesOf),
    async undo() {
      const undone = new Map(done.map(([from, to]) => [to, from]));
      /** The Notes an item held, by its path before the undo: the one it moved back from. */
      const heldAt = (path: string) => {
        const from = undone.get(path)!;
        return notesOf(from).map((n) => movedPath(n, from, path));
      };
      const back = await moveAndWrite(
        notebook,
        done.toReversed().map(([from, to]) => ({
          path: to,
          folder: parentOf(from),
          name: nameOf(from),
        })),
        () => Object.keys(written),
        (at, text) => undoRewrites(text, edits.get(at)!),
        links.own ?? unowned,
        (stuck, written) => movedOf(stuck, written, heldAt),
      );
      return movedOf(back.done, back.written, heldAt);
    },
  };
}

/**
 * What moves made, for the Notebook index: each item with the Notes it held (`notesOf` its path
 * before), and every rewritten Note riding on the first. With no item moved, each rewritten Note comes
 * as a move to itself, as a Bookmark does.
 */
function movedOf(
  pairs: Pairs,
  written: Record<string, string>,
  notesOf: (path: string) => string[],
): Moved[] {
  if (!pairs.length)
    return Object.entries(written).map(([path, text]) => ({
      from: path,
      to: path,
      notes: [],
      written: { [path]: text },
    }));
  return pairs.map(([from, to], i) => ({
    from,
    to,
    notes: notesOf(from),
    written: i ? {} : written,
  }));
}

/** Move of one Note, Drawing or Folder into `folder`, as `name`: rename and archive share it. */
export async function move(
  notebook: string,
  path: string,
  folder: string,
  links: Links,
  name = nameOf(path),
): Promise<Renamed> {
  const { moved, undo } = await moveItems(notebook, [{ path, folder, name }], links);
  return { ...moved[0]!, undo: async () => (await undo())[0]! };
}

/** Move of a Selection: each of `paths` into `folder` as one batch, leaving out anything inside a Folder that moves too. */
export const moveAll = (notebook: string, paths: string[], folder: string, links: Links) =>
  moveItems(
    notebook,
    outermost(paths).map((path) => ({ path, folder, name: nameOf(path) })),
    links,
  );

/**
 * A batch that failed, for `reason`, and could not put everything back: `moved` is what moved and
 * stayed so, for the Notebook index. It reads as its reason, and `why` gives the reason.
 */
export class PartlyDone extends Error {
  constructor(
    readonly reason: unknown,
    readonly moved: Moved[],
  ) {
    super(reason instanceof Error ? reason.message : String(reason), { cause: reason });
  }
}

/** What a failed batch or undo left moved, to tell the Notebook index: nothing, unless it was partly done. */
export const stillMoved = (error: unknown) => (error instanceof PartlyDone ? error.moved : []);

/**
 * Archive, Unarchive, Trash or Restore of a Selection: `step` on each of `paths` in turn, all or
 * none. A failure undoes the steps done, last first; the one undo undoes them all the same way.
 * Either throws `PartlyDone` when an undo fails: past it, the rest are still undone.
 */
export async function batch(
  paths: string[],
  step: (path: string) => Promise<Renamed>,
): Promise<MovedAll> {
  const moved: Moved[] = [];
  const undos: (() => Promise<Moved>)[] = [];
  /** Every undo, last first, past any that fails, as `moveAndWrite` moves back: what came back, what did not, and the first failure. */
  const back = async () => {
    const list: Moved[] = [];
    const kept: Moved[] = [];
    let failure: unknown;
    for (let i = undos.length - 1; i >= 0; i--)
      await undos[i]!().then(
        (m) => void list.push(m),
        (error: unknown) => {
          if (!kept.length) failure = error;
          kept.unshift(moved[i]!);
        },
      );
    return { list, kept, failure };
  };
  try {
    for (const path of outermost(paths)) {
      const { undo, ...done } = await step(path);
      moved.push(done);
      undos.push(undo);
    }
  } catch (error) {
    const { kept } = await back();
    throw kept.length ? new PartlyDone(error, kept) : error;
  }
  return {
    moved,
    async undo() {
      const { list, kept, failure } = await back();
      if (kept.length) throw new PartlyDone(failure, list);
      return list;
    },
  };
}

/** A Note's or Todo's text, whichever `path` names. */
const readText = (notebook: string, path: string) =>
  (isTodo(path) ? readJson : readNote)(notebook, path);
/** Whether `text`, the Note's or Todo's at `path`, holds a Bookmark. */
const bookmarkedIn = (path: string, text: string) =>
  isTodo(path) ? readTodo(text).todo?.bookmark === true : isBookmarked(text);
/** `text` with its Bookmark set or removed: a Note's `bookmark` line, a Todo's `bookmark` entry. */
function withBookmark(path: string, text: string, on: boolean) {
  if (!isTodo(path))
    return on ? setProperty(text, 'bookmark', 'true') : removeProperty(text, 'bookmark');
  const read = readTodo(text);
  // A Todo that fails its check is never written to (spec section 27).
  return read.fault || read.todo.bookmark === on ? text : writeTodo(setBookmark(read.todo, on));
}

/**
 * Bookmarking a Selection: the Notes and Todos in `paths`, a Folder covering its own, Drawings
 * skipped, all bookmarked if any is not a Bookmark yet, else every Bookmark removed. All or none,
 * but for the Todos that cannot change, which it names; undo puts back only each one's Bookmark.
 * Each comes back as a move to itself with its new text written, each write marked with `own` before
 * it is made.
 */
export async function bookmarkAll(
  notebook: string,
  paths: string[],
  own: Own = unowned,
): Promise<MovedAll> {
  const notes = new Set<string>();
  for (const path of outermost(paths))
    if (!kindOf(path)) {
      for (const n of searchedIn(await readTree(notebook, [], path))) notes.add(n);
    } else if (isSearched(path)) notes.add(path);
  const list = [...notes];
  const texts = await Promise.all(list.map((p) => readText(notebook, p)));
  // A Todo that fails its check is skipped, so it has no say in which way the rest go.
  const skipped = new Set(list.filter((path, i) => isTodo(path) && readTodo(texts[i]!).fault));
  if (list.length && skipped.size === list.length) throw new Unchangeable();
  const on = !texts.every((text, i) => skipped.has(list[i]!) || bookmarkedIn(list[i]!, text));
  /** Writes `next` of each Note or Todo whose text it changes; a failure writes back those done before it throws. */
  const write = async (
    at: string[],
    now: string[],
    next: (path: string, text: string) => string,
  ) => {
    const done: Moved[] = [];
    const put = (path: string, text: string, expected?: string) =>
      (isTodo(path) ? writeJson : writeNote)(notebook, path, text, expected);
    try {
      for (const [i, path] of at.entries()) {
        const text = next(path, now[i]!);
        if (text === now[i]) continue;
        own(path, text);
        if ((await put(path, text, await textHash(now[i]!))) === false)
          throw Object.assign(new Error('changed on disk'), { code: 'EBUSY' });
        done.push({ from: path, to: path, notes: [], written: { [path]: text } });
      }
    } catch (error) {
      for (const d of done) {
        const was = now[at.indexOf(d.from)]!;
        own(d.from, was);
        await put(d.from, was).catch(() => {});
      }
      throw error;
    }
    return done;
  };
  const moved = await write(list, texts, (path, text) => withBookmark(path, text, on));
  return {
    moved,
    ...(skipped.size ? { skipped: [...skipped] } : {}),
    async undo() {
      const at = moved.map((m) => m.from);
      const now = await Promise.all(at.map((p) => readText(notebook, p)));
      return write(at, now, (path, text) => withBookmark(path, text, !on));
    },
  };
}

/** Rename (spec sections 6 and 13): a move that keeps the Folder. */
export const rename = (notebook: string, path: string, name: string, links: Links) =>
  move(notebook, path, parentOf(path), links, name);

/** What an archive or unarchive did, with each moved Note's and Drawing's path now; Trash and Restore reuse it. */
export type Mirrored = Moved & {
  drawings: string[];
  drawingsBefore: string[];
  undo: () => Promise<Moved & { drawings: string[]; drawingsBefore: string[] }>;
};

/**
 * Moves each `[path, dest]` to `dest`, making Folders as needed. A Folder already at `dest` takes in
 * the incoming one child by child; a clash gets a number, so nothing is overwritten. Returns the
 * renames done; on a failure they are put back before it throws.
 */
async function shift(notebook: string, pairs: [string, string][]) {
  const done: [string, string][] = [];
  const place = async (path: string, dest: string): Promise<void> => {
    const there = await stat(join(notebook, dest)).catch(() => null);
    if (!kindOf(path) && there?.isDirectory()) {
      for (const entry of await readdir(join(notebook, path)))
        // shortcut: dot files (a Finder .DS_Store) stay behind and keep the old Folder; clear them if it shows.
        if (!entry.startsWith('.')) await place(`${path}/${entry}`, `${dest}/${entry}`);
      return rmdir(join(notebook, path)).catch(() => {});
    }
    await mkdir(join(notebook, parentOf(dest)), { recursive: true });
    done.push([path, await renameItem(notebook, path, nameOf(dest), parentOf(dest))]);
  };
  try {
    for (const [path, dest] of pairs) await place(path, dest);
  } catch (error) {
    await shift(
      notebook,
      done.reverse().map(([a, b]) => [b, a]),
    ).catch(() => {});
    throw error;
  }
  return done;
}

/**
 * Archive and Unarchive (spec section 14), and Trash and Restore after them: moves the Note or Folder
 * at `path`, under the root `from` ('' the Notebook), to the same place under `to`. Links are left as
 * written. The caller tells the Notebook index what moved: Notes that left the Notebook no longer
 * link, and those that came back are read again.
 */
export async function mirror(
  notebook: string,
  path: string,
  from: string,
  to: string,
): Promise<Mirrored> {
  const rest = from ? path.slice(from.length + 1) : path;
  const dest = to ? `${to}/${rest}` : rest;
  const tree = kindOf(path) ? null : await readTree(notebook, [], path);
  const notes = tree ? notesIn(tree) : kindOf(path) === 'note' ? [path] : [];
  const drawings = tree ? jsonsIn(tree) : isJson(path) ? [path] : [];
  const run = async (
    root: string,
    into: string,
    pairs: [string, string][],
    notes: string[],
    drawings: string[],
  ) => {
    const done = await shift(notebook, pairs);
    const where = (n: string) => {
      const pair = done.find(([f]) => movedPath(n, f, '\0') !== n);
      return pair ? movedPath(n, pair[0], pair[1]) : n;
    };
    const after = notes.map(where);
    const movedDrawings = drawings.map(where);
    // Where `root` went: renamed whole, or the Folder it merged into.
    const whole = done.length === 1 && done[0]![0] === root;
    const at = whole ? done[0]![1] : into;
    return { done, after, drawings: movedDrawings, at };
  };
  const there = await run(path, dest, [[path, dest]], notes, drawings);
  return {
    from: path,
    to: there.at,
    notes,
    written: {},
    after: there.after,
    drawings: there.drawings,
    drawingsBefore: drawings,
    async undo() {
      const back = await run(
        there.at,
        path,
        there.done.toReversed().map(([a, b]) => [b, a]),
        there.after,
        there.drawings,
      );
      // The mirror's Folders made for it, now empty, go too; a Folder that still holds anything stays.
      if (to)
        for (const [, was] of there.done)
          for (let p = parentOf(was); isIn(to, p); p = parentOf(p))
            if (
              !(await rmdir(join(notebook, p)).then(
                () => true,
                () => false,
              ))
            )
              break;
      return {
        from: there.at,
        to: back.at,
        notes: there.after,
        written: {},
        after: back.after,
        drawings: back.drawings,
        drawingsBefore: there.drawings,
      };
    },
  };
}

/** Every file an action was to write is a Todo that failed its check, so none was. */
class Unchangeable extends Error {}

/** Why a rename, move, archive, trash or Bookmark failed, for the quiet line. */
export function why(error: unknown): string {
  if (error instanceof PartlyDone) return why(error.reason);
  if (error instanceof Unchangeable) return 'these Todos can’t be changed here';
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')
    return 'it is locked by another app';
  // macOS refuses to read an online-only file it may not download now with EDEADLK.
  if (code === 'EDEADLK' || code === 'ETIMEDOUT') return 'it is not downloaded yet';
  if (code === 'ENOENT') return 'it is no longer there';
  return 'something went wrong';
}
