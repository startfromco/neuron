import { linksChangedBy, linksTo, targetsIn, through } from '../shared/links';
import { isDrawing, parentOf } from '../shared/notebook';
import { resolverOf, type Resolver } from '../shared/resolver';

/**
 * Which Notes link where (spec section 6), for rename. Built in the background from disk and kept
 * current on save and rename; it lives in the main process, so it never holds up a keystroke.
 * Only the Notebook index (`notebook-index.ts`) holds one.
 */
export function linkIndex(read: (path: string) => Promise<string>) {
  /** Each Note's Link targets, as written. */
  const index = new Map<string, string[]>();
  /** Every Note and Drawing in the Notebook, which Links resolve against. */
  let linkables = new Set<string>();
  /** What Links resolve through: made from `linkables` when first asked for, and again only after they change. */
  let resolver: Resolver | undefined;
  const resolved = () => (resolver ??= resolverOf([...linkables]));
  const savedDuringBuild = new Set<string>();
  /** While a build reads: where a path it was given is now, after the moves since it began. */
  let since: ((path: string) => string) | null = null;
  return {
    /**
     * Reads every Note but the `online` ones: reading those downloads them (spec section 16).
     * `paths` holds the Drawings too: Links resolve to them, but they hold no Links.
     */
    async build(paths: readonly string[], online: ReadonlySet<string> = new Set()) {
      savedDuringBuild.clear();
      since = (path) => path;
      linkables = new Set(paths);
      resolver = undefined;
      for (const path of index.keys()) if (!linkables.has(path)) index.delete(path); // gone since
      const where = (path: string) => since?.(path) ?? path;
      try {
        for (const path of paths) {
          if (online.has(path) || isDrawing(path)) continue;
          const text = await read(where(path)).catch(() => null);
          // A move or a save while it read: the text belongs where the Note is now, if it is still in.
          const now = where(path);
          if (text !== null && linkables.has(now) && !savedDuringBuild.has(now))
            index.set(now, targetsIn(text, now));
        }
      } finally {
        since = null;
      }
    },
    saved(path: string, text: string) {
      savedDuringBuild.add(path);
      if (!linkables.has(path)) resolver = undefined;
      linkables.add(path);
      index.set(path, targetsIn(text, path));
    },
    /** Each Note or Folder at a `from` of `pairs` is now at its `to`; none is inside another. */
    moved(pairs: readonly (readonly [string, string])[]) {
      const move = through(pairs);
      const before = since;
      if (before) since = (path) => move(before(path));
      linkables = new Set([...linkables].map(move));
      resolver = undefined;
      // All out, then all in: one Note's new path may be another's old one.
      const out = [...index].filter(([path]) => move(path) !== path);
      for (const [path] of out) index.delete(path);
      for (const [path, targets] of out) index.set(move(path), targets);
    },
    /** The Notes, Drawings or Folders at `paths` left the Notebook (archived, trashed or removed): their Notes no longer link or resolve. */
    gone(...paths: string[]) {
      if (!paths.length) return;
      const roots = new Set(paths);
      const under = (p: string) => {
        for (let at = p; at; at = parentOf(at)) if (roots.has(at)) return true;
        return false;
      };
      linkables = new Set([...linkables].filter((p) => !under(p)));
      resolver = undefined;
      for (const p of [...index.keys()]) if (under(p)) index.delete(p);
    },
    linkables: () => [...linkables],
    /** The resolver over every Note and Drawing in the Notebook: the same one until they change. */
    resolver: resolved,
    /** The Notes whose Links resolve to one of `paths`. */
    linksTo: (paths: readonly string[]) => linksTo(index, paths, resolved()),
    /** The Notes with a Link that would open a different Note once `move` moves Notes. */
    changedBy: (move: (path: string) => string) => linksChangedBy(index, resolved(), move),
  };
}
