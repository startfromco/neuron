import { linksChangedBy, linksTo, movedPath, targetsIn } from '../shared/links';
import { isDrawing } from '../shared/notebook';

/**
 * Which Notes link where (spec section 6), for rename. Built in the background from disk and kept
 * current on save and rename; it lives in the main process, so it never holds up a keystroke.
 */
export function linkIndex(read: (path: string) => Promise<string>) {
  /** Each Note's Link targets, as written. */
  const index = new Map<string, string[]>();
  /** Every Note and Drawing in the Notebook, which Links resolve against. */
  let linkables = new Set<string>();
  const savedDuringBuild = new Set<string>();
  /** Moves so far, so a build from a tree read before one can be dropped. */
  let moves = 0;
  return {
    /**
     * Reads every Note but the `online` ones: reading those downloads them (spec section 16).
     * `paths` holds the Drawings too: Links resolve to them, but they hold no Links.
     * `readAt` is `moves()` from before `paths` were read: a move since then makes them stale.
     */
    async build(paths: readonly string[], online: ReadonlySet<string> = new Set(), readAt = moves) {
      if (readAt !== moves) return;
      savedDuringBuild.clear();
      linkables = new Set(paths);
      for (const path of paths) {
        if (online.has(path) || isDrawing(path)) continue;
        const text = await read(path).catch(() => null);
        if (text !== null && !savedDuringBuild.has(path)) index.set(path, targetsIn(text, path));
      }
    },
    saved(path: string, text: string) {
      savedDuringBuild.add(path);
      linkables.add(path);
      index.set(path, targetsIn(text, path));
    },
    /** The Note or Folder at `from` is now at `to`. */
    moved(from: string, to: string) {
      moves++;
      const move = (path: string) => movedPath(path, from, to);
      linkables = new Set([...linkables].map(move));
      for (const [path, targets] of [...index]) {
        if (move(path) === path) continue;
        index.delete(path);
        index.set(move(path), targets);
      }
    },
    /** The Note or Folder at `path` left the Notebook (archived or trashed): its Notes no longer link or resolve. */
    gone(path: string) {
      moves++;
      const under = (p: string) => movedPath(p, path, '\0') !== p;
      linkables = new Set([...linkables].filter((p) => !under(p)));
      for (const p of [...index.keys()]) if (under(p)) index.delete(p);
    },
    linkables: () => [...linkables],
    moves: () => moves,
    /** The Notes whose Links resolve to one of `paths`. */
    linksTo: (paths: readonly string[]) => linksTo(index, paths, [...linkables]),
    /** The Notes with a Link that would open a different Note once `move` moves Notes. */
    changedBy: (move: (path: string) => string) => linksChangedBy(index, [...linkables], move),
  };
}
