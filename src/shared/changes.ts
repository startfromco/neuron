import { movedPath } from './links';
import { nameKey } from './resolver';
import { byName, isIn, parentOf, type Files, type Folder, type Item } from './notebook';

/**
 * What changed in a Notebook's listing, as main sends it to the window after load (spec section
 * 3): never the whole listing, only the items that changed.
 */
export type ListingChanges = {
  /** Paths of Notes, Drawings or whole Folders gone from the listing; applied first. */
  removed: string[];
  /** Items as they are now at their paths: added, changed, moved there, or online status changed. A Folder comes whole. */
  put: Item[];
};

/** What changed in a Special folder's listing (the Archive or the Trash), `folder` being its path. */
export type SpecialChanges = ListingChanges & { folder: string };

/**
 * What one of Neuron's own actions changed in the listings the window holds (spec section 3): main
 * answers each with these, so the window never reads a listing again after one.
 */
export type Listings = { notebook: ListingChanges; archive: SpecialChanges; trash: SpecialChanges };

/**
 * What adding or deleting Attachments changed among the Notebook's files that are not Notes, as main
 * answers it: `folder` is the attachment folder, and each Attachment a Note-shaped row, as its listing
 * has them. One used where it is may be outside that folder. `alike` are the other files there of the
 * same name as one of them; any more the window lists are gone.
 */
export type FileChanges = SpecialChanges & { alike?: string[] };

/** The Notebook's other files after `changes`; the same object when they change nothing. */
export function applyFiles(was: Files, { removed, put, alike = [] }: FileChanges): Files {
  // Files moved or deleted in Finder are not heard of, and an Embed must not find one that is gone.
  const names = new Set(put.map(({ path }) => nameKey(path)));
  const there = new Set([...put.map(({ path }) => path), ...alike]);
  const files = new Set(was.files.filter((path) => there.has(path) || !names.has(nameKey(path))));
  for (const path of removed) files.delete(path);
  for (const { path } of put) files.add(path);
  const same = files.size === was.files.length && was.files.every((path) => files.has(path));
  return same ? was : { ...was, files: [...files] };
}

const hidden = (path: string) => path.split('/').some((part) => part.startsWith('.'));
/**
 * The Notebook's other files after Neuron's own `moves`; the same object when they move none. One into
 * a hidden Folder, as the Trash may be, changes nothing: no Embed finds the files there, and undone
 * they are where they were.
 */
export function moveFiles(was: Files, moves: readonly { from: string; to: string }[]): Files {
  const real = moves.filter((m) => !hidden(m.from) && !hidden(m.to));
  // A batch may move a thousand Notes: each file looks up only the moves of itself and the Folders above it.
  const starts = Map.groupBy(real.keys(), (i) => real[i]!.from);
  const moved = (path: string, last = -1): string => {
    let next = real.length;
    for (let at = path; at; at = parentOf(at))
      next = Math.min(next, starts.get(at)?.find((i) => i > last) ?? next);
    const move = real[next];
    return move ? moved(movedPath(path, move.from, move.to), next) : path;
  };
  const files = was.files.map((path) => moved(path));
  return files.every((path, i) => path === was.files[i]) ? was : { ...was, files };
}

/** The attachment folder's listing after `changes`, as `applySpecial` gives it; null when there is none. */
export function applyAttachments(tree: Folder | null, changes: FileChanges): Folder | null {
  const { folder, removed, put } = changes;
  // '' is the Notebook itself, which Obsidian's setting may name.
  const inside = (path: string) => !folder || isIn(folder, path);
  return applySpecial(tree, {
    folder,
    removed: removed.filter(inside),
    put: put.filter(({ path }) => inside(path)),
  });
}

/**
 * A Special folder's listing after `changes`: null when the folder is gone, made when the first item
 * goes into one not there; otherwise as `applyChanges` gives it.
 */
export function applySpecial(tree: Folder | null, changes: SpecialChanges): Folder | null {
  const { folder, removed, put } = changes;
  if (removed.includes(folder)) tree = null;
  const whole = put.findLast((item) => item.path === folder);
  if (whole?.kind === 'folder') tree = whole;
  const rest = {
    removed: removed.filter((p) => p !== folder),
    put: put.filter((i) => i !== whole),
  };
  if (!rest.put.length && (!tree || !rest.removed.length)) return tree;
  const name = folder.slice(folder.lastIndexOf('/') + 1);
  return applyChanges(tree ?? { kind: 'folder', name, path: folder, children: [] }, rest);
}

/**
 * The listing after `changes`, sharing every Folder they leave alone; the same tree when they change
 * nothing. One pass: each Folder the changes reach is read and rebuilt once, however many items in
 * it change, so a batch of a thousand moves costs what a thousand items cost, not a thousand times
 * the Folder.
 */
export function applyChanges(tree: Folder, changes: ListingChanges): Folder {
  return apply(tree, changes.removed, changes.put);
}

/** What happens to one child of a Folder: gone, put whole, or changed below. */
type Plan = { gone: boolean; whole?: Item; removed: string[]; put: Item[] };

/** `folder` with the paths in `removed` taken out, then the items in `put` put in, in that order. */
function apply(folder: Folder, removed: string[], put: Item[]): Folder {
  const start = folder.path ? folder.path.length + 1 : 0;
  const plans = new Map<string, Plan>();
  const planFor = (path: string) => {
    const end = path.indexOf('/', start);
    const child = end === -1 ? path : path.slice(0, end);
    let plan = plans.get(child);
    if (!plan) plans.set(child, (plan = { gone: false, removed: [], put: [] }));
    return { plan, exact: end === -1 };
  };
  for (const path of removed) {
    if (path === folder.path) continue;
    const { plan, exact } = planFor(path);
    if (exact) {
      plan.gone = true;
      plan.removed = [];
    } else if (!plan.gone) plan.removed.push(path);
  }
  for (const item of put) {
    if (item.path === folder.path) continue;
    const { plan, exact } = planFor(item.path);
    // A Folder put whole replaces whatever was put under it before.
    if (exact) {
      plan.whole = item;
      plan.put = [];
    } else plan.put.push(item);
  }
  if (plans.size === 0) return folder;

  const kept: Item[] = [];
  const added: Item[] = [];
  let changed = false;
  for (const child of folder.children) {
    const plan = plans.get(child.path);
    if (!plan) {
      kept.push(child);
      continue;
    }
    plans.delete(child.path);
    const next = plan.whole
      ? fill(plan.whole, plan.put)
      : plan.gone
        ? fill(null, plan.put, child.path)
        : child.kind === 'folder'
          ? apply(child, plan.removed, plan.put)
          : fill(child, plan.put);
    if (next === child) kept.push(child);
    else {
      changed = true;
      // The same Title keeps its place: a Note changed or turned online-only does not move.
      if (next?.name === child.name) kept.push(next);
      else if (next) added.push(next);
    }
  }
  for (const [path, plan] of plans) {
    const next = fill(plan.whole ?? null, plan.put, path);
    if (next) {
      changed = true;
      added.push(next);
    }
  }
  if (!changed) return folder;
  return { ...folder, children: merge(kept, added.sort(byName)) };
}

/**
 * `item` with `put` put under it; when there is nothing to put it under, a Folder at `path` made
 * for them. Null when nothing is left.
 */
function fill(item: Item | null, put: Item[], path = item?.path ?? ''): Item | null {
  if (put.length === 0) return item;
  const folder: Folder =
    item?.kind === 'folder'
      ? item
      : { kind: 'folder', name: path.slice(path.lastIndexOf('/') + 1), path, children: [] };
  return apply(folder, [], put);
}

/** Two lists in Explorer order as one, each added item after the kept ones it sorts equal to. */
function merge(kept: Item[], added: Item[]): Item[] {
  if (added.length === 0) return kept;
  const out: Item[] = [];
  let k = 0;
  for (const item of added) {
    while (k < kept.length && byName(kept[k]!, item) <= 0) out.push(kept[k++]!);
    out.push(item);
  }
  while (k < kept.length) out.push(kept[k++]!);
  return out;
}
