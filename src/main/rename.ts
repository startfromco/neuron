import { movedPath, rewriteLinks, undoRewrites, type Edit } from '../shared/links';
import type { Moved } from '../shared/notebook';
import type { linkIndex } from './links';
import { readNote, renameItem, writeNote } from './notebook';

type Links = ReturnType<typeof linkIndex>;

/** A Note's Title or a Folder's name: the last part of its path. */
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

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
  const before = links.notes();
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
