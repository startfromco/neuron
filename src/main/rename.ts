import { movedPath, rewriteLinks, undoRewrites, type Edit } from '../shared/links';
import type { Moved } from '../shared/notebook';
import type { linkIndex } from './links';
import { readNote, renameItem, writeNote } from './notebook';

type Links = ReturnType<typeof linkIndex>;

/** A Note's Title or a Folder's name: the last part of its path. */
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');

/**
 * Renames the Note or Folder at `path` to `name`, then rewrites `sources` with `rewrite`, each
 * through the atomic save. A source that cannot be read stops it before anything changes; a write
 * that fails puts every file back and renames back.
 */
async function renameAndWrite(
  notebook: string,
  path: string,
  name: string,
  sources: readonly string[],
  rewrite: (at: string, text: string, move: (p: string) => string) => string,
) {
  const texts = await Promise.all(sources.map((s) => readNote(notebook, s)));
  const to = await renameItem(notebook, path, name);
  const move = (p: string) => movedPath(p, path, to);
  const next = sources.map((s, i) => rewrite(s, texts[i]!, move));
  const changed = sources.flatMap((s, i) => (next[i] === texts[i] ? [] : [i]));
  const writes = await Promise.allSettled(
    changed.map((i) => writeNote(notebook, move(sources[i]!), next[i]!)),
  );
  const failed = writes.find((w) => w.status === 'rejected');
  if (failed) {
    await Promise.allSettled(
      changed.map((i, k) =>
        writes[k]!.status === 'fulfilled'
          ? writeNote(notebook, move(sources[i]!), texts[i]!)
          : null,
      ),
    );
    await renameItem(notebook, to, nameOf(path)).catch(() => {});
    throw failed.reason;
  }
  const written = Object.fromEntries(changed.map((i) => [move(sources[i]!), next[i]!]));
  return { to, written };
}

/** What a rename did, and the one step that undoes it. */
export type Renamed = Moved & { undo: () => Promise<Moved> };

/**
 * Rename (spec sections 6 and 13): renames the Note or Folder at `path` to `name` and rewrites every
 * Link to it, or to anything under it, in all other Notes. Keeps `links` current.
 */
export async function rename(
  notebook: string,
  path: string,
  name: string,
  links: Links,
): Promise<Renamed> {
  const before = links.notes();
  const notes = before.filter((n) => movedPath(n, path, '\0') !== n);
  const edits = new Map<string, Edit[]>();
  const { to, written } = await renameAndWrite(
    notebook,
    path,
    name,
    links.linksTo(notes),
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
      const back = await renameAndWrite(
        notebook,
        to,
        nameOf(path),
        Object.keys(written),
        (at, text) => undoRewrites(text, edits.get(at)!),
      );
      links.moved(to, back.to);
      for (const [p, text] of Object.entries(back.written)) links.saved(p, text);
      return { from: to, to: back.to, notes: moved, written: back.written };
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
