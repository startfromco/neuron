/**
 * Trash (spec section 14): the Archive's mirror into the trash folder, plus the `trashed` Property
 * that keeps the retention clock across sync, and the launch review that deletes expired Notes and Drawings.
 */
import { join } from 'node:path';
import { property, removeProperty, setProperty, stamp } from '../shared/frontmatter';
import { objectOf, type Folder } from '../shared/notebook';
import { drawingsIn, linkablesIn, notesIn } from '../shared/links';
import { dataless, readDrawing, readNote, readTree, writeDrawing, writeNote } from './notebook';
import { mirror, type Mirrored } from './rename';

type DrawingJson = Record<string, unknown>;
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

/** A Drawing's text and its JSON object, or null when it cannot be read or is not a JSON object. */
async function sceneOf(notebook: string, path: string) {
  const text = await readDrawing(notebook, path).catch(() => null);
  const scene = text === null ? null : objectOf(text);
  return scene && { text: text!, scene: scene as DrawingJson };
}

/** One top-level entry of a JSON object as text: its key, where it starts, where its value starts, and where it ends. */
type Entry = { key: string; start: number; value: number; end: number };

/** The top-level entries of `text`, which must be a JSON object, and where its braces are. */
function entriesOf(text: string) {
  let i = text.indexOf('{') + 1;
  const open = i;
  const space = () => {
    while (/\s/.test(text[i] ?? '')) i++;
  };
  const string = () => {
    for (i++; text[i] !== '"'; i++) if (text[i] === '\\') i++;
    i++;
  };
  const value = () => {
    let depth = 0;
    for (;;) {
      const c = text[i]!;
      if (c === '"') {
        string();
        if (!depth) return;
        continue;
      }
      if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') {
        if (!depth) return;
        if (!--depth) return void i++;
      } else if (!depth && (c === ',' || /\s/.test(c))) return;
      i++;
    }
  };
  const entries: Entry[] = [];
  space();
  while (text[i] === '"') {
    const start = i;
    string();
    const key = JSON.parse(text.slice(start, i)) as string;
    space();
    i++; // the colon
    space();
    const at = i;
    value();
    entries.push({ key, start, value: at, end: i });
    space();
    if (text[i] === ',') i++;
    space();
  }
  return { open, entries };
}

/**
 * Sets (or, with undefined, removes) the top-level `key` of the JSON object in `text` as text, so the
 * rest keeps its bytes: an entry added goes last, laid out like the one before it, and removing it
 * again gives back the text it was added to.
 */
function setEntry(text: string, key: string, to: string | undefined) {
  const { open, entries } = entriesOf(text);
  const at = entries.findLastIndex((e) => e.key === key);
  const entry = entries[at];
  if (entry && to !== undefined)
    return text.slice(0, entry.value) + JSON.stringify(to) + text.slice(entry.end);
  if (entry) {
    const [before, after] = [entries[at - 1], entries[at + 1]];
    if (before) return text.slice(0, before.end) + text.slice(entry.end);
    return text.slice(0, entry.start) + text.slice(after ? after.start : entry.end);
  }
  if (to === undefined) return text;
  const last = entries.at(-1);
  if (!last)
    return `${text.slice(0, open)}${JSON.stringify(key)}:${JSON.stringify(to)}${text.slice(open)}`;
  const first = entries[0]!;
  const colon = text.slice(first.start + JSON.stringify(first.key).length, first.value);
  const comma = entries.length > 1 ? text.indexOf(',', entries.at(-2)!.end) + 1 : open;
  const gap = text.slice(comma, last.start);
  return `${text.slice(0, last.end)},${gap}${JSON.stringify(key)}${colon}${JSON.stringify(to)}${text.slice(last.end)}`;
}

/**
 * Rewrites each Drawing's top-level `trashed` entry (ADR 0004) as text, so the rest of its JSON keeps
 * its bytes: `date(i)` sets it, undefined removes it. Unreadable ones are left as they are.
 */
async function markDrawings(
  notebook: string,
  paths: readonly string[],
  date: (scene: DrawingJson, i: number) => string | undefined,
) {
  await Promise.all(
    paths.map(async (path, i) => {
      const read = await sceneOf(notebook, path);
      if (!read) return;
      const next = date(read.scene, i);
      if (next === read.scene.trashed) return;
      await writeDrawing(notebook, path, setEntry(read.text, 'trashed', next)).catch(() => {});
    }),
  );
}

/** Trashes the Note or Folder at `path`: it mirrors into `folder` and each of its Notes is dated `now`. */
export async function trash(
  notebook: string,
  path: string,
  folder: string,
  now: Date,
): Promise<Mirrored> {
  const done = await mirror(notebook, path, '', folder);
  await mark(notebook, done.after!, (t) => setProperty(t, 'trashed', stamp(now)));
  await markDrawings(notebook, done.drawings, () => stamp(now));
  return {
    ...done,
    async undo() {
      const back = await done.undo();
      await mark(notebook, back.after!, (t) => removeProperty(t, 'trashed'));
      await markDrawings(notebook, back.drawings, () => undefined);
      return back;
    },
  };
}

/** Restores the Note or Folder at `path` in `folder` to its place, without its `trashed` dates; undo puts them back. */
export async function restore(notebook: string, path: string, folder: string): Promise<Mirrored> {
  const done = await mirror(notebook, path, folder, '');
  const dates: (string | undefined)[] = [];
  await mark(notebook, done.after!, (t, i) => {
    dates[i] = property(t, 'trashed');
    return removeProperty(t, 'trashed');
  });
  const drawingDates: (string | undefined)[] = [];
  await markDrawings(notebook, done.drawings, (scene, i) => {
    drawingDates[i] = typeof scene.trashed === 'string' ? scene.trashed : undefined;
    return undefined;
  });
  return {
    ...done,
    async undo() {
      const back = await done.undo();
      await mark(notebook, back.after!, (t, i) =>
        dates[i] ? setProperty(t, 'trashed', dates[i]) : t,
      );
      await markDrawings(notebook, back.drawings, (_, i) => drawingDates[i]);
      return back;
    },
  };
}

/** The file a Conflicted copy was made from: `Plan (Mac conflicted copy 2026-12-02).md` is `Plan.md`'s. */
const originalOf = (path: string) =>
  path.replace(/ ?\([^()]*conflicted copy[^()]*\)\.(md|excalidraw)$/i, '.$1');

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
  const drawings = drawingsIn(tree);
  // reading one would download it (spec section 16)
  const online = await dataless(notebook, [...notes, ...drawings]);
  const undated: string[] = [];
  const undatedDrawings: string[] = [];
  const expired = new Set<string>();
  const check = (path: string, date: unknown, none: string[]) => {
    const at = typeof date === 'string' ? Date.parse(date) : NaN;
    if (Number.isNaN(at)) none.push(path);
    else if (days > 0 && now.getTime() - at > days * DAY) expired.add(path);
  };
  for (const path of notes) {
    if (online.has(path)) continue;
    const text = await readNote(notebook, path).catch(() => null);
    if (text === null) continue; // online-only or locked: next launch
    check(path, property(text.replace(/\r\n/g, '\n'), 'trashed'), undated);
  }
  for (const path of drawings) {
    if (online.has(path)) continue;
    const read = await sceneOf(notebook, path);
    if (read) check(path, read.scene.trashed, undatedDrawings); // unreadable JSON stays until Empty Trash
  }
  for (const path of [...notes, ...drawings]) if (expired.has(originalOf(path))) expired.add(path);
  await mark(
    notebook,
    undated.filter((p) => !expired.has(p)),
    (t) => setProperty(t, 'trashed', stamp(now)),
  );
  await markDrawings(notebook, undatedDrawings, () => stamp(now));
  const sweep = async (at: Folder): Promise<void> => {
    for (const item of at.children) {
      if (item.kind !== 'folder') {
        if (expired.has(item.path)) await remove(join(notebook, item.path)).catch(() => {});
        continue;
      }
      const inside = linkablesIn(item);
      if (inside.length > 0 && inside.every((p) => expired.has(p)))
        await remove(join(notebook, item.path)).catch(() => {});
      else await sweep(item);
    }
  };
  await sweep(tree);
}
