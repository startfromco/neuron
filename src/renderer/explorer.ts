import type { Folder, Item } from '../shared/notebook';

/** One visible row of the Explorer; `depth` is the number of Sidelines before it. */
export type Row = { item: Item; depth: number };

/** The selected row and the unfolded Folders, each by path. */
export type Selection = { selected: string; unfolded: ReadonlySet<string> };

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

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** `unfolded` plus every Folder above `path`, so its row shows; the same set if nothing changes. */
export function reveal(unfolded: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const above: string[] = [];
  for (let p = parentOf(path); p; p = parentOf(p)) if (!unfolded.has(p)) above.push(p);
  return above.length ? new Set([...unfolded, ...above]) : unfolded;
}

/** The Explorer's keys (spec section 8). Enter on a Note is left to whoever opens Notes. */
export function press(rows: Row[], s: Selection, key: string): Selection {
  const i = Math.max(
    0,
    rows.findIndex((row) => row.item.path === s.selected),
  );
  const item = rows[i]?.item;
  if (!item) return s;
  const select = (index: number) => ({ ...s, selected: rows[index]!.item.path });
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
