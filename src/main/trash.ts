/**
 * Trash (spec section 14): the Archive's mirror into the trash folder, plus the `trashed` Property
 * that keeps the retention clock across sync, and the launch review that deletes expired Notes and Drawings.
 */
import { join } from 'node:path';
import { property, removeProperty, setProperty, stamp } from '../shared/frontmatter';
import { objectOf, type Folder, type Moved } from '../shared/notebook';
import { drawingsIn, linkablesIn, notesIn } from '../shared/links';
import { dataless, readDrawing, readNote, readTree, writeDrawing, writeNote } from './notebook';
import { batch, mirror, PartlyDone, type MovedAll, type Own } from './rename';

type DrawingJson = Record<string, unknown>;
const DAY = 24 * 60 * 60 * 1000;
/** How many Notes or Drawings a pass reads and writes at once: a thousand at once would run out of files. */
const AT_ONCE = 64;

/** Runs `step` on each of `items`, at most `AT_ONCE` at a time. */
async function each<T>(items: readonly T[], step: (item: T, i: number) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      await step(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
}

/**
 * Rewrites each Note's Frontmatter with `change`, keeping CRLF line ends, and returns the texts
 * written by path. A Note that cannot be read or written is left as it is.
 */
async function mark(
  notebook: string,
  paths: readonly string[],
  change: (text: string, i: number) => string,
  own?: Own,
) {
  const written: Record<string, string> = {};
  await each(paths, async (path, i) => {
    const text = await readNote(notebook, path).catch(() => null);
    if (text === null) return; // online-only or gone: the review dates it when it is first read
    const crlf = text.includes('\r\n');
    let next = change(text.replace(/\r\n/g, '\n'), i);
    if (crlf) next = next.replace(/\n/g, '\r\n');
    if (next === text) return;
    own?.(path, next);
    await writeNote(notebook, path, next).then(
      () => void (written[path] = next),
      () => {},
    );
  });
  return written;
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
 * its bytes: `date(i)` sets it, undefined removes it. Returns the texts written by path. Unreadable
 * ones are left as they are.
 */
async function markDrawings(
  notebook: string,
  paths: readonly string[],
  date: (scene: DrawingJson, i: number) => string | undefined,
  own?: Own,
) {
  const written: Record<string, string> = {};
  await each(paths, async (path, i) => {
    const read = await sceneOf(notebook, path);
    if (!read) return;
    const next = date(read.scene, i);
    if (next === read.scene.trashed) return;
    const text = setEntry(read.text, 'trashed', next);
    own?.(path, text);
    await writeDrawing(notebook, path, text).then(
      () => void (written[path] = text),
      () => {},
    );
  });
  return written;
}

/** The Notes and Drawings, by their paths now, that a batch moved. */
const movedIn = (list: readonly Moved[]) => ({
  notes: list.flatMap((done) => done.after ?? []),
  drawings: list.flatMap((done) => done.drawings ?? []),
});

/**
 * Each of `list` with the texts of its Notes and Drawings in `written`, so the Notebook index need
 * not read them again and knows them as Neuron's own.
 */
const withWritten = (list: readonly Moved[], written: Record<string, string>) =>
  list.map((done) => ({
    ...done,
    written: {
      ...done.written,
      ...Object.fromEntries(
        [...(done.after ?? []), ...(done.drawings ?? [])].flatMap((path) =>
          path in written ? [[path, written[path]!]] : [],
        ),
      ),
    },
  }));

/**
 * Runs `run`, then `then` on what it moved. A batch that was partly done gets `then` on what stayed
 * moved before it throws on.
 */
async function settle(run: () => Promise<Moved[]>, then: (list: Moved[]) => Promise<Moved[]>) {
  let list: Moved[];
  try {
    list = await run();
  } catch (error) {
    if (error instanceof PartlyDone) throw new PartlyDone(error.reason, await then(error.moved));
    throw error;
  }
  return then(list);
}

/**
 * Trash of a Selection (spec section 14): each of `paths` mirrors into `folder`, all or none, then
 * every Note and Drawing it moved is dated `now` in one pass. The undo moves them all back, then
 * takes the dates out in one pass.
 */
export async function trashAll(
  notebook: string,
  paths: string[],
  folder: string,
  now: Date,
  own?: Own,
): Promise<MovedAll> {
  let done: MovedAll;
  const moved = await settle(
    async () => (done = await batch(paths, (path) => mirror(notebook, path, '', folder))).moved,
    async (list) => {
      const { notes, drawings } = movedIn(list);
      const written = await mark(
        notebook,
        notes,
        (t) => setProperty(t, 'trashed', stamp(now)),
        own,
      );
      const scenes = await markDrawings(notebook, drawings, () => stamp(now), own);
      return withWritten(list, { ...written, ...scenes });
    },
  );
  return {
    moved,
    undo: () =>
      settle(done!.undo, async (back) => {
        const { notes, drawings } = movedIn(back);
        const written = await mark(notebook, notes, (t) => removeProperty(t, 'trashed'), own);
        const scenes = await markDrawings(notebook, drawings, () => undefined, own);
        return withWritten(back, { ...written, ...scenes });
      }),
  };
}

/**
 * Restore of a Selection: each of `paths` in `folder` goes back to its place, all or none, then every
 * Note and Drawing it moved loses its `trashed` date in one pass. The undo puts them and their dates back.
 */
export async function restoreAll(
  notebook: string,
  paths: string[],
  folder: string,
  own?: Own,
): Promise<MovedAll> {
  let done: MovedAll;
  /** Each Note's and Drawing's date, by its path restored to. */
  const dates = new Map<string, unknown>();
  const moved = await settle(
    async () => (done = await batch(paths, (path) => mirror(notebook, path, folder, ''))).moved,
    async (list) => {
      const { notes, drawings } = movedIn(list);
      const written = await mark(
        notebook,
        notes,
        (t, i) => {
          dates.set(notes[i]!, property(t, 'trashed'));
          return removeProperty(t, 'trashed');
        },
        own,
      );
      const scenes = await markDrawings(
        notebook,
        drawings,
        (scene, i) => {
          dates.set(drawings[i]!, scene.trashed);
          return undefined;
        },
        own,
      );
      return withWritten(list, { ...written, ...scenes });
    },
  );
  /** Each item restored, by where it went: its undo comes back from there. */
  const items = new Map(moved.map((m) => [m.to, m]));
  return {
    moved,
    undo: () =>
      settle(done!.undo, async (back) => {
        // Each Note and Drawing came back in the order it went, so its date is found by its item.
        const was = (list: (m: Moved) => string[] | undefined) =>
          back.flatMap((m) => list(items.get(m.from)!) ?? []).map((p) => dates.get(p));
        const [noteDates, sceneDates] = [was((m) => m.after), was((m) => m.drawings)];
        const { notes, drawings } = movedIn(back);
        const written = await mark(
          notebook,
          notes,
          (t, i) => {
            const date = noteDates[i];
            return typeof date === 'string' ? setProperty(t, 'trashed', date) : t;
          },
          own,
        );
        const scenes = await markDrawings(
          notebook,
          drawings,
          (_, i) => {
            const date = sceneDates[i];
            return typeof date === 'string' ? date : undefined;
          },
          own,
        );
        return withWritten(back, { ...written, ...scenes });
      }),
  };
}

/** Trashes the Note or Folder at `path`: it mirrors into `folder` and each of its Notes is dated `now`. */
export async function trash(notebook: string, path: string, folder: string, now: Date) {
  const { moved, undo } = await trashAll(notebook, [path], folder, now);
  return { ...moved[0]!, undo: async () => (await undo())[0]! };
}

/** Restores the Note or Folder at `path` in `folder` to its place, without its `trashed` dates; undo puts them back. */
export async function restore(notebook: string, path: string, folder: string) {
  const { moved, undo } = await restoreAll(notebook, [path], folder);
  return { ...moved[0]!, undo: async () => (await undo())[0]! };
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
