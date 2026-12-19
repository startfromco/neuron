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
import { linkablesIn, movedPath } from '../shared/links';
import { applyChanges, type ListingChanges } from '../shared/changes';
import { resolverOf } from '../shared/resolver';
import { onlineIn, type Files, type Folder, type Item } from '../shared/notebook';
import { bookmarkRows, movedTree, type Row } from './explorer';
import type { Links } from './links';
import { entriesOf, type Entry } from './palette';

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
  /** Every bookmarked Note, as the Search index has them. */
  | { type: 'bookmarks'; paths: Iterable<string> }
  /** Neuron itself bookmarked `paths`, or removed their Bookmarks. */
  | { type: 'bookmarked'; paths: readonly string[]; on: boolean }
  /** Neuron renamed or moved each `from` to its `to`, in order, before the next read shows it. */
  | { type: 'moved'; moves: readonly { from: string; to: string }[] }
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
    case 'moved': {
      const { tree } = listing;
      // A Bookmark written in place moves nothing.
      const moves = action.moves.filter((m) => m.from !== m.to);
      if (!tree || !moves.length) return listing;
      const moved = moves.reduce((t, m) => movedTree(t, m.from, m.to), tree);
      const bookmarked = new Set(
        [...listing.bookmarked].map((p) => moves.reduce((q, m) => movedPath(q, m.from, m.to), p)),
      );
      return derive(listing, {
        ...sources(listing),
        tree: shared(tree, moved),
        bookmarked: sameSet(listing.bookmarked, bookmarked) ? listing.bookmarked : bookmarked,
      });
    }
  }
}

/** When the Note or Drawing at `path` in the Notebook last changed on disk; undefined when it is not listed. */
export function modifiedOf({ tree }: Listing, path: string): number | undefined {
  let folder = tree;
  while (folder) {
    const at: Item | undefined = folder.children.find(
      (c) => c.path === path || (c.kind === 'folder' && path.startsWith(`${c.path}/`)),
    );
    if (!at || at.kind !== 'folder') return at?.path === path ? at.modified : undefined;
    folder = at;
  }
  return undefined;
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

/** The listing over `next`, keeping each of `was`'s derived values that `next` leaves equal. */
function derive(was: Listing | null, next: Sources): Listing {
  const keep = <T>(value: T, old: T | undefined, same: (a: T, b: T) => boolean) =>
    old !== undefined && same(old, value) ? old : value;
  const treeSame = was?.tree === next.tree;
  const paths = treeSame
    ? was!.paths
    : keep(next.tree ? linkablesIn(next.tree) : [], was?.paths, equal);
  const entries = treeSame
    ? was!.entries
    : keep(next.tree ? entriesOf(next.tree) : [], was?.entries, (a, b) =>
        equal(a, b, (x, y) => x.path === y.path && x.title === y.title),
      );
  const online = treeSame
    ? was!.online
    : keep<ReadonlySet<string>>(
        new Set(next.tree ? onlineIn(next.tree) : []),
        was?.online,
        sameSet,
      );
  const bookmarks =
    treeSame && was!.bookmarked === next.bookmarked
      ? was!.bookmarks
      : keep(next.tree ? bookmarkRows(next.tree, next.bookmarked) : [], was?.bookmarks, (a, b) =>
          equal(a, b, (x, y) => x.item === y.item && x.depth === y.depth),
        );
  const archived =
    was?.archive === next.archive
      ? was.archived
      : keep(next.archive ? linkablesIn(next.archive) : [], was?.archived, equal);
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
  if (!was) return next;
  if (was.kind !== next.kind || was.path !== next.path || was.name !== next.name) return next;
  if (next.kind !== 'folder')
    return (was as Item & { kind: 'note' }).modified === next.modified &&
      (was as Item & { kind: 'note' }).online === next.online
      ? was
      : next;
  const before = (was as Folder).children;
  const old = new Map(before.map((c) => [c.path, c]));
  let same = before.length === next.children.length;
  const children = next.children.map((c, i) => {
    const kept = shared(old.get(c.path) ?? null, c);
    if (kept !== before[i]) same = false;
    return kept;
  });
  return same ? was : { ...next, children };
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
 * Whole reads of the listing that changes heard while one is out still apply to: a read walked
 * before a change would put the old listing back. A read overtaken by a later one, or that found
 * no Notebook, brings undefined. Changes are applied again harmlessly if the read already saw them.
 */
export function wholeReads(read: () => Promise<Folder | null>) {
  let latest = 0;
  let out = 0;
  let heard: ListingChanges[] = [];
  return {
    /** Changes the window applied to its listing. */
    heard(changes: ListingChanges) {
      if (out) heard.push(changes);
    },
    async read(): Promise<Folder | undefined> {
      const mine = ++latest;
      const from = heard.length;
      out++;
      try {
        const tree = await read();
        if (mine !== latest || !tree) return undefined;
        return heard.slice(from).reduce(applyChanges, tree);
      } finally {
        if (--out === 0) heard = [];
      }
    },
  };
}
