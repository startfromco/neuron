import { matchesKeyboardEvent, type RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import { movedPath, notesIn } from '../shared/links';
import { commands, type Clicked } from './commands';
import type { View } from './navigation';
import {
  byName,
  isIn,
  kindOf,
  outermost,
  parentOf,
  titleOf,
  type Folder,
  type Item,
} from '../shared/notebook';

/** One visible row of the Explorer; `depth` is the number of Sidelines before it. */
export type Row = { item: Item; depth: number };

/**
 * The Selection and the unfolded Folders, each by path. `selected` is the current row: arrows
 * move from it and Enter opens it. `paths` is every selected row, the current one among them,
 * and `anchor` is where a ⇧ range starts; left out, they are the current row alone.
 */
export type Selection = {
  selected: string;
  unfolded: ReadonlySet<string>;
  paths?: readonly string[];
  anchor?: string;
};

/** The modifiers held with a key or click: ⇧ extends a range, ⌘ toggles a row or selects all. */
export type Mods = { shift?: boolean; meta?: boolean };

/** `s` as a Selection of the current row alone. */
const one = (s: Selection): Selection => ({ ...s, paths: [s.selected], anchor: s.selected });

/** The current row moved to `path`, with every visible row from the anchor to it selected. */
function extend(rows: Row[], s: Selection, path: string): Selection {
  const anchor = s.anchor ?? s.selected;
  const to = rows.findIndex((row) => row.item.path === path);
  let from = rows.findIndex((row) => row.item.path === anchor);
  if (from === -1) from = to;
  const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { ...s, selected: path, paths: range.map((row) => row.item.path), anchor };
}

/** A click on the row at `path` (spec section 8), as Finder takes it. */
export function click(rows: Row[], s: Selection, path: string, mods: Mods = {}): Selection {
  const had = s.paths ?? [s.selected];
  const inRowOrder = (paths: Set<string>) =>
    rows.filter((row) => paths.has(row.item.path)).map((row) => row.item.path);
  if (mods.shift) {
    const range = extend(rows, s, path);
    return mods.meta ? { ...range, paths: inRowOrder(new Set([...had, ...range.paths!])) } : range;
  }
  if (!mods.meta) return one({ ...s, selected: path });
  if (!had.includes(path))
    return { ...s, selected: path, paths: inRowOrder(new Set([...had, path])), anchor: path };
  const left = had.filter((p) => p !== path);
  if (!left.length) return s;
  const selected =
    path === s.selected
      ? (neighbour(
          rows,
          rows.filter((row) => left.includes(row.item.path)),
          path,
        ) ?? left[0]!)
      : s.selected;
  return { ...s, selected, paths: left, anchor: selected };
}

/** A right-click on the row at `path`: a row outside the Selection is selected alone; inside it the Selection stays, the row current. */
export function rightClick(rows: Row[], s: Selection, path: string): Selection {
  return (s.paths ?? [s.selected]).includes(path) ? { ...s, selected: path } : click(rows, s, path);
}

/**
 * Where a drag of `dragged` lands when dropped on `target` (spec section 13): a Folder, a Note's or
 * Drawing's Folder, or the Notebook root ('') for the empty space (null). The paths that move leave
 * out those inside a dragged Folder (it carries them) and those already there; null refuses the drop: into a dragged Folder or under it, or nothing to move.
 */
export function dropOn(
  dragged: readonly string[],
  target: Item | null,
): { folder: string; paths: string[] } | null {
  const folder = !target ? '' : target.kind === 'folder' ? target.path : parentOf(target.path);
  if (dragged.some((p) => folder === p || folder.startsWith(`${p}/`))) return null;
  const paths = outermost(dragged).filter((p) => parentOf(p) !== folder);
  return paths.length ? { folder, paths } : null;
}

/** The Notes a Selection holds: each selected Note, and every Note in `tree` under a selected Folder. */
export function selectionNotes(tree: Folder, paths: readonly string[]): string[] {
  const notes = paths.filter((p) => kindOf(p) === 'note');
  const folders = paths.filter((p) => kindOf(p) === null);
  // The tree is walked only for a selected Folder: this runs on every render.
  if (!folders.length) return notes;
  return [...new Set([...notes, ...notesIn(tree).filter((n) => folders.some((p) => isIn(p, n)))])];
}

/** One Row menu entry: the Command it runs, by its name in the Command table, and the words it shows. */
export type Entry = { command: string; label: string };

/**
 * The Row menu (spec section 8) for a right-click on `clicked`, or on the empty space below the
 * rows (null), in `view`: the Commands whose `menu` offers them there, in table order. Entries whose
 * Command does not apply to the Selection are left out: `applies` asks the Command table.
 * `bookmarked` says every Note of the Selection is a Bookmark.
 */
export function rowMenu(
  clicked: Item | null,
  view: View,
  applies: (command: string) => boolean,
  bookmarked = false,
): Entry[] {
  const at: Clicked = !clicked ? 'space' : clicked.kind === 'folder' ? 'folder' : 'file';
  return commands
    .filter((c) => c.menu?.[view]?.includes(at) && applies(c.name))
    .map((c) => ({ command: c.name, label: c.label?.(view, bookmarked) ?? c.name }));
}

/**
 * A key pressed in an open Row menu: the entry whose Shortcut it is, to pick; null when it has
 * ⌘, Control or Option and is no entry's Shortcut, so it does nothing (⌘Enter never picks the
 * highlighted entry); undefined for the menu's own keys (arrows, Enter, Esc, typing).
 */
export function menuKey<T extends { hotkey?: RegisterableHotkeyChord }>(
  e: KeyboardEvent,
  entries: T[],
) {
  const entry = entries.find((x) => x.hotkey && matchesKeyboardEvent(e, x.hotkey, 'mac'));
  if (entry) return entry;
  return e.metaKey || e.ctrlKey || e.altKey ? null : undefined;
}

/** After rows left, the Selection that stays: the selected rows still there, or the current row's neighbour alone once it left; null when nothing selected left. */
export function afterLeaving(
  before: Row[],
  after: Row[],
  selected: string,
  paths: readonly string[],
): { selected: string; paths: string[] } | null {
  const there = new Set(after.map((row) => row.item.path));
  if (!before.some((row) => row.item.path === selected)) return null;
  if (!there.has(selected)) {
    const next = neighbour(before, after, selected);
    return next ? { selected: next, paths: [next] } : null;
  }
  const kept = paths.filter((path) => there.has(path));
  return kept.length === paths.length ? null : { selected, paths: kept };
}

/** Every visible row, top to bottom: the children of each unfolded Folder sit beneath it. */
export function visibleRows(tree: Folder, unfolded: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const walk = (folder: Folder, depth: number) => {
    for (const item of folder.children) {
      rows.push({ item, depth });
      if (item.kind === 'folder' && unfolded.has(item.path)) walk(item, depth + 1);
    }
  };
  walk(tree, 0);
  return rows;
}

/** After rows left, the row to select in place of `path`: the next one still there, else the one before. */
export function neighbour(before: Row[], after: Row[], path: string): string | null {
  const there = new Set(after.map((row) => row.item.path));
  const i = before.findIndex((row) => row.item.path === path);
  const next = before.slice(i + 1).find((row) => there.has(row.item.path));
  const previous = before.slice(0, Math.max(0, i)).findLast((row) => there.has(row.item.path));
  return (next ?? previous)?.item.path ?? null;
}

/** The Folder an item sits in, by path; `''` for the Notebook root. */

/** Bookmarks (spec section 8): the bookmarked Notes in `tree`, flat and A to Z. */
export function bookmarkRows(tree: Folder, bookmarks: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const walk = (folder: Folder) => {
    for (const item of folder.children)
      if (item.kind === 'folder') walk(item);
      else if (bookmarks.has(item.path)) rows.push({ item, depth: 0 });
  };
  if (bookmarks.size) walk(tree);
  return rows.sort((a, b) => a.item.name.localeCompare(b.item.name));
}

/** `unfolded` plus every Folder above `path`, so its row shows; the same set if nothing changes. */
export function reveal(unfolded: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const above: string[] = [];
  for (let p = parentOf(path); p; p = parentOf(p)) if (!unfolded.has(p)) above.push(p);
  return above.length ? new Set([...unfolded, ...above]) : unfolded;
}

/** Every Folder in the Notebook, at every depth: Expand all Folders unfolds these. */
export function allFolders(tree: Folder): Set<string> {
  const paths = new Set<string>();
  const walk = (folder: Folder) => {
    for (const item of folder.children)
      if (item.kind === 'folder') {
        paths.add(item.path);
        walk(item);
      }
  };
  walk(tree);
  return paths;
}

/** `unfolded` once the Folder at `from` is at `to`: an unfolded Folder, and those inside it, stay unfolded. */
export function movedFolds(unfolded: ReadonlySet<string>, from: string, to: string) {
  const next = [...unfolded].map((path) => movedPath(path, from, to));
  return next.some((path, i) => path !== [...unfolded][i]) ? new Set(next) : unfolded;
}

/**
 * The Explorer's keys (spec section 8). Enter on a Note is left to whoever opens Notes.
 * ⇧ with Up or Down extends the Selection, ⌘A selects every visible row, any other key leaves a Selection of one.
 */
export function press(rows: Row[], s: Selection, key: string, mods: Mods = {}): Selection {
  if (mods.meta) return key === 'a' ? { ...s, paths: rows.map((row) => row.item.path) } : s;
  const next = move(rows, s, key, mods.shift);
  return mods.shift && (key === 'ArrowUp' || key === 'ArrowDown') ? next : one(next);
}

function move(rows: Row[], s: Selection, key: string, shift = false): Selection {
  const i = Math.max(
    0,
    rows.findIndex((row) => row.item.path === s.selected),
  );
  const item = rows[i]?.item;
  if (!item) return s;
  const select = (index: number) =>
    shift ? extend(rows, s, rows[index]!.item.path) : { ...s, selected: rows[index]!.item.path };
  const toggle = (on: boolean) => {
    const unfolded = new Set(s.unfolded);
    if (on) unfolded.add(item.path);
    else unfolded.delete(item.path);
    return { selected: item.path, unfolded };
  };
  const open = item.kind === 'folder' && s.unfolded.has(item.path);

  switch (key) {
    case 'ArrowDown':
      return select(Math.min(i + 1, rows.length - 1));
    case 'ArrowUp':
      return select(Math.max(i - 1, 0));
    case 'ArrowRight':
      if (item.kind !== 'folder') return s;
      if (!open) return toggle(true);
      return item.children.length ? select(i + 1) : s;
    case 'ArrowLeft': {
      if (open) return toggle(false);
      const parent = parentOf(item.path);
      return parent ? { ...s, selected: parent } : s;
    }
    case 'Enter':
      return item.kind === 'folder' ? toggle(!open) : s;
    default:
      return s;
  }
}

/**
 * The next visible row whose Title starts with `typed`, wrapping round. A single letter
 * looks past the selected row; a longer run of letters may stay on it.
 */
export function jump(rows: Row[], selected: string, typed: string): string {
  if (!rows.length) return selected;
  const i = rows.findIndex((row) => row.item.path === selected);
  const prefix = typed.toLowerCase();
  for (let step = typed.length === 1 ? 1 : 0; step <= rows.length; step++) {
    const row = rows[(i + step + rows.length) % rows.length]!;
    if (row.item.name.toLowerCase().startsWith(prefix)) return row.item.path;
  }
  return selected;
}

function find(folder: Folder, path: string): Item | undefined {
  for (const item of folder.children) {
    if (item.path === path) return item;
    if (item.kind === 'folder' && path.startsWith(`${item.path}/`)) return find(item, path);
  }
}

/** The Folder a New Note or New Folder lands in (spec section 13): the Folder of the Note showing, else the selected Folder, else beside the selected Note, else the root. */
export function placeOf(tree: Folder, selected: string | null, showing: string | null): string {
  if (showing) return parentOf(showing);
  // With nothing selected the Explorer highlights its first row.
  const item = selected ? find(tree, selected) : tree.children[0];
  if (!item) return '';
  return item.kind === 'folder' ? item.path : parentOf(item.path);
}

/** The path for a New Note in `folder`: "Untitled", then "Untitled 2", and so on. */
export function untitled(tree: Folder, folder: string): string {
  const inside = folder ? find(tree, folder) : tree;
  const taken = new Set(
    (inside?.kind === 'folder' ? inside.children : []).map((item) => item.name.toLowerCase()),
  );
  let n = 1;
  while (taken.has(n === 1 ? 'untitled' : `untitled ${n}`)) n++;
  return `${folder ? `${folder}/` : ''}Untitled${n === 1 ? '' : ` ${n}`}.md`;
}

/**
 * A new row with its name ready to type: New Folder's, or New Note's or New Drawing's from the Row
 * menu. `parent` is the Folder it shows first in; `name` fills its field.
 */
export type Draft = { parent: string; kind: 'folder' | 'note' | 'drawing'; name: string };

const DRAFT_ENDS = { folder: '', note: '.md', drawing: '.excalidraw' } as const;

/** The path of a new row; it has an empty name, so no real row has it. */
export const draftPath = ({ parent, kind }: Draft) => `${parent}/${DRAFT_ENDS[kind]}`;

/** `rows` with a new row first in its Folder, which must be unfolded. */
export function withDraft(rows: Row[], draft: Draft): Row[] {
  const { parent, kind, name } = draft;
  const at = parent ? rows.findIndex((row) => row.item.path === parent) : -1;
  if (parent && at === -1) return rows;
  const path = draftPath(draft);
  const row: Row = {
    item:
      kind === 'folder'
        ? { kind, name: '', path, children: [] }
        : { kind, name, path, modified: 0 },
    depth: parent ? rows[at]!.depth + 1 : 0,
  };
  return [...rows.slice(0, at + 1), row, ...rows.slice(at + 1)];
}

/** Each row's place among its siblings, 1-based, and how many siblings it has, for `aria-posinset` and `aria-setsize`. */
export function positions(rows: Row[]): { pos: number[]; size: number[] } {
  const pos: number[] = [];
  const size: number[] = [];
  const groups: number[][] = []; // by depth: the open run of siblings
  const close = (from: number) =>
    groups.splice(from).forEach((g) => g.forEach((i) => (size[i] = g.length)));
  rows.forEach(({ depth }, i) => {
    close(depth + 1);
    (groups[depth] ??= []).push(i);
    pos[i] = groups[depth].length;
  });
  close(0);
  return { pos, size };
}

/** A Title or Folder name with `/ : # ^ [ ] |` taken out and line breaks as spaces: they cannot be typed in one. */
export const cleanName = (name: string) =>
  name.replace(/[/:#^[\]|]/g, '').replace(/\r\n?|\n/g, ' ');

/** Takes out of a name field what cannot be typed in a name, keeping the cursor in place. */
export function typeName(input: HTMLInputElement | HTMLTextAreaElement) {
  const clean = cleanName(input.value);
  if (clean === input.value) return;
  const at = input.selectionStart! - (input.value.length - clean.length);
  input.value = clean;
  input.setSelectionRange(at, at);
}

/** The tree after `from` was renamed to `to` in the same Folder, so the rename shows before the next read. */
export function movedTree(tree: Folder, from: string, to: string): Folder {
  const move = (item: Item): Item => {
    const path = movedPath(item.path, from, to);
    if (item.kind !== 'folder')
      return path === item.path ? item : { ...item, path, name: titleOf(path) };
    const children = item.children.map(move);
    // Only the renamed item's own Folder needs sorting again.
    if (children.some((c) => c.path === to)) children.sort(byName);
    return {
      ...item,
      path,
      name: path === item.path ? item.name : path.slice(path.lastIndexOf('/') + 1),
      children,
    };
  };
  const renamed = move(tree) as Folder;
  const parent = parentOf(to);
  if (parent === parentOf(from)) return renamed;
  // A move: out of its old Folder, into its new one if that is listed (a rescan brings new Folders).
  let moved: Item | undefined;
  const out = (f: Folder): Folder => ({
    ...f,
    children: f.children.flatMap((c): Item[] =>
      c.path === to ? ((moved = c), []) : c.kind === 'folder' ? [out(c)] : [c],
    ),
  });
  const into = (f: Folder): Folder =>
    f.path === parent
      ? { ...f, children: [...f.children, moved!].sort(byName) }
      : { ...f, children: f.children.map((c) => (c.kind === 'folder' ? into(c) : c)) };
  const without = out(renamed);
  return moved ? into(without) : without;
}

/** Wraps a read so a call overtaken by a later one resolves undefined: an older tree never replaces a newer one. */
export function latestOnly<A extends unknown[], T>(
  read: (...args: A) => Promise<T>,
): (...args: A) => Promise<T | undefined> {
  let latest = 0;
  return async (...args) => {
    const mine = ++latest;
    const value = await read(...args);
    return mine === latest ? value : undefined;
  };
}

/** A Folder's count as its row shows and VoiceOver reads it: "3 items", "1 item", "empty". */
export const itemCount = (n: number) => (n === 0 ? 'empty' : n === 1 ? '1 item' : `${n} items`);
