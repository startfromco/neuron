import type { Listings, SpecialChanges } from '../shared/changes';
import { movedPath } from '../shared/links';
import { isIn, kindOf, type Moved, type OutsideChanges } from '../shared/notebook';

/**
 * What the other windows on a Notebook are sent of one of Neuron's own actions in one of them: what
 * it changed in the listings, and, as the change detector would tell them, what they show. A move
 * within the Notebook moves their Tabs; one into the Archive or the Trash reads there as its Notes and
 * Drawings removed, and one back as them added, so no Tab follows a Note into a read-only Special
 * folder, nor its unsaved typing with it.
 */
export function toOthers(listings: Listings, moved: readonly Moved[]): OutsideChanges {
  const { notebook: listing, archive, trash } = listings;
  const listed = (path: string) => !isIn(archive.folder, path) && !isIn(trash.folder, path);
  const touched = (part: SpecialChanges) => part.removed.length > 0 || part.put.length > 0;
  const changed = new Set(Object.keys(Object.assign({}, ...moved.map((m) => m.written))));
  const removed = new Set<string>();
  const follow: { from: string; to: string }[] = [];
  for (const m of moved) {
    if (m.from === m.to) continue;
    if (listed(m.to)) {
      if (listed(m.from)) follow.push({ from: m.from, to: m.to });
      else
        for (const path of [
          ...m.notes.map((note, i) => m.after?.[i] ?? movedPath(note, m.from, m.to)),
          ...(m.drawings ?? []),
        ])
          changed.add(path);
      continue;
    }
    for (const path of [...m.notes, ...(m.drawingsBefore ?? [])]) removed.add(path);
    if (kindOf(m.from)) removed.add(m.from);
  }
  return {
    listing,
    // Only when the action reached the Archive or the Trash.
    ...(touched(archive) || touched(trash) ? { specials: { archive, trash } } : {}),
    changed: [...changed].filter(listed),
    removed: [...removed],
    moved: follow,
  };
}
