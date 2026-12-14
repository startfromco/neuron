import { mkdir, readdir, rmdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  drawingsIn,
  movedPath,
  notesIn,
  rewriteLinks,
  undoRewrites,
  type Edit,
} from '../shared/links';
import { isFavourite, removeProperty, setProperty } from '../shared/frontmatter';
import { isIn, kindOf, nameOf, outermost, parentOf, type Moved } from '../shared/notebook';
import type { linkIndex } from './links';
import { readNote, readTree, renameItem, writeNote } from './notebook';

type Links = ReturnType<typeof linkIndex>;

/** One item of a move: the Note, Drawing or Folder at `path`, to go to `folder` as `name`. */
type Item = { path: string; folder: string; name: string };

/** Maps a path through `pairs` of [from, to] that do not nest: the one at it or above it moves it. */
const through = (pairs: [string, string][]) => {
  const tos = new Map(pairs);
  return (p: string) => {
    for (let at = p; at; at = parentOf(at)) {
      const to = tos.get(at);
      if (to !== undefined) return to + p.slice(at.length);
    }
    return p;
  };
};

/**
 * Moves each of `items` in turn, then rewrites the Notes `sources` names (by their paths before) with
 * `rewrite`, each through the atomic save. A move that fails, or a source that cannot be read, moves
 * back what moved; a write that fails puts every file back and moves back what moved.
 */
async function moveAndWrite(
  notebook: string,
  items: Item[],
  sources: (move: (p: string) => string) => string[],
  rewrite: (at: string, text: string, move: (p: string) => string) => string,
) {
  const done: [string, string][] = [];
  const back = async () => {
    for (const [from, to] of done.toReversed())
      await renameItem(notebook, to, nameOf(from), parentOf(from)).catch(() => {});
  };
  const list = await (async () => {
    for (const { path, folder, name } of items)
      done.push([path, await renameItem(notebook, path, name, folder)]);
    return sources(through(done));
  })().catch(async (error: unknown) => {
    await back();
    throw error;
  });
  const move = through(done);
  const texts = await Promise.all(list.map((s) => readNote(notebook, move(s)))).catch(
    async (error: unknown) => {
      await back();
      throw error;
    },
  );
  const next = list.map((s, i) => rewrite(s, texts[i]!, move));
  const changed = list.flatMap((s, i) => (next[i] === texts[i] ? [] : [i]));
  const writes = await Promise.allSettled(
    changed.map((i) => writeNote(notebook, move(list[i]!), next[i]!)),
  );
  const failed = writes.find((w) => w.status === 'rejected');
  if (failed) {
    await Promise.allSettled(
      changed.map((i, k) =>
        writes[k]!.status === 'fulfilled' ? writeNote(notebook, move(list[i]!), texts[i]!) : null,
      ),
    );
    await back();
    throw failed.reason;
  }
  const written = Object.fromEntries(changed.map((i) => [move(list[i]!), next[i]!]));
  return { done, written };
}

/** What a rename or move did, and the one step that undoes it. */
export type Renamed = Moved & { undo: () => Promise<Moved> };

/** What a batch Move did, item by item, and the one step that undoes all of it. */
export type MovedAll = { moved: Moved[]; undo: () => Promise<Moved[]> };

/**
 * Move (spec sections 6 and 13): puts each item in its Folder, under its name, all or none, and
 * rewrites in one pass every Link that would open a different Note: Links to them or to anything
 * under them, Links their Titles would take over, and their own. Keeps `links` current. Every
 * rewritten Note of the batch rides on its first item's `written`.
 */
async function moveItems(notebook: string, items: Item[], links: Links): Promise<MovedAll> {
  const before = links.linkables();
  const notesOf = (path: string) => before.filter((n) => movedPath(n, path, '\0') !== n);
  const edits = new Map<string, Edit[]>();
  let after: string[] | undefined;
  const { done, written } = await moveAndWrite(
    notebook,
    items,
    (move) => links.changedBy(move),
    (at, text, move) => {
      after ??= before.map(move);
      const result = rewriteLinks(text, at, move(at), move, before, after);
      edits.set(move(at), result.edits);
      return result.text;
    },
  );
  const follow = (pairs: [string, string][], texts: Record<string, string>) => {
    for (const [from, to] of pairs) links.moved(from, to);
    for (const [p, text] of Object.entries(texts)) links.saved(p, text);
  };
  follow(done, written);
  return {
    moved: done.map(([from, to], i) => ({
      from,
      to,
      notes: notesOf(from),
      written: i ? {} : written,
    })),
    async undo() {
      const undone = done.toReversed();
      const back = await moveAndWrite(
        notebook,
        undone.map(([from, to]) => ({ path: to, folder: parentOf(from), name: nameOf(from) })),
        () => Object.keys(written),
        (at, text) => undoRewrites(text, edits.get(at)!),
      );
      follow(back.done, back.written);
      return back.done.map(([from, to], i) => ({
        from,
        to,
        notes: notesOf(undone[i]![0]).map((n) => movedPath(n, undone[i]![0], from)),
        written: i ? {} : back.written,
      }));
    },
  };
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
 * Archive, Unarchive, Trash or Restore of a Selection: `step` on each of `paths` in turn, all or
 * none. A failure undoes the steps done, last first; the one undo undoes them all the same way.
 */
export async function batch(
  paths: string[],
  step: (path: string) => Promise<Renamed>,
): Promise<MovedAll> {
  const moved: Moved[] = [];
  const undos: (() => Promise<Moved>)[] = [];
  /** Every undo, last first, past any that fails, as `moveAndWrite` moves back; then the first failure. */
  const back = async () => {
    const list: Moved[] = [];
    const failed: unknown[] = [];
    for (const undo of undos.toReversed())
      await undo().then(
        (m) => void list.push(m),
        (e: unknown) => void failed.push(e),
      );
    if (failed.length) throw failed[0];
    return list;
  };
  try {
    for (const path of outermost(paths)) {
      const { undo, ...done } = await step(path);
      moved.push(done);
      undos.push(undo);
    }
  } catch (error) {
    await back().catch(() => {});
    throw error;
  }
  return { moved, undo: back };
}

/**
 * Favourite of a Selection: the Notes in `paths`, a Folder covering its own, Drawings skipped, all
 * favourited if any is not a Favourite yet, else all unfavourited. All or none; undo puts back only
 * each Note's `favourite` line. Each Note comes back as a move to itself with its new text written.
 */
export async function favouriteAll(notebook: string, paths: string[]): Promise<MovedAll> {
  const notes = new Set<string>();
  for (const path of outermost(paths))
    if (!kindOf(path)) for (const n of notesIn(await readTree(notebook, [], path))) notes.add(n);
    else if (kindOf(path) === 'note') notes.add(path);
  const list = [...notes];
  const texts = await Promise.all(list.map((p) => readNote(notebook, p)));
  const on = !texts.every(isFavourite);
  const set = (text: string, favourite: boolean) =>
    favourite ? setProperty(text, 'favourite', 'true') : removeProperty(text, 'favourite');
  /** Writes `next` of each Note whose text it changes; a failure writes back those done before it throws. */
  const write = async (at: string[], now: string[], next: (text: string, i: number) => string) => {
    const done: Moved[] = [];
    try {
      for (const [i, path] of at.entries()) {
        const text = next(now[i]!, i);
        if (text === now[i]) continue;
        if (!(await writeNote(notebook, path, text, now[i])))
          throw Object.assign(new Error('changed on disk'), { code: 'EBUSY' });
        done.push({ from: path, to: path, notes: [], written: { [path]: text } });
      }
    } catch (error) {
      for (const d of done)
        await writeNote(notebook, d.from, now[at.indexOf(d.from)]!).catch(() => {});
      throw error;
    }
    return done;
  };
  const moved = await write(list, texts, (text) => set(text, on));
  return {
    moved,
    async undo() {
      const at = moved.map((m) => m.from);
      const now = await Promise.all(at.map((p) => readNote(notebook, p)));
      return write(at, now, (text) => set(text, !on));
    },
  };
}

/** Rename (spec sections 6 and 13): a move that keeps the Folder. */
export const rename = (notebook: string, path: string, name: string, links: Links) =>
  move(notebook, path, parentOf(path), links, name);

/** What an archive or unarchive did, with each moved Note's and Drawing's path now; Trash and Restore reuse it. */
export type Mirrored = Moved & {
  drawings: string[];
  undo: () => Promise<Moved & { drawings: string[] }>;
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
 * written; its Notes leave `links` when `to` is not the Notebook and rejoin it when it is.
 */
export async function mirror(
  notebook: string,
  path: string,
  from: string,
  to: string,
  links: Links,
): Promise<Mirrored> {
  const rest = from ? path.slice(from.length + 1) : path;
  const dest = to ? `${to}/${rest}` : rest;
  const tree = kindOf(path) ? null : await readTree(notebook, [], path);
  const notes = tree ? notesIn(tree) : kindOf(path) === 'note' ? [path] : [];
  const drawings = tree ? drawingsIn(tree) : kindOf(path) === 'drawing' ? [path] : [];
  const run = async (
    root: string,
    into: string,
    pairs: [string, string][],
    notes: string[],
    drawings: string[],
    toRoot: string,
  ) => {
    const done = await shift(notebook, pairs);
    const where = (n: string) => {
      const pair = done.find(([f]) => movedPath(n, f, '\0') !== n);
      return pair ? movedPath(n, pair[0], pair[1]) : n;
    };
    const after = notes.map(where);
    const movedDrawings = drawings.map(where);
    if (toRoot) links.gone(root);
    else {
      for (const p of after) links.saved(p, await readNote(notebook, p).catch(() => ''));
      for (const p of movedDrawings) links.saved(p, ''); // Links resolve to a Drawing; it holds none
    }
    // Where `root` went: renamed whole, or the Folder it merged into.
    const whole = done.length === 1 && done[0]![0] === root;
    const at = whole ? done[0]![1] : into;
    return { done, after, drawings: movedDrawings, at };
  };
  const there = await run(path, dest, [[path, dest]], notes, drawings, to);
  return {
    from: path,
    to: there.at,
    notes,
    written: {},
    after: there.after,
    drawings: there.drawings,
    async undo() {
      const back = await run(
        there.at,
        path,
        there.done.toReversed().map(([a, b]) => [b, a]),
        there.after,
        there.drawings,
        from,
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
      };
    },
  };
}

/** Why a rename, move, archive or trash failed, for the quiet line. */
export function why(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')
    return 'it is locked by another app';
  // macOS refuses to read an online-only file it may not download now with EDEADLK.
  if (code === 'EDEADLK' || code === 'ETIMEDOUT') return 'it is not downloaded yet';
  if (code === 'ENOENT') return 'it is no longer there';
  return 'something went wrong';
}
