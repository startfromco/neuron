/** What the Command palette lists (spec section 12). Pure, so it can be timed and tested alone. */
import { isDrawing, notesAndDrawingsIn, parentOf, type Folder } from '../shared/notebook';

/** A Note or Drawing as the palette shows it: Title, then its Folder path in dim text. */
export type Entry = { title: string; path: string; folder: string; key: string };

export type Result<C> =
  | { kind: 'note'; note: Entry }
  | { kind: 'command'; command: C }
  | { kind: 'create'; text: string }
  | { kind: 'search'; text: string };

/** The most Notes listed for one query; a longer list is not read, only typed further. */
const MOST_NOTES = 50;

/** Every Note and Drawing in the Notebook, in Explorer order. */
export const entriesOf = (tree: Folder): Entry[] =>
  notesAndDrawingsIn(tree).map((item) => ({
    title: item.name,
    path: item.path,
    folder: parentOf(item.path),
    key: item.name.toLowerCase(),
  }));

/** A pick-one row: what it shows and what picking it gives. */
export type Option = { label: string; value: string };

/** Every Folder in the Notebook by path, in Explorer order, for the Move picker; the Folders `moving` and those inside them are left out. */
export function foldersOf(tree: Folder, moving: string[] = []): Option[] {
  const out: Option[] = [];
  const walk = (folder: Folder) => {
    for (const item of folder.children) {
      if (item.kind !== 'folder' || moving.includes(item.path)) continue;
      out.push({ label: item.path, value: item.path });
      walk(item);
    }
  };
  walk(tree);
  return out;
}

/**
 * How well `query` (lower case) matches `text` (lower case): its letters in order, anywhere.
 * Letters in a run and letters that begin a word count more. -1 when it does not match.
 */
export function fuzzy(text: string, query: string): number {
  let score = 0;
  let last = -2;
  let q = 0;
  for (let i = 0; i < text.length && q < query.length; i++) {
    if (text[i] !== query[q]) continue;
    score += 1 + (i === last + 1 ? 5 : 0) + (i === 0 || text[i - 1] === ' ' ? 3 : 0);
    last = i;
    q++;
  }
  return q === query.length ? score : -1;
}

/** The best matches first; a tie goes to the shorter text, then to the order given. No query keeps the order. */
function ranked<T>(items: T[], text: (item: T) => string, query: string): T[] {
  if (!query) return items;
  const scored: { item: T; score: number; length: number }[] = [];
  for (const item of items) {
    const t = text(item);
    const score = fuzzy(t, query);
    if (score >= 0) scored.push({ item, score, length: t.length });
  }
  return scored.sort((a, b) => b.score - a.score || a.length - b.length).map((s) => s.item);
}

/**
 * One list: Notes first, then Commands, then "Search Notes for '…'". `>` first lists Commands only.
 * With nothing typed, the recently opened Notes (paths, newest first). When no Note matches, "Create Note '…'".
 */
export function results<C extends { name: string }>(
  query: string,
  notes: Entry[],
  commands: C[],
  recent: string[],
): Result<C>[] {
  const onlyCommands = query.startsWith('>');
  const text = (onlyCommands ? query.slice(1) : query).trim();
  const q = text.toLowerCase();
  const search: Result<C> = { kind: 'search', text };
  const commandRows = ranked(commands, (c) => c.name.toLowerCase(), q).map(
    (command): Result<C> => ({ kind: 'command', command }),
  );
  if (onlyCommands) return [...commandRows, search];
  if (!q) {
    const byPath = new Map(notes.map((note) => [note.path, note]));
    const known = recent.flatMap((path) => byPath.get(path) ?? []);
    return [...known.map((note): Result<C> => ({ kind: 'note', note })), search];
  }
  const noteRows = ranked(notes, (n) => n.key, q)
    .slice(0, MOST_NOTES)
    .map((note): Result<C> => ({ kind: 'note', note }));
  const create: Result<C>[] = noteRows.length ? [] : [{ kind: 'create', text }];
  return [...noteRows, ...commandRows, ...create, search];
}

/**
 * A pick-one list's rows for `query`: `first` always on top, then the options that match. With
 * `create`, a row to create what is typed when no option matches.
 */
export function choiceRows<O extends Option>(
  options: O[],
  query: string,
  first?: O,
  create?: boolean,
): (({ kind: 'option' } & O) | { kind: 'create'; text: string })[] {
  const text = query.trim();
  const matching = options.filter((o) => fuzzy(o.label.toLowerCase(), text.toLowerCase()) >= 0);
  const rows: (({ kind: 'option' } & O) | { kind: 'create'; text: string })[] = [
    ...(first ? [first] : []),
    ...matching,
  ].map((o) => ({ kind: 'option', ...o }));
  if (create && text && !matching.length) rows.push({ kind: 'create', text });
  return rows;
}

/** What the footer says Enter does to a row of each kind. */
const ENTER = {
  note: 'Open',
  command: 'Run',
  option: 'Choose',
  create: 'Create',
  search: 'Search',
} as const;

/** One of the footer's entries: the keys, then what they do. */
export type Hint = { keys: string[]; does: string };

/** The footer's entries for the selected row; no row, nothing for Enter to do. `beside`: a Note can open in the other Pane. */
export const hintsFor = (
  row: Result<unknown> | { kind: 'option' } | undefined,
  beside: boolean,
): Hint[] => [
  { keys: ['↑', '↓'], does: 'Navigate' },
  ...(row ? [{ keys: ['Enter'], does: ENTER[row.kind] }] : []),
  // A Drawing fills the window, so only a Note opens beside another.
  ...(beside && row?.kind === 'note' && !isDrawing(row.note.path)
    ? [{ keys: ['⌘ Enter'], does: 'Open in other Pane' }]
    : []),
  { keys: ['Esc'], does: 'Close' },
];
