import { byName, type Folder, type Item } from './notebook';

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

/** The listing after `changes`, sharing every Folder they leave alone; the same tree when they change nothing. */
export function applyChanges(tree: Folder, changes: ListingChanges): Folder {
  let next = tree;
  for (const path of changes.removed) next = remove(next, path);
  for (const item of changes.put) next = put(next, item);
  return next;
}

/** `folder` without the item at `path`; the same Folder when it is not listed. */
function remove(folder: Folder, path: string): Folder {
  const at = folder.children.findIndex(
    (child) =>
      child.path === path || (child.kind === 'folder' && path.startsWith(`${child.path}/`)),
  );
  if (at === -1) return folder;
  const child = folder.children[at]!;
  const kept = child.path === path ? null : remove(child as Folder, path);
  if (kept === child) return folder;
  const children = [...folder.children];
  if (kept) children[at] = kept;
  else children.splice(at, 1);
  return { ...folder, children };
}

/** `folder` with `item` in place at its path. */
function put(folder: Folder, item: Item): Folder {
  const at = folder.children.findIndex((child) => child.path === item.path);
  // The same Title keeps its place: a Note changed or turned online-only does not move.
  if (at !== -1 && folder.children[at]!.name === item.name) {
    const children = [...folder.children];
    children[at] = item;
    return { ...folder, children };
  }
  const children = folder.children.filter((child) => child.path !== item.path);
  const inside = children.findIndex(
    (child) => child.kind === 'folder' && item.path.startsWith(`${child.path}/`),
  );
  if (inside !== -1) children[inside] = put(children[inside] as Folder, item);
  else {
    // A Folder the item needs that is not listed yet: made empty, then filled.
    const below = item.path.indexOf('/', folder.path ? folder.path.length + 1 : 0);
    const path = item.path.slice(0, below);
    insert(
      children,
      below === -1
        ? item
        : put(
            { kind: 'folder', name: path.slice(path.lastIndexOf('/') + 1), path, children: [] },
            item,
          ),
    );
  }
  return { ...folder, children };
}

/** Puts `item` into the sorted `children` in Explorer order, so a batch of many never sorts each time. */
function insert(children: Item[], item: Item) {
  let low = 0;
  let high = children.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (byName(children[middle]!, item) <= 0) low = middle + 1;
    else high = middle;
  }
  children.splice(low, 0, item);
}
