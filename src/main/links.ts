import { linksChangedBy, linksTo, targetsIn, through } from '../shared/links';
import { parentOf } from '../shared/notebook';
import { resolverOf, type Resolver } from '../shared/resolver';

/**
 * Which Notes link where (spec section 6), for rename. Its Links are stored beside Search, read in
 * the same pass as each Note's text; this keeps them in memory and current on save and rename. It
 * lives in the main process, so it never holds up a keystroke. Only the Notebook index
 * (`notebook-index.ts`) holds one.
 */
export function linkIndex() {
  /** Each Note's Link targets, as written. */
  const index = new Map<string, string[]>();
  /** Every Note and Drawing in the Notebook, which Links resolve against. */
  let linkables = new Set<string>();
  /** What Links resolve through: made from `linkables` when first asked for, and again only after they change. */
  let resolver: Resolver | undefined;
  const resolved = () => (resolver ??= resolverOf([...linkables]));
  /** Counts the saves and removals below, so a build knows which came after the walk it was given. */
  let clock = 0;
  /** Each path saved or gone since the walk of the last build: when, and whether it is there. */
  const since = new Map<string, { at: number; there: boolean }>();
  return {
    /** Taken before a walk of the Notebook, and given to `build` with what the walk found. */
    mark: () => clock,
    /**
     * Takes `paths` as the Notebook's Notes and Drawings, as a walk begun at `walkedAt` (a `mark`)
     * found them, then each Note's Links from `stored`, by Note as they stand once it settles, after
     * any moves meanwhile. Reads nothing. What was saved or went after the walk began stays as it
     * is: the walk may not have seen it. A Note missing from `stored` (never downloaded, unreadable, a
     * Drawing) links nowhere. When `stored` gives null, the Links stay as they are.
     */
    async build(
      paths: readonly string[],
      stored: () => Promise<ReadonlyMap<string, readonly string[]> | null>,
      walkedAt = clock,
    ) {
      for (const [path, change] of since) if (change.at <= walkedAt) since.delete(path); // the walk saw it
      linkables = new Set(paths);
      resolver = undefined;
      /** When `path`, or a Folder it is in, last went after the walk began: 0 when neither did. */
      const wentAt = (path: string) => {
        let last = 0;
        for (let at = path; at; at = parentOf(at)) {
          const change = since.get(at);
          if (change && !change.there) last = Math.max(last, change.at);
        }
        return last;
      };
      if ([...since.values()].some((change) => !change.there))
        for (const path of linkables) if (wentAt(path)) linkables.delete(path);
      for (const [path, change] of since)
        if (change.there && change.at > wentAt(path)) linkables.add(path);
      for (const path of index.keys()) if (!linkables.has(path)) index.delete(path); // gone since
      const targets = await stored();
      if (!targets) return;
      for (const path of linkables) {
        if (since.get(path)?.there) continue; // saved after the walk began: newer than what was stored
        const found = targets.get(path);
        if (found?.length) index.set(path, [...found]);
        else index.delete(path);
      }
    },
    saved(path: string, text: string) {
      since.set(path, { at: ++clock, there: true });
      if (!linkables.has(path)) resolver = undefined;
      linkables.add(path);
      const targets = targetsIn(text, path);
      if (targets.length) index.set(path, targets);
      else index.delete(path);
    },
    /** Each Note or Folder at a `from` of `pairs` is now at its `to`; none is inside another. */
    moved(pairs: readonly (readonly [string, string])[]) {
      const real = pairs.filter(([from, to]) => from !== to);
      if (!real.length) return;
      const move = through(real);
      // What was saved or went keeps its place in time at its new path.
      const before = [...since];
      since.clear();
      for (const [path, change] of before) since.set(move(path), change);
      linkables = new Set([...linkables].map(move));
      resolver = undefined;
      // All out, then all in: one Note's new path may be another's old one.
      const out = [...index].filter(([path]) => move(path) !== path);
      for (const [path] of out) index.delete(path);
      const destinations = new Set(real.map(([, to]) => to));
      for (const path of index.keys()) {
        for (let at = path; at; at = parentOf(at)) {
          if (destinations.has(at)) {
            index.delete(path);
            break;
          }
        }
      }
      for (const [path, targets] of out) index.set(move(path), targets);
    },
    /** The Notes, Drawings or Folders at `paths` left the Notebook (archived, trashed or removed): their Notes no longer link or resolve. */
    gone(...paths: string[]) {
      // A Note or Drawing costs itself; only a Folder, or a path never listed, is looked for below.
      const folders: string[] = [];
      clock++;
      for (const path of paths) since.set(path, { at: clock, there: false });
      for (const path of paths)
        if (linkables.delete(path)) {
          index.delete(path);
          resolver = undefined;
        } else folders.push(path);
      if (!folders.length) return;
      const roots = new Set(folders);
      const under = (p: string) => {
        for (let at = p; at; at = parentOf(at)) if (roots.has(at)) return true;
        return false;
      };
      for (const path of linkables)
        if (under(path)) {
          linkables.delete(path);
          index.delete(path);
          resolver = undefined;
        }
      for (const path of index.keys()) if (under(path)) index.delete(path);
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
