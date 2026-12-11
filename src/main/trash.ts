/**
 * Trash (spec section 14): the Archive's mirror into the trash folder, plus the `trashed` Property
 * that keeps the retention clock across sync, and the launch review that deletes expired Notes.
 */
import { join } from 'node:path';
import { property, removeProperty, setProperty, stamp } from '../shared/frontmatter';
import type { Folder, Moved } from '../shared/notebook';
import { notesIn } from '../shared/links';
import type { linkIndex } from './links';
import { dataless, readNote, readTree, writeNote } from './notebook';
import { mirror } from './rename';

type Links = ReturnType<typeof linkIndex>;
type Undoable = Moved & { undo: () => Promise<Moved> };
const DAY = 24 * 60 * 60 * 1000;

/** Rewrites each Note's Frontmatter with `change`, keeping CRLF line ends; a Note that cannot be read or written is left as it is. */
async function mark(
  notebook: string,
  paths: readonly string[],
  change: (text: string, i: number) => string,
) {
  await Promise.all(
    paths.map(async (path, i) => {
      const text = await readNote(notebook, path).catch(() => null);
      if (text === null) return; // online-only or gone: the review dates it when it is first read
      const crlf = text.includes('\r\n');
      let next = change(text.replace(/\r\n/g, '\n'), i);
      if (crlf) next = next.replace(/\n/g, '\r\n');
      if (next !== text) await writeNote(notebook, path, next).catch(() => {});
    }),
  );
}

/** Trashes the Note or Folder at `path`: it mirrors into `folder` and each of its Notes is dated `now`. */
export async function trash(
  notebook: string,
  path: string,
  folder: string,
  links: Links,
  now: Date,
): Promise<Undoable> {
  const done = await mirror(notebook, path, '', folder, links);
  await mark(notebook, done.after!, (t) => setProperty(t, 'trashed', stamp(now)));
  return {
    ...done,
    async undo() {
      const back = await done.undo();
      await mark(notebook, back.after!, (t) => removeProperty(t, 'trashed'));
      return back;
    },
  };
}

/** Restores the Note or Folder at `path` in `folder` to its place, without its `trashed` dates; undo puts them back. */
export async function restore(
  notebook: string,
  path: string,
  folder: string,
  links: Links,
): Promise<Undoable> {
  const done = await mirror(notebook, path, folder, '', links);
  const dates: (string | undefined)[] = [];
  await mark(notebook, done.after!, (t, i) => {
    dates[i] = property(t, 'trashed');
    return removeProperty(t, 'trashed');
  });
  return {
    ...done,
    async undo() {
      const back = await done.undo();
      await mark(notebook, back.after!, (t, i) =>
        dates[i] ? setProperty(t, 'trashed', dates[i]) : t,
      );
      return back;
    },
  };
}

/** The Note a Conflicted copy was made from: `Plan (Mac conflicted copy 2026-12-02).md` is `Plan.md`'s. */
const originalOf = (path: string) => path.replace(/ ?\([^()]*conflicted copy[^()]*\)\.md$/i, '.md');

/**
 * The retention review, at launch only: deletes the Notes in `folder` trashed more than `days` ago
 * (0 keeps them forever) through `remove`, the macOS Trash, with their Conflicted copies. A Folder
 * whose Notes all go goes whole, its other files with it. A Note with no readable date gets `now`.
 */
export async function review(
  notebook: string,
  folder: string,
  days: number,
  now: Date,
  remove: (path: string) => Promise<void>,
) {
  const tree = await readTree(notebook, [], folder).catch(() => null);
  if (!tree) return;
  const notes = notesIn(tree);
  const online = await dataless(notebook, notes); // reading one would download it (spec section 16)
  const undated: string[] = [];
  const expired = new Set<string>();
  for (const path of notes) {
    if (online.has(path)) continue;
    const text = await readNote(notebook, path).catch(() => null);
    if (text === null) continue; // online-only or locked: next launch
    const at = Date.parse(property(text.replace(/\r\n/g, '\n'), 'trashed') ?? '');
    if (Number.isNaN(at)) undated.push(path);
    else if (days > 0 && now.getTime() - at > days * DAY) expired.add(path);
  }
  for (const path of notes) if (expired.has(originalOf(path))) expired.add(path);
  await mark(
    notebook,
    undated.filter((p) => !expired.has(p)),
    (t) => setProperty(t, 'trashed', stamp(now)),
  );
  const sweep = async (at: Folder): Promise<void> => {
    for (const item of at.children) {
      if (item.kind === 'drawing') continue; // shortcut: Drawings never expire yet; their `trashed` date is a later ticket
      if (item.kind === 'note') {
        if (expired.has(item.path)) await remove(join(notebook, item.path)).catch(() => {});
        continue;
      }
      const inside = notesIn(item);
      if (inside.length > 0 && inside.every((p) => expired.has(p)))
        await remove(join(notebook, item.path)).catch(() => {});
      else await sweep(item);
    }
  };
  await sweep(tree);
}
