/** Links (spec section 6): reading, resolving and writing them. Pure; Notes are paths inside the Notebook. */
import type { Folder } from './notebook';

export type Link = {
  /** `Title` or `Folder/Title`. */
  target: string;
  /** The heading to scroll to; null for none or a block id (`#^id` opens at the top). */
  heading: string | null;
  /** The text after the bar, shown in place of the Link. */
  shown: string | null;
};

const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const depth = (path: string) => path.split('/').length;
/** Spec section 16: the words `conflicted copy` in the filename's trailing brackets. */
const conflicted = (path: string) => /\([^()]*conflicted copy[^()]*\)\.md$/i.test(path);

/** The parts of a `[[...]]`, given the text between the brackets. */
export function parseLink(inner: string): Link {
  const bar = inner.indexOf('|');
  const shown = bar === -1 ? null : inner.slice(bar + 1);
  const ref = bar === -1 ? inner : inner.slice(0, bar);
  const hash = ref.indexOf('#');
  const heading = hash === -1 ? null : ref.slice(hash + 1);
  return {
    target: (hash === -1 ? ref : ref.slice(0, hash)).trim(),
    heading: heading && !heading.startsWith('^') ? heading.trim() : null,
    shown,
  };
}

/**
 * The Note `target` opens, from the Note at `from`; null for a Broken link. Case is ignored.
 * A shared Title goes to the Note in `from`'s Folder, then the shortest path.
 */
export const resolve = (target: string, from: string, notes: readonly string[]) =>
  resolveFile(`${target.replace(/\.md$/i, '')}.md`, from, notes);

/** The file an Embed's `name` (`photo.png` or `Folder/photo.png`) shows, by the same rules; null if there is none. */
export function resolveFile(name: string, from: string, paths: readonly string[]): string | null {
  const t = name.toLowerCase();
  const here = folderOf(from).toLowerCase();
  let best: string | null = null;
  for (const path of paths) {
    const p = path.toLowerCase();
    // A name matches the last part of a path; `Folder/name` matches its last parts.
    if (conflicted(path) || (p !== t && !p.endsWith(`/${t}`))) continue;
    if (!best || better(path, best, here)) best = path;
  }
  return best;
}

function better(a: string, b: string, here: string) {
  const ah = folderOf(a).toLowerCase() === here;
  const bh = folderOf(b).toLowerCase() === here;
  if (ah !== bh) return ah;
  return (depth(a) - depth(b) || a.length - b.length || a.localeCompare(b)) < 0;
}

/** A Markdown link's address as a Link target, relative to `from`; null if it is not a Note. */
export function markdownTarget(url: string, from: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  const parts: string[] = [];
  for (const part of (folderOf(from) + decodeURI(url).replace(/\.md$/, '')).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

const LINKS = /(!?)\[\[([^\]\n]+)\]\]|(!?)\[[^\]\n]*\]\(([^)\s]+\.md)\)/g;

/** Every Link target in a Note's text, in order. Embeds and images are not Links. */
export function targetsIn(text: string, from: string): string[] {
  const out: string[] = [];
  // shortcut: Links inside code are counted too; parse with the markdown tree if that misleads rename.
  for (const m of text.matchAll(LINKS)) {
    if (m[2] !== undefined && !m[1]) out.push(parseLink(m[2]).target);
    if (m[4] !== undefined && !m[3]) {
      const target = markdownTarget(m[4], from);
      if (target) out.push(target);
    }
  }
  return out;
}

const titleOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.md'.length);

/** How Neuron writes a Link to `path`: `[[Title]]`, or `[[Folder/Title|Title]]` when the Title is shared. */
export function linkText(path: string, notes: readonly string[]) {
  const title = titleOf(path);
  const shared = notes.some((n) => n !== path && titleOf(n).toLowerCase() === title.toLowerCase());
  return shared ? `[[${path.slice(0, -'.md'.length)}|${title}]]` : `[[${title}]]`;
}

/** Where following a Broken link creates its Note: the current Note's Folder, or the path the Link names. */
export const brokenPath = (target: string, from: string) =>
  `${target.includes('/') ? '' : folderOf(from)}${target}.md`;

/** The Notes whose Links resolve to `path`, given each Note's Link targets. */
export function linksTo(
  index: ReadonlyMap<string, readonly string[]>,
  path: string,
  notes: readonly string[],
) {
  return [...index]
    .filter(([from, targets]) => targets.some((t) => resolve(t, from, notes) === path))
    .map(([from]) => from);
}

/** Every Note's path in a Folder, at any depth. */
export const notesIn = (folder: Folder): string[] =>
  folder.children.flatMap((item) => (item.kind === 'note' ? [item.path] : notesIn(item)));
