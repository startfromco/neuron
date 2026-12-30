/**
 * The Link resolver (spec section 6): what a Link or an Embed opens. Built once from a set of paths,
 * it looks a name up among only the paths that end in it, never across the whole Notebook. Pure
 * and immutable: a changed set of paths makes a new one.
 */
import { conflicted } from './notebook';

export type Resolver = {
  /** Every Note and Drawing in the Notebook, as given (not the Archive): Titles are suggested from these. */
  readonly paths: readonly string[];
  /**
   * The Note or Drawing `target` opens from the Note at `from`: one in the Notebook, else one in
   * the Archive; null for a Broken link. Case is ignored, and how accents are spelled. A target ending `.excalidraw` opens only
   * a Drawing, one ending `.todo` only a Todo, any other only a Note (ADR 0003). A Conflicted copy is never one. A shared Title
   * goes to the one in `from`'s Folder, then the shortest path.
   */
  link(target: string, from: string): string | null;
  /** As `link`, in the Notebook only: what a Note Embed shows. */
  inNotebook(target: string, from: string): string | null;
  /** The file an Embed's `name` (`photo.png` or `Folder/photo.png`) shows among the Notebook's other files, by the same rules; null if there is none. */
  file(name: string, from: string): string | null;
};

/** Whether a Link target names a Drawing: it carries the extension (ADR 0003). */
export const drawingTarget = (target: string) => /\.excalidraw$/i.test(target);
/** Whether a Link target names a Todo: it carries the extension too (spec section 27). */
export const todoTarget = (target: string) => /\.todo$/i.test(target);
/** Whether a Link target carries its extension, so names a Drawing or a Todo and never a Note. */
export const jsonTarget = (target: string) => drawingTarget(target) || todoTarget(target);

/**
 * A resolver over the Notebook's Notes and Drawings (`paths`), the Archive's (`archived`), and the
 * Notebook's other files (`files`), which Embeds of Attachments show. Each lookup is built on its
 * first use.
 */
export function resolverOf(
  paths: readonly string[],
  { archived = [], files = [] }: { archived?: readonly string[]; files?: readonly string[] } = {},
): Resolver {
  const notebook = lookup(paths);
  const archive = lookup(archived);
  const other = lookup(files);
  const inNotebook = (target: string, from: string) => notebook.find(fileName(target), from);
  return Object.freeze({
    paths: notebook.paths,
    link: (target: string, from: string) =>
      inNotebook(target, from) ?? archive.find(fileName(target), from),
    inNotebook,
    file: (name: string, from: string) => other.find(name, from),
  });
}

/** The file name a Link target names: a Note's gets `.md`, a Drawing's or Todo's keeps its extension. */
const fileName = (target: string) =>
  jsonTarget(target) ? target : `${target.replace(/\.md$/i, '')}.md`;

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const depth = (path: string) => path.split('/').length;
/** `name`, a Title, file name or path, as names are compared: case ignored, and an accent one letter however it is spelled. */
export const fold = (name: string) => name.normalize('NFC').toLowerCase();
/** What two file names the Mac takes for one share. */
export const nameKey = (path: string) => fold(path.slice(path.lastIndexOf('/') + 1));

/** Paths by the `nameKey` of their file name, built on the first `find`. */
function lookup(given: readonly string[]) {
  const paths = Object.freeze([...given]);
  let names: Map<string, string[]> | undefined;
  return {
    paths,
    find(name: string, from: string): string | null {
      if (!names) {
        names = new Map();
        for (const path of paths) {
          const key = nameKey(path);
          const list = names.get(key);
          if (list) list.push(path);
          else names.set(key, [path]);
        }
      }
      const t = fold(name);
      const here = fold(folderOf(from));
      let best: string | null = null;
      for (const path of names.get(nameKey(t)) ?? []) {
        const p = fold(path);
        // A name matches the last part of a path; `Folder/name` matches its last parts.
        if (conflicted(path) || (p !== t && !p.endsWith(`/${t}`))) continue;
        if (!best || better(path, best, here)) best = path;
      }
      return best;
    },
  };
}

function better(a: string, b: string, here: string) {
  const ah = fold(folderOf(a)) === here;
  const bh = fold(folderOf(b)) === here;
  if (ah !== bh) return ah;
  return (depth(a) - depth(b) || a.length - b.length || a.localeCompare(b)) < 0;
}
