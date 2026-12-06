import { linksTo, targetsIn } from '../shared/links';

/**
 * Which Notes link where (spec section 6), for rename. Built in the background from disk and kept
 * current on save; it lives in the main process, so it never holds up a keystroke.
 */
export function linkIndex(read: (path: string) => Promise<string>) {
  /** Each Note's Link targets, as written. */
  const index = new Map<string, string[]>();
  const savedDuringBuild = new Set<string>();
  return {
    async build(paths: readonly string[]) {
      savedDuringBuild.clear();
      for (const path of paths) {
        const text = await read(path).catch(() => null);
        if (text !== null && !savedDuringBuild.has(path)) index.set(path, targetsIn(text, path));
      }
    },
    saved(path: string, text: string) {
      savedDuringBuild.add(path);
      index.set(path, targetsIn(text, path));
    },
    /** The Notes whose Links resolve to `path`. */
    linksTo: (path: string, notes: readonly string[]) => linksTo(index, path, notes),
  };
}
