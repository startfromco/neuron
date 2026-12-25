/**
 * The window's listing: what the Notebook, the Archive, the Trash and the Attachments hold, and
 * everything derived from them that Views read — the Command palette's entries, the paths Links
 * resolve against, the online-only set, the Bookmarks rows and the Link resolver.
 *
 * Every change goes through `reduceListing`, and a derived value keeps its identity while what it
 * is derived from is equal: a listing main sends again unchanged returns the same Listing, so
 * nothing re-renders, and the resolver changes only when a path is added, removed or moved, so the
 * Editor does not rebuild its decorations for a Note's new text. Pure apart from `useListing`.
 */
import { useReducer } from 'react';
import { movedPath } from '../shared/links';
import {
  applyAttachments,
  applyChanges,
  applyFiles,
  applySpecial,
  moveFiles,
  type FileChanges,
  type ListingChanges,
  type Listings,
} from '../shared/changes';
import { resolverOf } from '../shared/resolver';
import { itemAt, type Files, type Folder, type Item, type Leaf } from '../shared/notebook';
import { bookmarkRows, type Row } from './explorer';
import type { Links } from './links';
import type { Entry } from './palette';

export type Listing = {
  /** The Notebook's Folders, Notes and Drawings; null before the first read. */
  readonly tree: Folder | null;
  /** The Archive folder, for the Archive View and Links to archived Notes; null when there is none. */
  readonly archive: Folder | null;
  /** The Trash folder, for the Trash View; null when there is none. */
  readonly trash: Folder | null;
  /** The attachment folder, for the Attachments View; null when there is none. */
  readonly attachments: Folder | null;
  /** The Notebook's root and its other files, which Embeds of Attachments show; null until read. */
  readonly files: Files | null;
  /** The bookmarked Notes by path, from the Search index. */
  readonly bookmarked: ReadonlySet<string>;

  /** Every Note and Drawing as the Command palette lists them, in Explorer order. */
  readonly entries: Entry[];
  /** Every Note's and Drawing's path in the Notebook, in Explorer order. */
  readonly paths: readonly string[];
  /** Every Note's and Drawing's path in the Archive, so a Link to one is not a Broken link. */
  readonly archived: readonly string[];
  /** The online-only Notes and Drawings in the Notebook. */
  readonly online: ReadonlySet<string>;
  /** The Bookmarks View's rows, A to Z. */
  readonly bookmarks: Row[];
  /** What Links and Embeds open, in every Editor and the Peek. */
  readonly links: Links;
};

export type ListingAction =
  /** The whole Notebook, as main listed it. */
  | { type: 'notebook'; tree: Folder }
  /** A Special folder's whole listing, or null when it does not exist. */
  | { type: 'archive' | 'trash' | 'attachments'; tree: Folder | null }
  /** The Notebook's root and other files; null when main could not list them. */
  | { type: 'files'; files: Files | null }
  /** Neuron itself added or deleted Attachments, as main answered it. */
  | { type: 'attached'; changes: FileChanges }
  /** Every bookmarked Note, as the Search index has them. */
  | { type: 'bookmarks'; paths: Iterable<string> }
  /** Neuron itself bookmarked `paths`, or removed their Bookmarks. */
  | { type: 'bookmarked'; paths: readonly string[]; on: boolean }
  /**
   * What one of Neuron's own actions changed in the Notebook, the Archive and the Trash, as main
   * answered it; Bookmarks and other files follow its `moves` (each `from` to its `to`, in order).
   */
  | { type: 'listings'; listings: Listings; moves: readonly { from: string; to: string }[] }
  /** Neuron saved the Note or Drawing at `path`, which changed on disk at `modified`. */
  | { type: 'saved'; path: string; modified: number }
  /** What changed in the Notebook since the listing main last sent, as main sends it after load. */
  | { type: 'changes'; changes: ListingChanges };

const NONE: ReadonlySet<string> = new Set();

/** The listing at launch: the Notebook as last saved, nothing else read yet. */
export function listingOf(tree: Folder | null): Listing {
  const base = {
    tree,
    archive: null,
    trash: null,
    attachments: null,
    files: null,
    bookmarked: NONE,
  };
  return derive(null, base);
}

/** The listing after `action`: the same object when nothing changed, and unchanged parts kept. */
export function reduceListing(listing: Listing, action: ListingAction): Listing {
  switch (action.type) {
    case 'notebook':
      return with_(listing, 'tree', shared(listing.tree, action.tree));
    case 'archive':
    case 'trash':
    case 'attachments':
      return with_(listing, action.type, action.tree && shared(listing[action.type], action.tree));
    case 'files': {
      const was = listing.files;
      const now = action.files;
      const same =
        was === now || (!!was && !!now && was.root === now.root && equal(was.files, now.files));
      return same ? listing : with_(listing, 'files', action.files);
    }
    case 'attached': {
      const files = listing.files && applyFiles(listing.files, action.changes);
      const tree = applyAttachments(listing.attachments, action.changes);
      const attachments = tree && shared(listing.attachments, tree);
      if (files === listing.files && attachments === listing.attachments) return listing;
      return derive(listing, { ...sources(listing), files, attachments });
    }
    case 'bookmarks': {
      const next = new Set(action.paths);
      return sameSet(listing.bookmarked, next) ? listing : with_(listing, 'bookmarked', next);
    }
    case 'bookmarked': {
      const next = new Set(listing.bookmarked);
      for (const path of action.paths)
        if (action.on) next.add(path);
        else next.delete(path);
      return sameSet(listing.bookmarked, next) ? listing : with_(listing, 'bookmarked', next);
    }
    case 'changes':
      return listing.tree
        ? with_(listing, 'tree', shared(listing.tree, applyChanges(listing.tree, action.changes)))
        : listing;
    case 'listings': {
      const { notebook, archive, trash } = action.listings;
      const tree = listing.tree && shared(listing.tree, applyChanges(listing.tree, notebook));
      const moves = action.moves.filter((m) => m.from !== m.to); // a Bookmark written in place moves nothing
      const bookmarked = new Set(
        [...listing.bookmarked].map((p) => moves.reduce((q, m) => movedPath(q, m.from, m.to), p)),
      );
      const next: Sources = {
        ...sources(listing),
        tree,
        archive: special(listing.archive, archive),
        trash: special(listing.trash, trash),
        files: listing.files && moveFiles(listing.files, moves),
        bookmarked: sameSet(listing.bookmarked, bookmarked) ? listing.bookmarked : bookmarked,
      };
      const same = (Object.keys(next) as (keyof Sources)[]).every((k) => next[k] === listing[k]);
      return same ? listing : derive(listing, next);
    }
    case 'saved': {
      const at = listing.tree && itemAt(listing.tree, action.path);
      if (!at || at.kind === 'folder' || at.modified === action.modified) return listing;
      const changes = { removed: [], put: [{ ...at, modified: action.modified }] };
      return with_(listing, 'tree', shared(listing.tree, applyChanges(listing.tree!, changes)));
    }
  }
}

/** A Special folder's listing after `changes`, keeping each part that stayed equal. */
function special(was: Folder | null, changes: Listings['archive']) {
  const next = applySpecial(was, changes);
  return next && shared(was, next);
}

/** When the Note or Drawing at `path` in the Notebook last changed on disk; undefined when it is not listed. */
export function modifiedOf({ tree }: Listing, path: string): number | undefined {
  const at = tree ? itemAt(tree, path) : undefined;
  return at && at.kind !== 'folder' ? at.modified : undefined;
}

/** The window's listing, and how to change it. */
export const useListing = (tree: Folder | null) => useReducer(reduceListing, tree, listingOf);

type Sources = Pick<Listing, 'tree' | 'archive' | 'trash' | 'attachments' | 'files' | 'bookmarked'>;
const sources = ({ tree, archive, trash, attachments, files, bookmarked }: Listing): Sources => ({
  tree,
  archive,
  trash,
  attachments,
  files,
  bookmarked,
});

function with_<K extends keyof Sources>(listing: Listing, key: K, value: Sources[K]): Listing {
  return listing[key] === value ? listing : derive(listing, { ...sources(listing), [key]: value });
}

/**
 * What the listing derives from a Folder's Notes and Drawings at any depth, in Explorer order. It
 * depends on their paths, names and online flags alone, never on when each changed.
 */
type Flat = {
  paths: string[];
  entries: Entry[];
  online: string[];
};
/**
 * Each Folder's flat lists, kept while the Folder object lives: a change keeps every Folder it does
 * not touch (`shared`), so only the Folders on its path are listed again, and a Folder whose
 * Notes and Drawings changed only when they were modified takes its old lists (`shared`), so a
 * save lists nothing again.
 */
const flats = new WeakMap<Folder, Flat>();
function flatOf(folder: Folder): Flat {
  let flat = flats.get(folder);
  if (flat) return flat;
  flat = { paths: [], entries: [], online: [] };
  for (const item of folder.children) {
    if (item.kind === 'folder') {
      const inner = flatOf(item);
      for (const key of ['paths', 'entries', 'online'] as const)
        for (const x of inner[key]) (flat[key] as unknown[]).push(x);
      continue;
    }
    flat.paths.push(item.path);
    flat.entries.push(entryOf(item));
    if (item.online) flat.online.push(item.path);
  }
  flats.set(folder, flat);
  return flat;
}
/** A Note's, Drawing's or Todo's row in the Command palette. */
const entryOf = (item: Leaf): Entry => ({
  title: item.name,
  path: item.path,
  folder: item.path.slice(0, Math.max(0, item.path.lastIndexOf('/'))),
  key: item.name.toLowerCase(),
});

/** The listing over `next`, keeping each of `was`'s derived values that `next` leaves equal. */
function derive(was: Listing | null, next: Sources): Listing {
  const keep = <T>(value: T, old: T | undefined, same: (a: T, b: T) => boolean) =>
    old !== undefined && same(old, value) ? old : value;
  const flat = next.tree ? flatOf(next.tree) : null;
  // The same Notes and Drawings, maybe modified since: the paths, entries and online set stay.
  const treeSame =
    was?.tree === next.tree || (!!flat && !!was?.tree && flat === flats.get(was.tree));
  const paths = treeSame ? was!.paths : keep(flat?.paths ?? [], was?.paths, equal);
  const entries = treeSame
    ? was!.entries
    : keep(flat?.entries ?? [], was?.entries, (a, b) =>
        equal(a, b, (x, y) => x.path === y.path && x.title === y.title),
      );
  const online = treeSame
    ? was!.online
    : keep<ReadonlySet<string>>(new Set(flat?.online), was?.online, sameSet);
  const bookmarks =
    was?.tree === next.tree && was.bookmarked === next.bookmarked
      ? was!.bookmarks
      : keep(next.tree ? bookmarkRows(next.tree, next.bookmarked) : [], was?.bookmarks, (a, b) =>
          equal(a, b, (x, y) => x.item === y.item && x.depth === y.depth),
        );
  const archived =
    was?.archive === next.archive
      ? was.archived
      : keep(next.archive ? flatOf(next.archive).paths : [], was?.archived, equal);
  const old = was?.links;
  const resolverSame =
    old !== undefined &&
    paths === was!.paths &&
    archived === was!.archived &&
    was!.files?.files === next.files?.files;
  const resolver = resolverSame
    ? old.resolver
    : resolverOf(paths, { archived, files: next.files?.files });
  const root = next.files?.root;
  const links = old && old.resolver === resolver && old.root === root ? old : { resolver, root };
  return { ...next, entries, paths, archived, online, bookmarks, links };
}

/**
 * `next`, with every Folder, Note and Drawing equal to `was`'s at the same path given as `was`'s
 * own object: an equal listing comes back as `was` itself, and the Explorer redraws only what moved.
 */
function shared<T extends Item>(was: T | null, next: T): T {
  if (!was || was === next) return next;
  if (was.kind !== next.kind || was.path !== next.path || was.name !== next.name) return next;
  if (next.kind !== 'folder')
    return (was as Item & { kind: 'note' }).modified === next.modified &&
      (was as Item & { kind: 'note' }).online === next.online
      ? was
      : next;
  const before = (was as Folder).children;
  const old = new Map(before.map((c) => [c.path, c]));
  let same = before.length === next.children.length;
  let shape = same; // the same Notes, Drawings and Folders in the same order, maybe modified since
  const children = next.children.map((c, i) => {
    const kept = shared(old.get(c.path) ?? null, c);
    if (kept !== before[i]) {
      same = false;
      if (shape && !sameShape(before[i]!, kept)) shape = false;
    }
    return kept;
  });
  if (same) return was;
  const folder = { ...next, children } as Folder;
  const flat = shape && flats.get(was as Folder);
  if (flat) flats.set(folder, flat);
  return folder as Item as T;
}

/** Whether `b` is `a` modified since, at most: the same path, name, kind and online flag, and for a Folder the same flat lists. */
function sameShape(a: Item, b: Item): boolean {
  if (a.path !== b.path || a.name !== b.name || a.kind !== b.kind) return false;
  if (a.kind === 'folder')
    return flats.get(a) !== undefined && flats.get(a) === flats.get(b as Folder);
  return a.online === (b as Leaf).online;
}

function equal<T>(a: readonly T[], b: readonly T[], same = (x: T, y: T) => x === y) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!same(a[i]!, b[i]!)) return false;
  return true;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/**
 * Whole reads of one listing (the Notebook, the Archive, the Trash, the Attachments or the other files)
 * that changes heard while one is out still apply to, by `apply`: a read walked before a change would put the old listing back.
 * A read overtaken by a later one brings undefined; one that found nothing brings null, the
 * changes applied to it. Changes are applied again harmlessly if the read already saw them.
 */
export function wholeReads<Changes, Whole = Folder>(
  read: () => Promise<Whole | null>,
  apply: (whole: Whole | null, changes: Changes) => Whole | null,
) {
  let latest = 0;
  let out = 0;
  let heard: Changes[] = [];
  return {
    /** Changes the window applied to its listing. */
    heard(changes: Changes) {
      if (out) heard.push(changes);
    },
    async read(): Promise<Whole | null | undefined> {
      const mine = ++latest;
      const from = heard.length;
      out++;
      try {
        const whole = await read();
        if (mine !== latest) return undefined;
        return heard.slice(from).reduce(apply, whole);
      } finally {
        if (--out === 0) heard = [];
      }
    },
  };
}
