import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { linkablesIn, movedPath } from '../shared/links';
import {
  isDrawing,
  isIn,
  kindOf,
  notesAndDrawingsIn,
  type Folder,
  type Moved,
  type SearchResults,
} from '../shared/notebook';
import { specialsDiffer, type Specials } from '../shared/settings';
import { linkIndex } from './links';
import { readTree } from './notebook';
import { searchIndex } from './search';
import { contentHash, type Changes } from './watch';

export type NotebookIndexOptions = {
  /** The Notebook's folder. */
  notebook: string;
  /** The Search index's SQLite file, on this Mac. */
  database: string;
  /** Loads the Notebook's Settings, once: they name the Special folders, which the listing leaves out. `settingsChanged` tells the index of a change. */
  settings: () => Promise<Specials>;
  /** A Note's or Drawing's text, rejecting as `readFile` does. Every file the index reads, it reads here. */
  read?: (path: string) => Promise<string>;
  /** Walks the Folder `path` ('' the Notebook) as `readTree` does, leaving out `hidden` at the root. */
  walk?: (hidden: string[], path?: string) => Promise<Folder>;
  /** Called whenever Search may answer differently. */
  searchChanged?: () => void;
  /** Called each time a reconcile has brought Search in line with the files. */
  indexed?: () => void;
};

/** What an outside change did to the Notebook as Neuron shows it: the Special folders filtered out, the tree as now read. */
export type Outside = {
  tree: Folder;
  changed: string[];
  removed: string[];
  moved: Changes['moved'];
};

type Pass = { tree: Folder; archive: Folder | null; readAt: number };

/** How many Notes the index reads at once. */
const AT_ONCE = 200;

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
  walk = (hidden, path) => readTree(notebook, hidden, path),
  searchChanged = () => {},
  indexed = () => {},
}: NotebookIndexOptions) {
  const links = linkIndex();
  /** Saves whose Search write waits until just after main has answered: path to what was written. */
  const unsearched = new Map<string, { modified: number; text: string; trashed: boolean }>();
  const store = searchIndex(database, notebook, read);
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
  /** The hashes of what Neuron is writing to each path now, so the watcher never takes a save for an outside change. */
  const writes = new Map<string, string[]>();
  /** The Notebook as last walked; null until walked, or since Neuron changed what it holds. */
  let listing: Folder | null = null;
  /** Neuron's changes so far, so a walk from before one is not kept as the listing. */
  let edits = 0;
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
  /** Callers of `linked`, let go once no reconcile walks or runs. */
  const awaiting: (() => void)[] = [];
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
    ![specials.attachmentFolder, specials.archiveFolder, specials.trashFolder].some((folder) =>
      isIn(folder, path),
    );

  /** Brings Search in line with Notes Neuron itself wrote, created or removed, in one write. Trashed Notes are never indexed. */
  async function reindex(...paths: string[]) {
    if (!paths.length) return;
    const { trashFolder } = await specialsNow();
    return Promise.resolve()
      .then(() => search.drop(...paths.filter((p) => isIn(trashFolder, p))))
      .then(() => search.update(...paths.filter((p) => !isIn(trashFolder, p))))
      .then(searchChanged)
      .catch(() => {}); // shortcut: a Note that failed to reindex is caught by the next reconcile
  }

  /** Walks the Notebook as the Explorer shows it, without the Special folders, and keeps it as the listing unless Neuron changed it meanwhile. */
  async function walkListing() {
    const at = edits;
    const specials = await specialsNow();
    const tree = await walk([
      specials.attachmentFolder,
      specials.archiveFolder,
      specials.trashFolder,
    ]);
    if (!closed && at === edits) listing = tree;
    return { tree, specials };
  }
  /** Neuron changed what the Notebook holds: the listing is walked again when next asked for. */
  function edited() {
    edits++;
    listing = null;
  }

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
   * `specials` are the Note's Settings, or null for a Drawing.
   */
  async function wrote(
    path: string,
    text: string,
    modified: number,
    specials: Promise<Specials> | null,
  ) {
    edited(); // a new modified time
    if (!specials) {
      drawings.set(path, contentHash(text));
      return;
    }
    links.saved(path, text);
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
      .flatMap((folder) => (folder ? notesAndDrawingsIn(folder) : []))
      .map((item) => `${item.path}\0${item.modified}\0${item.online ? 1 : 0}`)
      .join('\n');

  /** Walks the Notebook and its Archive for a pass, noting the moves so far. */
  async function walkPass(): Promise<Pass & { specials: Specials }> {
    const readAt = moves;
    const { tree, specials } = await walkListing();
    const archive = await walk([], specials.archiveFolder).catch(() => null);
    return { tree, archive, readAt, specials };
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
      const { tree, archive } = pass;
      // One read per changed Note brings Search and the stored Links in line; the Link index takes them from there.
      await links.build(
        linkablesIn(tree),
        () =>
          search
            // Search keeps the Archive too, shown only on request.
            .sync(
              archive ? { ...tree, children: [...tree.children, archive] } : tree,
              searchChanged,
            )
            .then(() => {
              indexed();
              return search.links();
            })
            .catch(() => null), // closed mid-sync: its Notebook was removed or located
      );
      linksIn = true;
    }
  }

  /** Walks the Notebook for `reconcile`, then starts a pass over what it found. */
  async function walkThenPass(wanted: () => boolean): Promise<Folder> {
    walking++;
    try {
      const readAt = moves;
      const { tree, specials } = await walkListing();
      if (closed || !wanted()) return tree;
      const archive = await walk([], specials.archiveFolder).catch(() => null);
      waiting = { tree, archive, readAt };
      // Cleared once no pass waits; `finally` runs after the assignment, even when no pass runs.
      running ??= drain().finally(() => {
        running = null;
        idle();
      });
      return tree;
    } finally {
      walking--;
      idle();
    }
  }

  const self = {
    // Events

    /**
     * Walks the Notebook and returns it as the Explorer shows it, then, in the background, brings the
     * Link index and Search in line with it. Overlapping reconciles run one at a time, and one that
     * finds the same files as the one before it does nothing more; one read before a move walks again.
     * `wanted` says, once the walk is done, whether its caller still wants the indexes brought in line.
     */
    reconcile(wanted: () => boolean = () => true): Promise<Folder> {
      const done = walkThenPass(wanted);
      reconciling.add(done);
      void done.catch(() => {}).finally(() => reconciling.delete(done));
      return done;
    },

    /**
     * The Notebook's Settings are now `next`. Returns whether that renamed a Special folder: then the
     * listing is walked again when next asked for, a pass walked before now walks again, and the
     * caller reconciles to bring Search and Links in line. Any other Setting changes nothing here.
     */
    settingsChanged(next: Specials): boolean {
      const loading = known && !current;
      const changed = loading || (current !== null && specialsDiffer(current, next));
      const { attachmentFolder, archiveFolder, trashFolder } = next;
      current = { attachmentFolder, archiveFolder, trashFolder };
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
     * the Bookmark and the hash are brought in line from `text`, with no file read. Resolves to whether
     * it was written.
     */
    async save(path: string, text: string, write: () => Promise<number | false>): Promise<boolean> {
      const done = writing(path, text);
      // A Note's Settings are loaded while the file is written, not after; Drawings stay out of Search.
      const specials = isDrawing(path) ? null : specialsNow();
      specials?.catch(() => {}); // a refused write never asks
      try {
        const modified = await write();
        if (modified === false) return false;
        await wrote(path, text, modified, specials);
        return true;
      } finally {
        done();
      }
    },

    /** Neuron wrote `text` to the new Note or Drawing at `path`: created, or a Conflicted copy. */
    async saved(path: string, text: string): Promise<void> {
      const done = writing(path, text);
      try {
        edited(); // a new file
        if (isDrawing(path)) {
          drawings.set(path, contentHash(text));
          return;
        }
        links.saved(path, text);
        await reindex(path);
      } finally {
        done();
      }
    },

    /** Neuron read `text` from the Drawing at `path`, or found it gone (null). */
    seen,

    /**
     * Neuron moved Notes, Drawings and Folders and rewrote Links (rename, move, archive, unarchive,
     * trash, restore, bookmark, and the undo of each), as `moved` says. An item that left the Notebook
     * for a Special folder no longer links or resolves; one that came back is read again, unless
     * Neuron just wrote it (`written`); Search follows each Note without reading it. However many
     * items, it is one pass over the Links and one Search write.
     */
    async moved(list: readonly Moved[]) {
      const real = list.filter((done) => done.from !== done.to);
      if (real.length) moves++; // before any wait, so a reconcile reading now is stale
      if (list.length) edited();
      const specials = await specialsNow();
      const listed = listedIn(specials);
      const written = new Map(list.flatMap((done) => Object.entries(done.written)));
      const pairs: [string, string][] = [];
      const gone: string[] = [];
      const back: string[] = [];
      for (const done of real) {
        if (listed(done.from) && listed(done.to)) pairs.push([done.from, done.to]);
        else if (listed(done.from)) gone.push(done.from);
        else if (listed(done.to)) {
          back.push(...(done.after ?? done.notes));
          for (const path of done.drawings ?? []) links.saved(path, ''); // Links resolve to a Drawing; it holds none
        }
      }
      links.gone(...gone);
      // The Notes that came back, read at once unless Neuron just wrote them.
      const unread = back.filter((path) => !written.has(path));
      const texts = new Map(written);
      for (let i = 0; i < unread.length; i += AT_ONCE) {
        const some = unread.slice(i, i + AT_ONCE);
        const got = await Promise.all(some.map((path) => read(path).catch(() => '')));
        some.forEach((path, j) => texts.set(path, got[j]!));
      }
      for (const path of back) links.saved(path, texts.get(path)!);
      if (pairs.length) links.moved(pairs);
      const came = new Set(back);
      for (const [path, text] of written)
        if (listed(path) && !came.has(path)) links.saved(path, text);

      const { trashFolder } = specials;
      const notes = list
        .flatMap((done) =>
          done.notes.map(
            (note, i) => [note, done.after?.[i] ?? movedPath(note, done.from, done.to)] as const,
          ),
        )
        .filter(([from]) => kindOf(from) === 'note'); // Drawings stay out of Search
      const trashed = (path: string) => isIn(trashFolder, path);
      // Trashed Notes are never indexed.
      const dropped = [
        ...notes.flatMap(([from, to]) => (trashed(to) ? [from, to] : [])),
        ...[...written.keys()].filter(trashed),
      ];
      const moved = notes.filter(([, to]) => !trashed(to));
      const changed = [...written.keys()].filter(
        (path) => !trashed(path) && kindOf(path) === 'note',
      );
      if (!dropped.length && !moved.length && !changed.length) return;
      await search
        .apply({ dropped, moved, changed, texts })
        .then(searchChanged)
        .catch(() => {}); // shortcut: as in reindex, the next reconcile catches what failed
    },

    /**
     * The watcher found `changes` made outside Neuron. Walks the Notebook, brings Search, the Link
     * index and the hashes in line with each changed path, and returns the changes to the Notes and
     * Drawings the Explorer shows. Online-only Notes are taken out of Search and link tracking, unread.
     */
    async changedOutside(changes: Changes): Promise<Outside> {
      const { tree } = await walkListing();
      // Notes in the Special folders stay out of Search and the Explorer, as at launch.
      const shown = new Set(linkablesIn(tree));
      const changed = changes.changed.filter((path) => shown.has(path));
      const moved = changes.moved.filter(({ to }) => shown.has(to));
      const removed = [
        ...changes.removed,
        ...changes.moved.filter(({ to }) => !shown.has(to)).map(({ from }) => from),
      ];
      for (const path of [...changed, ...removed, ...moved.flatMap((m) => [m.from, m.to])]) {
        // Gone only when there is no file: one that cannot be read now keeps its place, unlinked.
        const text = await read(path).catch((error: NodeJS.ErrnoException) =>
          error.code === 'ENOENT' ? null : '',
        );
        if (isDrawing(path)) seen(path, text);
        else await search.update(path).catch(() => {});
        // A Note or Drawing gone from disk no longer links or resolves.
        if (text === null) links.gone(path);
        else links.saved(path, isDrawing(path) ? '' : text);
      }
      for (const path of changes.online) {
        search.drop(path);
        links.saved(path, '');
      }
      searchChanged();
      return { tree, changed, removed, moved };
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

    /** Resolves once the reconciles started so far, those still walking included, have brought the indexes in line. */
    settled: async () => {
      while (reconciling.size || running) {
        await Promise.allSettled(reconciling);
        if (running) await running;
      }
    },

    /** The best 50 Notes for `query` from `offset`, in the Notebook or, with `archived`, the Archive. */
    async search(query: string, offset: number, archived: boolean): Promise<SearchResults> {
      const { archiveFolder } = await specialsNow();
      return search.search(query, offset, archiveFolder, archived);
    },

    /** The bookmarked Notes, by path. */
    bookmarks: () => search.bookmarks(),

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

    /** The hash of a Note's or Drawing's contents as Neuron last saw them, or undefined for one it has not seen. */
    hashOf: (path: string) => (isDrawing(path) ? drawings.get(path) : search.hashOf(path)),

    /** The hashes of what Neuron is writing to the Note or Drawing at `path` now, not yet recorded by `hashOf`. */
    writing: (path: string): readonly string[] => writes.get(path) ?? [],

    /** The Notes and Drawings Neuron has seen anywhere under the Folder `dir`. */
    under: (dir: string) => [
      ...search.under(dir),
      ...[...drawings.keys()].filter((path) => path.startsWith(`${dir}/`)),
    ],
  };
  return self;
}

export type NotebookIndex = ReturnType<typeof notebookIndex>;
