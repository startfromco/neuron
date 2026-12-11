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
import { isIn, kindOf, nameOf, parentOf, type Moved } from '../shared/notebook';
import type { linkIndex } from './links';
import { readNote, readTree, renameItem, writeNote } from './notebook';

type Links = ReturnType<typeof linkIndex>;

/** A Note's Title or a Folder's name: the last part of its path. */

/**
 * Moves the Note or Folder at `path` to `name` in `folder`, then rewrites the Notes `sources` names
 * (by their paths before) with `rewrite`, each through the atomic save. A source that cannot be read
 * moves it back; a write that fails puts every file back and moves it back.
 */
async function moveAndWrite(
  notebook: string,
  path: string,
  folder: string,
  name: string,
  sources: (move: (p: string) => string) => string[],
  rewrite: (at: string, text: string, move: (p: string) => string) => string,
) {
  const to = await renameItem(notebook, path, name, folder);
  const move = (p: string) => movedPath(p, path, to);
  const back = () => renameItem(notebook, to, nameOf(path), parentOf(path)).catch(() => {});
  const list = sources(move);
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
  return { to, written };
}

/** What a rename or move did, and the one step that undoes it. */
export type Renamed = Moved & { undo: () => Promise<Moved> };

/**
 * Move (spec sections 6 and 13): puts the Note or Folder at `path` in `folder`, as `name`, and
 * rewrites every Link that would open a different Note: Links to it or to anything under it, Links
 * its Title would take over, and its own. Keeps `links` current. This is the one step rename, move
 * and archive share.
 */
export async function move(
  notebook: string,
  path: string,
  folder: string,
  links: Links,
  name = nameOf(path),
): Promise<Renamed> {
  const before = links.linkables();
  const notes = before.filter((n) => movedPath(n, path, '\0') !== n);
  const edits = new Map<string, Edit[]>();
  const { to, written } = await moveAndWrite(
    notebook,
    path,
    folder,
    name,
    (move) => links.changedBy(move),
    (at, text, move) => {
      const done = rewriteLinks(text, at, move(at), move, before, before.map(move));
      edits.set(move(at), done.edits);
      return done.text;
    },
  );
  links.moved(path, to);
  for (const [p, text] of Object.entries(written)) links.saved(p, text);
  const moved = notes.map((n) => movedPath(n, path, to));
  return {
    from: path,
    to,
    notes,
    written,
    async undo() {
      const back = await moveAndWrite(
        notebook,
        to,
        parentOf(path),
        nameOf(path),
        () => Object.keys(written),
        (at, text) => undoRewrites(text, edits.get(at)!),
      );
      links.moved(to, back.to);
      for (const [p, text] of Object.entries(back.written)) links.saved(p, text);
      return { from: to, to: back.to, notes: moved, written: back.written };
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
