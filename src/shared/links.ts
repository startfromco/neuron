/** Links (spec section 6): reading, resolving and writing them. Pure; Notes are paths inside the Notebook. */
import {
  conflicted,
  isDrawing,
  notesAndDrawingsIn,
  parentOf,
  titleOf,
  type Folder,
} from './notebook';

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
const nameKey = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

/** Paths by lower-cased file name: `resolve` given these looks only at the paths a name can match, not at every one. */
export type Names = ReadonlyMap<string, readonly string[]>;
export function namesOf(paths: readonly string[]): Names {
  const names = new Map<string, string[]>();
  for (const path of paths) {
    const key = nameKey(path);
    const list = names.get(key);
    if (list) list.push(path);
    else names.set(key, [path]);
  }
  return names;
}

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

/** Whether a Link target names a Drawing: it carries the extension (ADR 0003). */
export const drawingTarget = (target: string) => /\.excalidraw$/i.test(target);

/**
 * The Note or Drawing `target` opens, from the Note at `from`; null for a Broken link. Case is
 * ignored. A target ending `.excalidraw` opens only a Drawing, any other only a Note. A shared
 * Title goes to the one in `from`'s Folder, then the shortest path.
 */
export const resolve = (target: string, from: string, notes: readonly string[] | Names) =>
  resolveFile(drawingTarget(target) ? target : `${target.replace(/\.md$/i, '')}.md`, from, notes);

/** The file an Embed's `name` (`photo.png` or `Folder/photo.png`) shows, by the same rules; null if there is none. */
export function resolveFile(
  name: string,
  from: string,
  paths: readonly string[] | Names,
): string | null {
  const t = name.toLowerCase();
  const here = folderOf(from).toLowerCase();
  let best: string | null = null;
  for (const path of paths instanceof Map ? (paths.get(nameKey(t)) ?? []) : paths) {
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

/** `url` if it is an http, https or mailto address, the only ones a Note may open; null otherwise. Note text is untrusted. */
export function webAddress(url: string): string | null {
  return URL.canParse(url) && ['http:', 'https:', 'mailto:'].includes(new URL(url).protocol)
    ? url
    : null;
}

const LINKS = /(!?)\[\[([^\]\n]+)\]\]|(!?)\[[^\]\n]*\]\(([^)\s]+\.md)\)/g;

/** Every Link and Note Embed target in a Note's text, in order, for rename. Images are not Links. */
export function targetsIn(text: string, from: string): string[] {
  const out: string[] = [];
  // shortcut: Links inside code are counted too; parse with the markdown tree if that misleads rename.
  for (const m of text.matchAll(LINKS)) {
    if (m[2] !== undefined) out.push(parseLink(m[2]).target);
    if (m[4] !== undefined && !m[3]) {
      const target = markdownTarget(m[4], from);
      if (target) out.push(target);
    }
  }
  return out;
}

/** A Link target naming `path` by its path: a Note's without `.md`, a Drawing's whole. */
const pathTarget = (path: string) => (isDrawing(path) ? path : path.slice(0, -'.md'.length));
/** A Link target naming `path` by its Title: a Drawing's keeps its extension. */
const titleTarget = (path: string) =>
  isDrawing(path) ? path.slice(path.lastIndexOf('/') + 1) : titleOf(path);

/**
 * How Neuron writes a Link to `path`: `[[Title]]` (`[[Title.excalidraw]]` for a Drawing), or
 * `[[Folder/Title|Title]]` when another of its kind shares the Title.
 */
export function linkText(path: string, notes: readonly string[]) {
  const name = titleTarget(path).toLowerCase();
  const shared = notes.some((n) => n !== path && titleTarget(n).toLowerCase() === name);
  return shared ? `[[${pathTarget(path)}|${titleOf(path)}]]` : `[[${titleTarget(path)}]]`;
}

/** Where following a Broken link creates its Note or Drawing: the current Note's Folder, or the path the Link names. */
export const brokenPath = (target: string, from: string) =>
  `${target.includes('/') ? '' : folderOf(from)}${target}${drawingTarget(target) ? '' : '.md'}`;

/** The Notes whose Links resolve to one of `paths`, given each Note's Link targets. */
export function linksTo(
  index: ReadonlyMap<string, readonly string[]>,
  paths: readonly string[],
  notes: readonly string[],
) {
  const wanted = new Set(paths);
  const names = namesOf(notes);
  // Only a target ending in one of their Titles can resolve to them; the rest skip `resolve`.
  const titles = new Set(paths.map((p) => titleOf(p).toLowerCase()));
  const named = (t: string) => titles.has(titleOf(t.toLowerCase()));
  return [...index]
    .filter(([from, targets]) =>
      targets.some((t) => named(t) && wanted.has(resolve(t, from, names) ?? '')),
    )
    .map(([from]) => from);
}

/**
 * The Notes with a Link that would open a different Note once `move` moves Notes: each Link to a
 * moved Note, each Link a moved Note's Title would take over, and the moved Notes' own Links.
 */
export function linksChangedBy(
  index: ReadonlyMap<string, readonly string[]>,
  notes: readonly string[],
  move: (path: string) => string,
) {
  const before = namesOf(notes);
  const after = namesOf(notes.map(move));
  const lower = (t: string) => titleOf(t.toLowerCase());
  const titles = new Set(
    notes.filter((n) => move(n) !== n).flatMap((n) => [lower(n), lower(move(n))]),
  );
  return [...index]
    .filter(([from, targets]) =>
      move(from) !== from
        ? targets.length > 0 // a relative markdown link changes with its Note's Folder
        : targets.some((t) => {
            const was = titles.has(lower(t)) && resolve(t, from, before);
            return was && move(was) !== resolve(t, from, after);
          }),
    )
    .map(([from]) => from);
}

/** Where `path` is once the Note or Folder at `from` is at `to`. */
export const movedPath = (path: string, from: string, to: string) =>
  path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;

/** Where `path` is once each [from, to] of `pairs`, none inside another, has moved: one lookup per Folder above it, however many pairs. */
export const through = (pairs: readonly (readonly [string, string])[]) => {
  const tos = new Map(pairs);
  return (path: string) => {
    for (let at = path; at; at = parentOf(at)) {
      const to = tos.get(at);
      if (to !== undefined) return to + path.slice(at.length);
    }
    return path;
  };
};

/** One rewritten Link: its text now, and before. */
export type Edit = [now: string, was: string];

/** A Link target for the Note at `path`, written in the Note at `from`: its Title, or its path when the Title alone opens another Note or `was` was a path. */
function targetFor(was: string, path: string, from: string, notes: readonly string[] | Names) {
  const title = titleTarget(path);
  return !was.includes('/') && resolve(title, from, notes) === path ? title : pathTarget(path);
}

/** The address of the Note at `path` from the Note at `from`, relative, as a markdown link writes it. */
function relativeUrl(path: string, from: string) {
  const here = folderOf(from).split('/').filter(Boolean);
  const there = path.split('/');
  let same = 0;
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++;
  return [...here.slice(same).map(() => '..'), ...there.slice(same)].join('/');
}

/**
 * The text of the Note that was at `at` and is now at `now`, with every Link that resolved (among
 * `before`) to a moved Note pointing at where `move` puts it (among `after`). Its `#Heading` and
 * `|shown text` stay. `edits` lists each rewritten Link in order, for `undoRewrites`.
 */
export function rewriteLinks(
  text: string,
  at: string,
  now: string,
  move: (path: string) => string,
  before: readonly string[] | Names,
  after: readonly string[] | Names,
) {
  const edits: Edit[] = [];
  const out = text.replace(
    LINKS,
    (whole, bang: string, inner?: string, mdBang?: string, url?: string) => {
      let next = whole;
      if (inner !== undefined) {
        const { target, shown } = parseLink(inner);
        const was = resolve(target, at, before);
        const to = was && move(was);
        if (to && resolve(target, now, after) !== to) {
          const written = targetFor(target, to, now, after);
          const i = inner.indexOf(target);
          // An Embed shows its Title anyway, and its `|` part is not shown text.
          const title =
            !bang && shown === null && written.includes('/') && !target.includes('/')
              ? `|${titleOf(to)}`
              : '';
          next = `${bang}[[${inner.slice(0, i)}${written}${inner.slice(i + target.length)}${title}]]`;
        }
      }
      if (url !== undefined && !mdBang) {
        const target = markdownTarget(url, at);
        const was = target && resolve(target, at, before);
        const to = was && move(was);
        if (to && resolve(markdownTarget(url, now) ?? '', now, after) !== to) {
          const rel = relativeUrl(to, now);
          // Spaces are always encoded, or the address ends at the first one.
          next = whole.replace(
            `(${url})`,
            `(${url === decodeURI(url) ? rel.replaceAll(' ', '%20') : encodeURI(rel)})`,
          );
        }
      }
      if (next !== whole) edits.push([next, whole]);
      return next;
    },
  );
  return { text: out, edits };
}

/** `text` with each rewritten Link put back, in order; Links edited since are left alone. */
export function undoRewrites(text: string, edits: readonly Edit[]) {
  let from = 0;
  for (const [now, was] of edits) {
    const i = text.indexOf(now, from);
    if (i === -1) continue;
    text = text.slice(0, i) + was + text.slice(i + now.length);
    from = i + was.length;
  }
  return text;
}

/** Every Note's and Drawing's path in a Folder, at any depth: what Links resolve against. */
export const linkablesIn = (folder: Folder): string[] =>
  notesAndDrawingsIn(folder).map((item) => item.path);
/** Every Note's path in a Folder, at any depth. */
export const notesIn = (folder: Folder): string[] =>
  notesAndDrawingsIn(folder).flatMap((item) => (item.kind === 'note' ? [item.path] : []));
/** Every Drawing's path in a Folder, at any depth. */
export const drawingsIn = (folder: Folder): string[] =>
  notesAndDrawingsIn(folder).flatMap((item) => (item.kind === 'drawing' ? [item.path] : []));
