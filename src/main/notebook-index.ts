import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { applyChanges, type ListingChanges, type Listings } from '../shared/changes';
import { linkablesIn, movedPath, targetsIn, through } from '../shared/links';
import {
  isDrawing,
  isIn,
  isSearched,
  itemAt,
  kindOf,
  parentOf,
  titleOf,
  leavesIn,
  onlineIn,
  type Folder,
  type Item,
  type Moved,
  type Leaf,
  type SearchResults,
} from '../shared/notebook';
import type { ScheduledTodos } from '../shared/todo';
import { fold } from '../shared/resolver';
import { specialFolders, specialsDiffer, specialsOf, type Specials } from '../shared/settings';
import { linkIndex } from './links';
import { dataless, otherCaseOf, readTree } from './notebook';
import { searchIndex, type KeptCopy } from './search';
import { contentHash, ONLINE_ONLY, watched, type Changes } from './watch';

export type NotebookIndexOptions = {
  /** The Notebook's folder. */
  notebook: string;
  /** The Search index's SQLite file, on this Mac. */
  database: string;
  /** Loads the Notebook's Settings, once: they name the Special folders, which the listing leaves out. `settingsChanged` tells the index of a change. */
  settings: () => Promise<Specials>;
  /** A Note's or Drawing's text, rejecting as `readFile` does. Every file the index reads, it reads here. */
  read?: (path: string) => Promise<string>;
  /** Neuron's own copy of the Todo at `path`, if any, for one that is online-only. */
  kept?: (path: string) => KeptCopy | undefined;
  /** Walks the Folder `path` ('' the Notebook) as `readTree` does, leaving out `hidden` at the root. */
  walk?: (hidden: string[], path?: string) => Promise<Folder>;
  /** When the file at `path` last changed, as `stat` gives it; null when there is none. Never reads it. */
  modifiedOf?: (path: string) => Promise<number | null>;
  /** Which of `paths` are online-only, as `dataless` tells them. Never reads them. */
  online?: (paths: readonly string[]) => Promise<Set<string>>;
  /** Called whenever Search may answer differently. */
  searchChanged?: () => void;
  /** Called each time a reconcile has brought Search in line with the files. */
  indexed?: () => void;
};

/** What an outside change did to the Notebook as Neuron shows it, the Special folders filtered out. */
export type Outside = {
  /** What changed in the listing: all the window is sent of it. */
  listing: ListingChanges;
  /** The whole listing after the changes, when the index holds one; null since Neuron changed what the Notebook holds. */
  tree: Folder | null;
  changed: string[];
  /** Those of `changed` Neuron had before, whose text is different now. */
  updated: string[];
  removed: string[];
  moved: Changes['moved'];
};

/** The Note, Drawing or Todo at `path` as the listing holds it. */
const leafAt = (path: string, modified: number): Leaf => ({
  kind: kindOf(path) ?? 'note',
  name: titleOf(path),
  path,
  modified,
});

/** A walk for a pass: `readAt` the moves, `since` Search's `mark` and `linksAt` the Link index's, all from before it read the Notebook. */
type Pass = {
  tree: Folder;
  archive: Folder | null;
  readAt: number;
  since: number;
  linksAt: number;
};

/** What the Link index takes of `text`, the text at `path`: a Note's Links. Links resolve to a Drawing or a Todo; neither holds any. */
const linkedText = (path: string, text: string) => (kindOf(path) === 'note' ? text : '');

/** How many Notes the index reads at once. */
const READS_AT_ONCE = 200;

/**
 * Everything the main process knows about what one Notebook holds: the listing, the Link index, the
 * Search index (text, Tags, Bookmarks) and the hashes that tell Neuron's own writes from outside
 * changes. IPC handlers and the watcher tell it what happened (the events) and ask it what it knows
 * (the queries); nothing else reaches the indexes inside. See `docs/architecture.md`.
 */
export function notebookIndex({
  notebook,
  database,
  settings,
  read = (path) => readFile(join(notebook, path), 'utf8'),
  kept,
  walk = (hidden, path) => readTree(notebook, hidden, path),
  modifiedOf = (path) =>
    stat(join(notebook, path)).then(
      ({ mtimeMs }) => mtimeMs,
      (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error)),
    ),
  online = (paths) => dataless(notebook, paths),
  searchChanged = () => {},
  indexed = () => {},
}: NotebookIndexOptions) {
  const links = linkIndex();
  /** Saves whose Search write waits until just after main has answered: path to what was written. */
  const unsearched = new Map<string, { modified: number; text: string; trashed: boolean }>();
  const store = searchIndex(database, notebook, read, kept);
  /** Writes the saves still waiting into Search, so nothing that asks Search finds it behind. */
  function searched() {
    if (!unsearched.size) return;
    const saves = [...unsearched];
    unsearched.clear();
    for (const [path, { modified, text, trashed }] of saves)
      try {
        // Trashed Notes are never indexed.
        if (trashed) store.drop(path);
        else store.saved(path, modified, text);
      } catch {} // shortcut: as in reindex, the next reconcile catches what failed
    searchChanged();
  }
  /** The Search index as the Notebook index uses it: every call first takes in the saves still waiting. */
  const search = Object.fromEntries(
    Object.entries(store).map(([name, call]) => [
      name,
      (...args: unknown[]) => {
        searched();
        return (call as (...args: unknown[]) => unknown)(...args);
      },
    ]),
  ) as typeof store;
  /** The hash of each Drawing's contents as Neuron last read, wrote or saw them: what the Search index's hashes are for Notes. */
  const drawings = new Map<string, string>();
  /** The Notes and Drawings known to be online-only: never read, so they have no hash. */
  let onlineOnly = new Set<string>();
  /** The hashes of what Neuron is writing to each path now, so the watcher never takes a save for an outside change. */
  const writes = new Map<string, string[]>();
  /** The Notes and Todos Neuron moved or wrote that the change detector has yet to look at (`ownUnlooked`). */
  const unlooked = new Set<string>();
  /** Neuron moved or wrote the Notes at `paths`: the change detector's next look at each may trust its modified time. */
  const ownLeft = (paths: Iterable<string>) => {
    for (const path of paths) if (isSearched(path) && watched(path)) unlooked.add(path);
  };
  /** The Notebook as last walked; null until walked, or since Neuron changed what it holds. */
  let listing: Folder | null = null;
  /**
   * The changes to the listing made while each walk of the Notebook is out: kept with what it read,
   * they make it the listing, whatever changed meanwhile.
   */
  const journals = new Set<ListingChanges[]>();
  /** Changes Neuron could not follow (`edited`), so a walk from before one is not kept as the listing. */
  let lost = 0;
  let closed = false;
  /** Moves so far, so a reconcile from a tree read before one is dropped. */
  let moves = 0;
  /** The reconcile pass running, and the one waiting for it. */
  let running: Promise<void> | null = null;
  let waiting: Pass | null = null;
  /** Reconciles walking the Notebook now, and what the pass run last was over while any overlap. */
  let walking = 0;
  /** The reconciles not yet done walking, for `settled` to wait on. */
  const reconciling = new Set<Promise<unknown>>();
  let last: string | undefined;
  /** Whether a reconcile has brought the Link index in line since the index opened. */
  let linksIn = false;
  /** Whether a reconcile has brought Search in line since the index opened. */
  let searchIn = false;
  /** Callers of `linked`, let go once no reconcile walks or runs. */
  const awaiting: (() => void)[] = [];
  /** Neuron's own actions begun, those under way, and callers of `actions().done`, let go once none is. */
  let begun = 0;
  let underWay = 0;
  const acted: (() => void)[] = [];
  /** The Special folders, loaded once; loaded again only after a load that failed. */
  let known: Promise<Specials> | null = null;
  /** The Special folders once loaded or told; null before, and while a load runs. */
  let current: Specials | null = null;
  function specialsNow(): Promise<Specials> {
    if (known) return known;
    const loading = settings();
    known = loading;
    loading.then(
      (loaded) => {
        if (known === loading) current = loaded;
      },
      () => {
        if (known === loading) known = null;
      },
    );
    return loading;
  }
  /** Once no reconcile walks or runs, the next one runs whatever it finds. */
  const idle = () => {
    if (walking || running) return;
    last = undefined;
    for (const go of awaiting.splice(0)) go();
  };

  /** Whether `path` is in the Notebook proper: not in a Special folder, so listed, linked and searched as such. */
  const listedIn = (specials: Specials) => (path: string) =>
    !specialFolders(specials).some((folder) => isIn(folder, path));

  /**
   * Brings Search in line with Notes Neuron itself wrote, created or removed, in one write, taking
   * what `texts` holds as written instead of reading it back. Trashed Notes are never indexed.
   */
  async function reindex(paths: readonly string[], texts: ReadonlyMap<string, string> = new Map()) {
    if (!paths.length) return;
    const { trashFolder } = await specialsNow();
    return Promise.resolve()
      .then(() => search.drop(...paths.filter((p) => isIn(trashFolder, p))))
      .then(() => search.apply({ changed: paths.filter((p) => !isIn(trashFolder, p)), texts }))
      .then(searchChanged)
      .catch(() => {}); // shortcut: a Note that failed to reindex is caught by the next reconcile
  }

  /** Walks the Notebook as the Explorer shows it, without the Special folders, and keeps it as the listing unless Neuron changed it meanwhile. */
  async function walkListing() {
    const at = lost;
    const journal: ListingChanges[] = [];
    journals.add(journal);
    try {
      const specials = await specialsNow();
      let tree = await walk(specialFolders(specials));
      // What changed while it walked, each as it is now, so whether the walk read it before or after.
      for (const changes of journal) tree = applyChanges(tree, changes);
      if (!closed && at === lost) {
        listing = tree;
        onlineOnly = new Set(onlineIn(tree));
      }
      return { tree, specials };
    } finally {
      journals.delete(journal);
    }
  }
  /** The listing takes `changes`, and so does each walk out now when it comes back. */
  function follow(changes: ListingChanges) {
    if (listing) listing = applyChanges(listing, changes);
    for (const journal of journals) journal.push(changes);
  }
  /** Neuron changed what the Notebook holds in a way it cannot follow: the listing is walked again when next asked for. */
  function edited() {
    lost++;
    listing = null;
  }

  /**
   * What the Notebook, the Archive and the Trash hold now where Neuron just changed them: each path
   * in `left` is gone unless a Folder is still there (a move's old place), and each in `now` is as
   * it is on disk. Each is looked at once (a Folder walked alone, never the Notebook), a Folder
   * emptied away is removed whole, and the Notebook's part is applied to the listing as well.
   * Folders in `empty` were just made, so they are put as they are, with nothing walked.
   */
  async function listingsAt(
    left: readonly string[],
    now: readonly string[],
    empty: readonly string[] = [],
  ): Promise<Listings> {
    const specials = await specialsNow();
    const { archiveFolder, trashFolder, attachmentFolder } = specials;
    const listings: Listings = {
      notebook: { removed: [], put: [] },
      archive: { folder: archiveFolder, removed: [], put: [] },
      trash: { folder: trashFolder, removed: [], put: [] },
    };
    /** The listing `path` is in and its root; none for the Attachments. */
    const partOf = (path: string) =>
      path === archiveFolder || isIn(archiveFolder, path)
        ? ([listings.archive, archiveFolder] as const)
        : path === trashFolder || isIn(trashFolder, path)
          ? ([listings.trash, trashFolder] as const)
          : path === attachmentFolder || isIn(attachmentFolder, path)
            ? null
            : ([listings.notebook, ''] as const);
    const stats = new Map<string, Promise<number | null | undefined>>();
    /** When `path` last changed, null when it is gone, undefined when it cannot tell; asked once. */
    const modified = (path: string) => {
      let at = stats.get(path);
      if (!at) stats.set(path, (at = modifiedOf(path).catch(() => undefined)));
      return at;
    };
    const done = new Set<string>();
    const gone = async (path: string) => {
      const part = partOf(path);
      if (!part) return;
      const [changes, root] = part;
      let top = path;
      // A Folder the move emptied and took away goes whole, never past the listing's own root.
      while (top !== root && parentOf(top) !== '' && (await modified(parentOf(top))) === null)
        top = parentOf(top);
      if (done.has(top)) return;
      done.add(top);
      changes.removed.push(top);
      if (changes === listings.notebook) onlineOnly.delete(top);
    };
    const there = async (path: string) => {
      const part = partOf(path);
      if (!part || done.has(path)) return;
      done.add(path);
      const [changes] = part;
      const notebook = changes === listings.notebook;
      const when = await modified(path);
      if (when === undefined) return; // cannot tell: it keeps its place
      if (when === null) return gone(path);
      if (kindOf(path)) {
        const online = notebook && onlineOnly.has(path);
        changes.put.push(online ? { ...leafAt(path, when), online } : leafAt(path, when));
        return;
      }
      if (empty.includes(path)) {
        const name = path.slice(path.lastIndexOf('/') + 1);
        changes.put.push({ kind: 'folder', name, path, children: [] });
        return;
      }
      const folder = await walk([], path).catch(() => null);
      if (!folder) return gone(path);
      changes.put.push(notebook ? withOnline(folder, onlineOnly) : folder);
    };
    const folderLeft = async (path: string) => {
      // A case-only rename leaves the same Folder: only a Folder still there under its old name stays.
      const stays = !kindOf(path) && !now.some((p) => p !== path && fold(p) === fold(path));
      return stays && (await modified(path)) !== null ? there(path) : gone(path);
    };
    await Promise.all([...new Set(left)].filter((p) => !now.includes(p)).map(folderLeft));
    await Promise.all([...new Set(now)].map(there));
    follow(listings.notebook);
    return listings;
  }

  /** The Notes and Drawings Neuron has seen anywhere under the Folder `dir`. */
  const under = (dir: string) => [
    ...search.under(dir),
    ...[...drawings.keys(), ...onlineOnly].filter((path) => path.startsWith(`${dir}/`)),
  ];

  /** Marks `text` as being written to `path` by Neuron, from before the write can reach the watcher; the returned function ends it. */
  function writing(path: string, text: string) {
    const hash = contentHash(text);
    writes.set(path, [...(writes.get(path) ?? []), hash]);
    return () => {
      const left = writes.get(path)!.filter((h, i, all) => h !== hash || all.indexOf(hash) !== i);
      if (left.length) writes.set(path, left);
      else writes.delete(path);
    };
  }

  /**
   * Records `text` as what the Note or Drawing at `path` holds since Neuron wrote it at `modified`,
   * from the text alone: Search, Tags, the Bookmark, Links and the hash, with nothing read back.
   * `specials` are the Special folders as they were when the write began.
   */
  async function wrote(path: string, text: string, modified: number, specials: Promise<Specials>) {
    onlineOnly.delete(path); // written, so on disk
    // The listing takes the new modified time, unwalked.
    const listed = await specials.then(listedIn, () => null);
    if (listed?.(path)) follow({ removed: [], put: [leafAt(path, modified)] });
    if (isDrawing(path)) {
      // Drawings stay out of Search, and hold no Links.
      drawings.set(path, contentHash(text));
      return;
    }
    links.saved(path, linkedText(path, text));
    ownLeft([path]);
    let trashed: boolean;
    try {
      trashed = isIn((await specials).trashFolder, path);
    } catch {
      return; // shortcut: as in reindex, the next reconcile catches what failed
    }
    // Search takes the text just after main answers, or sooner when anything asks it.
    unsearched.delete(path); // so the latest save of a Note is written last
    unsearched.set(path, { modified, text, trashed });
    setImmediate(searched);
  }

  /** Records the Drawing at `path` as now holding `text`, or gone when null. */
  function seen(path: string, text: string | null) {
    if (text === null) drawings.delete(path);
    else drawings.set(path, contentHash(text));
  }

  /** What a pass is compared by: two passes over the same files do the same work. */
  const signature = ({ tree, archive }: Pass) =>
    [tree, archive]
      .flatMap((folder) => (folder ? leavesIn(folder) : []))
      .map((item) => `${item.path}\0${item.modified}\0${item.online ? 1 : 0}`)
      .join('\n');

  /** Walks the Notebook and its Archive for a pass, noting the moves so far. */
  async function walkPass(): Promise<Pass & { specials: Specials }> {
    const readAt = moves;
    const since = search.mark();
    const linksAt = links.mark();
    const { tree, specials } = await walkListing();
    const archive = await walkArchive(specials);
    return { tree, archive, readAt, since, linksAt, specials };
  }

  /** Walks the Archive, its online-only Notes marked as the Notebook's are, so Search never reads them; null when there is none. */
  async function walkArchive(specials: Specials): Promise<Folder | null> {
    const archive = await walk([], specials.archiveFolder).catch(() => null);
    if (!archive) return null;
    const paths = leavesIn(archive).map((item) => item.path);
    return withOnline(archive, await online(paths).catch(() => new Set(paths)));
  }

  /**
   * Runs the waiting passes one at a time. One read before a move would undo it: unless another
   * waits, the Notebook is walked again for it. One the same as the pass before it is dropped.
   */
  async function drain() {
    while (waiting) {
      const pass = waiting;
      waiting = null;
      if (closed) continue;
      if (pass.readAt !== moves) {
        if (!waiting) {
          const fresh = await walkPass().catch(() => null);
          waiting ??= fresh; // a reconcile that walked meanwhile is newer still
        }
        continue;
      }
      const same = signature(pass);
      if (same === last) continue;
      last = same;
      const { tree, archive, since, linksAt } = pass;
      // One read per changed Note brings Search and the stored Links in line; the Link index takes them from there.
      await links.build(
        linkablesIn(tree),
        () =>
          search
            // Search keeps the Archive too, shown only on request.
            .sync(
              archive ? { ...tree, children: [...tree.children, archive] } : tree,
              searchChanged,
              since,
            )
            .then(() => {
              if (!searchIn) {
                searchIn = true;
                searchChanged(); // `scheduled` is complete now
              }
              indexed();
              return search.links();
            })
            .catch(() => null), // closed mid-sync: its Notebook was removed or located
        linksAt,
      );
      linksIn = true;
    }
  }

  /** Walks the Notebook for `reconcile`, runs `before` with what it found, then starts a pass over it. */
  async function walkThenPass(
    wanted: () => boolean,
    before?: (tree: Folder) => Promise<unknown>,
  ): Promise<Folder> {
    walking++;
    try {
      const readAt = moves;
      const since = search.mark();
      const linksAt = links.mark();
      const { tree, specials } = await walkListing();
      if (closed || !wanted()) return tree;
      const archive = await walkArchive(specials);
      if (closed || !wanted()) return tree;
      try {
        await before?.(tree);
      } finally {
        // A failed `before` still starts the pass: the indexes do not depend on it.
        if (!closed && wanted()) {
          waiting = { tree, archive, readAt, since, linksAt };
          // Cleared once no pass waits; `finally` runs after the assignment, even when no pass runs.
          running ??= drain().finally(() => {
            running = null;
            idle();
          });
        }
      }
      return tree;
    } finally {
      walking--;
      idle();
    }
  }

  /**
   * Neuron wrote `text` to the new Note, Drawing or Todo at `path`: created, or a Conflicted copy. Answers
   * with what that changed in the listings.
   */
  async function wroteNew(path: string, text: string): Promise<Listings> {
    const done = writing(path, text);
    try {
      onlineOnly.delete(path); // written, so on disk
      const listings = listingsAt([], [path]);
      if (isDrawing(path)) {
        drawings.set(path, contentHash(text));
        links.saved(path, ''); // Links resolve to a Drawing; it holds none
      } else {
        links.saved(path, linkedText(path, text));
        await reindex([path], new Map([[path, text]]));
        ownLeft([path]);
      }
      return await listings;
    } finally {
      done();
    }
  }

  const self = {
    // Events

    /**
     * Walks the Notebook and returns it as the Explorer shows it, then, in the background, brings the
     * Link index and Search in line with it. Overlapping reconciles run one at a time, and one that
     * finds the same files as the one before it does nothing more; one read before a move walks again.
     * `wanted` says, once the walk is done, whether its caller still wants the indexes brought in line.
     * `before`, given the tree while it is still wanted, runs before the pass reads a Note, so work the
     * window waits on (saving the listing) does not queue behind the pass's reads.
     */
    reconcile(
      wanted: () => boolean = () => true,
      before?: (tree: Folder) => Promise<unknown>,
    ): Promise<Folder> {
      const done = walkThenPass(wanted, before);
      reconciling.add(done);
      void done.catch(() => {}).finally(() => reconciling.delete(done));
      return done;
    },

    /**
     * The Notebook's Settings are now `next`. Returns whether that renamed a Special folder: then the
     * listing is walked again when next asked for, a pass walked before now walks again, and the
     * caller reconciles to bring Search and Links in line. Any other Setting changes nothing here.
     */
    /**
     * The Special folders the index lists by: loaded once, then as `settingsChanged` tells. Main
     * takes them from here, never from the file, so an action and the index agree on where the
     * Archive and Trash are while a hand edit has yet to be told.
     */
    specials: (): Promise<Specials> => specialsNow().then(specialsOf),

    settingsChanged(next: Specials): boolean {
      const loading = known && !current;
      const changed = loading || (current !== null && specialsDiffer(current, next));
      current = specialsOf(next);
      known = Promise.resolve(current);
      if (changed) {
        moves++; // a pass walked with the old Special folders is stale
        edited();
      }
      return Boolean(changed);
    },

    /**
     * Saves the Open note or Drawing at `path` as `text`: `write` writes the file and resolves to its
     * modified time, or false when it refused (an outside change since). From before the write until
     * the indexes hold `text`, the change detector knows it as Neuron's own; then Search, Links, Tags,
     * the Bookmark and the hash are brought in line from `text`, with no file read, and the listing
     * takes the new modified time. Resolves to that time, or false when it was not written.
     */
    async save(
      path: string,
      text: string,
      write: () => Promise<number | false>,
    ): Promise<number | false> {
      const done = writing(path, text);
      // The Special folders are loaded while the file is written, not after.
      const specials = specialsNow();
      specials.catch(() => {}); // a refused write never asks
      try {
        const modified = await write();
        if (modified === false) return false;
        await wrote(path, text, modified, specials);
        return modified;
      } finally {
        done();
      }
    },

    /**
     * Neuron writes a new Note or Drawing, or a Conflicted copy, holding `text`: `write` writes it
     * and resolves to the path it chose. The change detector waits from before the write until the
     * indexes hold `text`, so it never reads the file. Answers with the path and what it changed in
     * the listings.
     */
    async created(
      text: string,
      write: () => Promise<string>,
    ): Promise<{ path: string; listings: Listings }> {
      const own = self.ownWrites();
      try {
        const path = await write();
        return { path, listings: await wroteNew(path, text) };
      } finally {
        own.end();
      }
    },

    /** Neuron made the empty Folder at `path`. Answers with what that changed in the listings. */
    madeFolder: (path: string): Promise<Listings> => listingsAt([], [path], [path]),

    /**
     * Neuron changed the Notebook in a way the index could not follow (an action whose `moved`
     * failed): the listing is walked again when next asked for, and a pass walked before now walks
     * again, bringing Search and Links in line.
     */
    lostTrack() {
      moves++;
      edited();
    },

    /**
     * Neuron's own writes in one action, and in its undo, that the index is told of only once done
     * (`moved`): `mark` each before it is written, so the change detector knows it as Neuron's own
     * from then, and `end` the marks once `moved` has taken them in. Marks made after an `end` wait
     * for the next. The action is under way (`actions`) from here to its `end`, and its undo from `again`
     * to the next `end`. `links` is what a move asks of the index, its rewrites marked: while it waits
     * for the Link index, it has changed nothing on disk yet, so it is not under way meanwhile.
     */
    ownWrites() {
      const ends: (() => void)[] = [];
      let on = false;
      /** The action, or its undo, is under way until `stop`. */
      const begin = () => {
        on = true;
        begun++;
        underWay++;
      };
      const stop = () => {
        if (!on) return;
        on = false;
        if (--underWay === 0) for (const done of acted.splice(0)) done();
      };
      begin();
      const mark = (path: string, text: string) => void ends.push(writing(path, text));
      return {
        mark,
        end: () => {
          for (const end of ends.splice(0)) end();
          stop();
        },
        /** Its undo begins: under way until `end` once more. */
        again: () => {
          if (!on) begin();
        },
        links: {
          async linked() {
            const was = on;
            stop();
            try {
              await self.linked();
            } finally {
              if (was) begin();
            }
          },
          resolver: () => links.resolver(),
          changedBy: (move: (path: string) => string) => links.changedBy(move),
          own: mark,
        },
      };
    },

    /**
     * Neuron's own actions (`ownWrites` to its `end`): how many have begun, and a promise that resolves
     * once none is under way. The change detector looks only then, so it never takes a file an action is
     * moving, or one the index has yet to be told of, for an outside change.
     */
    actions: () => ({
      begun,
      done: underWay ? new Promise<void>((resolve) => acted.push(resolve)) : Promise.resolve(),
    }),

    /** Neuron read `text` from the Drawing at `path`, or found it gone (null). */
    seen,

    /**
     * Neuron moved Notes, Drawings and Folders and rewrote Links (rename, move, archive, unarchive,
     * trash, restore, bookmark, and the undo of each), as `moved` says. An item that left the Notebook
     * for a Special folder no longer links or resolves; a Note that came back takes its Links from
     * what Neuron just wrote (`written`), or from what Search kept of it, and is read only when
     * Search has not kept them (changed since, or Links in its Frontmatter), never when online-only:
     * that one stays as Search holds it until its download arrives.
     * Search follows each Note without reading it. However many items, it is one pass over the Links
     * and one Search write. Answers with what it all changed in the listings, from a look at each
     * moved and written path alone.
     */
    async moved(list: readonly Moved[]): Promise<Listings> {
      const real = list.filter((done) => done.from !== done.to);
      if (real.length) moves++; // before any wait, so a reconcile reading now is stale
      const specials = await specialsNow();
      const listed = listedIn(specials);
      const written = new Map(list.flatMap((done) => Object.entries(done.written)));
      const pairs: [string, string][] = [];
      if (real.length && (onlineOnly.size || drawings.size)) {
        // One pass, however many items moved: each path looks up its own Folders, not every move.
        const move = through(real.map((done) => [done.from, done.to] as const));
        onlineOnly = new Set([...onlineOnly].map(move));
        const hashes = [...drawings];
        drawings.clear();
        for (const [path, hash] of hashes) drawings.set(move(path), hash);
      }
      for (const [path, text] of written) if (isDrawing(path)) seen(path, text);
      const gone: string[] = [];
      /** The Notes that came back from a Special folder, each [path before, path now]. */
      const back: [string, string][] = [];
      for (const done of real) {
        if (listed(done.from) && listed(done.to)) pairs.push([done.from, done.to]);
        else if (listed(done.from)) gone.push(done.from);
        else if (listed(done.to)) {
          done.notes.forEach((note, i) =>
            back.push([note, done.after?.[i] ?? movedPath(note, done.from, done.to)]),
          );
          for (const path of done.jsons ?? []) links.saved(path, ''); // Links resolve to a Drawing or a Todo; it holds none
        }
      }
      links.gone(...gone);
      // Each Note that came back takes its Links from what Neuron just wrote, else from what Search
      // kept of it: its text after the Frontmatter, as long as it is unchanged since and no Link sits
      // in the Frontmatter, which Search does not keep. Taken from its path now, as a read would be.
      const texts = new Map(written);
      // An online-only one is never read, which would wait on the cloud (spec section 16): it keeps
      // what Search holds of it, and links nowhere when Search holds nothing.
      const unwritten = back.filter(([, now]) => !written.has(now) && kindOf(now) === 'note');
      const [modifiedNow, cloud] = await Promise.all([
        Promise.all(unwritten.map(([, now]) => modifiedOf(now).catch(() => undefined))),
        unwritten.length ? online(unwritten.map(([, now]) => now)) : new Set<string>(),
      ]);
      const fromSearch = new Map<string, string>();
      const toRead: string[] = [];
      /** Online-only and not in Search: nothing to follow, and never read. */
      const unread = new Set<string>();
      unwritten.forEach(([before, now], i) => {
        const kept = search.stored(before);
        if (cloud.has(now)) {
          onlineOnly.add(now);
          if (!kept) unread.add(now);
        }
        if (
          kept &&
          kept.modified === modifiedNow[i] &&
          targetsIn(kept.body, before).length === kept.links.length
        )
          fromSearch.set(now, kept.body);
        else if (!cloud.has(now)) toRead.push(now);
      });
      const reread: string[] = [];
      for (let i = 0; i < toRead.length; i += READS_AT_ONCE) {
        const some = toRead.slice(i, i + READS_AT_ONCE);
        const got = await Promise.all(some.map((path) => read(path).catch(() => null)));
        some.forEach((path, j) => {
          const text = got[j];
          if (text == null) return;
          texts.set(path, text);
          reread.push(path);
        });
      }
      const looking = listingsAt(
        real.map((done) => done.from),
        [...real.map((done) => done.to), ...written.keys()],
      );
      for (const [, now] of back)
        links.saved(now, linkedText(now, texts.get(now) ?? fromSearch.get(now) ?? '')); // online-only or unreadable: links nowhere
      if (pairs.length) links.moved(pairs);
      const came = new Set(back.map(([, now]) => now));
      for (const [path, text] of written)
        if (listed(path) && !came.has(path)) links.saved(path, linkedText(path, text));

      const { trashFolder } = specials;
      const notes = list
        .flatMap((done) => [
          ...done.notes.map(
            (note, i) => [note, done.after?.[i] ?? movedPath(note, done.from, done.to)] as const,
          ),
          // An archive or trash names its Todos with its Drawings.
          ...(done.jsons ?? []).map((now, i) => [done.jsonsBefore?.[i] ?? now, now] as const),
        ])
        .filter(([from]) => isSearched(from)); // Drawings stay out of Search
      const trashed = (path: string) => isIn(trashFolder, path);
      // Trashed Notes are never indexed, nor an online-only one Search has yet to read.
      const out = ([, to]: readonly [string, string]) => trashed(to) || unread.has(to);
      const dropped = [
        ...notes.filter(out).flat(),
        ...[...written.keys()].filter((path) => trashed(path) && !isDrawing(path)),
      ];
      const moved = notes.filter((pair) => !out(pair));
      const changed = [
        ...[...written.keys()].filter((path) => !trashed(path) && isSearched(path)),
        ...reread,
      ];
      if (dropped.length || moved.length || changed.length)
        await search
          .apply({ dropped, moved, changed, texts })
          .then(searchChanged)
          .catch(() => {}); // shortcut: as in reindex, the next reconcile catches what failed
      ownLeft([...moved.map(([, to]) => to), ...changed]);
      return looking;
    },

    /**
     * The watcher found `changes` made outside Neuron; `texts` holds what it read of each changed
     * Note and Drawing, so none is read twice. Brings Search, the Link index, the hashes and the
     * listing in line with each changed path without walking the Notebook (only a Folder that
     * appeared is walked), and returns what changed in the listing and the Notes and Drawings the
     * Explorer shows. An online-only Note is never read: what Search and the Link index hold of it
     * stands until its download arrives, and only then does it count as `updated`, if its text differs.
     */
    async changedOutside(
      changes: Changes,
      texts: ReadonlyMap<string, string> = new Map(),
    ): Promise<Outside> {
      const specials = await specialsNow();
      const listed = listedIn(specials);
      const special = specialFolders(specials);
      // Notes in the Special folders stay out of Search and the Explorer, as at launch.
      const shown = (path: string) => listed(path) && !special.includes(path);
      const changed = changes.changed.filter(shown);
      const moved = changes.moved.filter(({ to }) => shown(to));
      const removed = [
        ...changes.removed,
        ...changes.moved.filter(({ to }) => !shown(to)).map(({ from }) => from),
      ];
      const cloud = new Set(changes.online);
      /** Moved, and here to read; the rest of `moved` is online-only, and what is known of each follows it. */
      const local = moved.filter(({ to }) => !cloud.has(to));
      const put: Item[] = [];
      const gone: string[] = [];
      const indexed: { path: string; text: string; modified: number }[] = [];
      /** The hash of what Neuron last read of a Note or Drawing, online-only since or not. */
      const hadOf = (path: string) => (isDrawing(path) ? drawings.get(path) : search.hashOf(path));
      const reported = new Set(changed);
      const updated: string[] = [];

      // Folders first: what they hold now comes whole, and the Notes in them below follow.
      for (const path of changes.folders.filter(shown)) {
        const renamed = (await otherCaseOf(notebook, path)) !== null;
        const folder = renamed ? null : await walk([], path).catch(() => null);
        if (folder) put.push(folder);
        else if (renamed || (await modifiedOf(path)) === null) gone.push(path);
      }
      /** Reported gone, yet still on disk: read again, as a change. */
      const there: string[] = [];
      /** No longer linking or resolving: told to the Link index at once, so a batch costs its paths. */
      const unlinked: string[] = [];
      for (const path of [...removed, ...local.map(({ from }) => from)]) {
        if ((await modifiedOf(path)) !== null && (await otherCaseOf(notebook, path)) === null) {
          if (shown(path)) there.push(path);
          continue;
        }
        gone.push(path);
        onlineOnly.delete(path);
        if (isDrawing(path)) seen(path, null);
        else search.drop(path);
        unlinked.push(path);
      }
      links.gone(...unlinked.splice(0));
      const followed = moved
        .filter(({ to }) => cloud.has(to))
        .map(({ from, to }) => [from, to] as const);
      for (const [from, to] of followed) {
        gone.push(from);
        onlineOnly.delete(from);
        const hash = drawings.get(from);
        if (hash !== undefined) drawings.set(to, hash);
        drawings.delete(from);
      }
      links.moved(followed);
      // One Search never read stays out of it: following it would read it.
      const searchable = followed.filter(([from]) => search.hashOf(from) !== undefined);
      if (searchable.length) await search.apply({ moved: searchable }).catch(() => {}); // shortcut: as in reindex, the next reconcile catches what failed
      for (const path of [...changed, ...local.map(({ to }) => to), ...there]) {
        onlineOnly.delete(path); // read: so downloaded, or never online-only
        const modified = await modifiedOf(path);
        const text =
          texts.get(path) ??
          (await read(path).catch((error: NodeJS.ErrnoException) =>
            error.code === 'ENOENT' ? null : undefined,
          ));
        if (modified === null || text === null) {
          // Gone again since the watcher looked.
          gone.push(path);
          unlinked.push(path);
          continue;
        }
        put.push(leafAt(path, modified));
        const had = hadOf(path);
        if (
          reported.has(path) &&
          had !== undefined &&
          text !== undefined &&
          had !== contentHash(text)
        )
          updated.push(path);
        if (isDrawing(path)) seen(path, text ?? null);
        else if (text !== undefined) indexed.push({ path, text, modified });
        else search.drop(path); // listed, but neither searched nor linked from until it reads
        links.saved(path, linkedText(path, text ?? ''));
      }
      links.gone(...unlinked);
      for (const path of changes.online.filter(shown)) {
        const modified = await modifiedOf(path);
        if (modified === null) continue;
        put.push({ ...leafAt(path, modified), online: true });
        onlineOnly.add(path);
      }
      try {
        search.updateWith(indexed);
      } catch {} // shortcut: as in reindex, the next reconcile catches what failed

      const outside: ListingChanges = { removed: gone, put };
      follow(outside);
      searchChanged();
      return { listing: outside, tree: listing, changed, updated, removed, moved };
    },

    /** The Notebook is no longer shown: the Search index closes and nothing more runs. Closing twice does nothing. */
    close() {
      if (closed) return;
      closed = true;
      waiting = null;
      search.close();
      for (const go of awaiting.splice(0)) go();
    },

    // Queries

    /** The Notebook as the Explorer shows it: as last walked, or walked again when Neuron changed it since. */
    async listing(): Promise<Folder> {
      return listing ?? (await walkListing()).tree;
    },

    /** The Notebook as the index holds it now, never walked for this; null when it holds none. */
    held: (): Folder | null => listing,

    /** Resolves once the reconciles started so far, those still walking included, have brought the indexes in line. */
    settled: async () => {
      while (reconciling.size || running) {
        await Promise.allSettled(reconciling);
        if (running) await running;
      }
    },

    /** The best 50 Notes and Todos for `query` from `offset`, in the Notebook or, with `archived`, the Archive. */
    async search(query: string, offset: number, archived: boolean): Promise<SearchResults> {
      const { archiveFolder } = await specialsNow();
      return search.search(query, offset, archiveFolder, archived);
    },

    /** The bookmarked Notes and Todos, by path. */
    bookmarks: () => search.bookmarks(),

    /**
     * The Scheduled tasks of each Todo in the Notebook that has any, by path: what a list of them
     * across Todos reads, with no file read (spec section 27). Todos in the Archive and the Trash
     * are left out. `complete` once every Todo is in: not while the first reconcile is still reading,
     * nor while one is online-only that Neuron has never read.
     */
    async scheduled(): Promise<ScheduledTodos> {
      const specials = await specialsNow();
      const listed = listedIn(specials);
      const unread = (path: string) =>
        kindOf(path) === 'todo' && listed(path) && search.hashOf(path) === undefined;
      return {
        tasks: search.scheduled(specials.archiveFolder),
        complete: searchIn && ![...onlineOnly].some(unread),
      };
    },

    /** The Notebook's Tags, lower-cased, once each. */
    tags: () => search.tags(),

    /**
     * Resolves once the Link index holds every Note's Links: at once after the first reconcile has
     * brought them in, else when the reconcile under way is done, or one started here. A rename or
     * move waits for it, so one straight after launch rewrites every Link. When the one started here
     * fails, it lets go anyway: the move goes ahead with what the index holds.
     */
    async linked(): Promise<void> {
      while (!linksIn && !closed) {
        const done = new Promise<void>((go) => awaiting.push(go));
        const own = !walking && !running;
        if (own) self.reconcile().catch(() => {});
        await done;
        if (own) return;
      }
    },

    /** The Notes whose Links resolve to one of `paths`. */
    linksTo: (paths: readonly string[]) => links.linksTo(paths),

    /** The Notes with a Link that would open a different Note once `move` moves Notes. */
    changedBy: (move: (path: string) => string) => links.changedBy(move),

    /** The Link resolver over every Note and Drawing in the Notebook: the same one until they change. */
    resolver: () => links.resolver(),

    /** The hash of a Note's or Drawing's contents as Neuron last saw them, `ONLINE_ONLY` for one known to be online-only, or undefined for one it has not seen. */
    hashOf: (path: string) =>
      onlineOnly.has(path)
        ? ONLINE_ONLY
        : isDrawing(path)
          ? drawings.get(path)
          : search.hashOf(path),

    /**
     * When the Note at `path` was modified as Neuron last saw its contents (`hashOf`), so a file
     * modified then still holds them; undefined for a Drawing, an online-only Note or one not seen.
     */
    seenModified: (path: string): number | undefined =>
      onlineOnly.has(path) || isDrawing(path) ? undefined : search.modifiedOf(path),

    /**
     * Whether Neuron itself moved or wrote the Note at `path` since the change detector last asked:
     * only then may it take an unchanged modified time (`seenModified`) for the contents Neuron saw,
     * as another program can replace them keeping the time. Asking forgets it.
     */
    ownUnlooked: (path: string): boolean => unlooked.delete(path),

    /**
     * Whether the listing holds a Folder at `path`. Without a listing (before the walk, or since
     * Neuron changed the Notebook), true when Neuron has seen something under it, and undefined
     * when it cannot tell.
     */
    folder: (path: string): boolean | undefined =>
      listing ? itemAt(listing, path)?.kind === 'folder' : under(path).length > 0 || undefined,

    /** Whether the listing holds an item at `path`; false without a listing. */
    listed: (path: string): boolean => !!listing && itemAt(listing, path) !== undefined,

    /** The hashes of what Neuron is writing to the Note or Drawing at `path` now, not yet recorded by `hashOf`. */
    writing: (path: string): readonly string[] => writes.get(path) ?? [],

    /** The Notes and Drawings Neuron has seen anywhere under the Folder `dir`. */
    under,
  };
  return self;
}

export type NotebookIndex = ReturnType<typeof notebookIndex>;

/** `folder` as walked, with each Note and Drawing in `online` marked online-only, as a walk of the Notebook marks it. */
function withOnline(folder: Folder, online: ReadonlySet<string>): Folder {
  if (!online.size) return folder;
  return {
    ...folder,
    children: folder.children.map((item) =>
      item.kind === 'folder'
        ? withOnline(item, online)
        : online.has(item.path)
          ? { ...item, online: true }
          : item,
    ),
  };
}
