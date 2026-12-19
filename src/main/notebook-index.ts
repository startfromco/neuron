import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { applyChanges, type ListingChanges } from '../shared/changes';
import { linkablesIn, movedPath } from '../shared/links';
import {
  isDrawing,
  isIn,
  kindOf,
  titleOf,
  notesAndDrawingsIn,
  onlineIn,
  type Folder,
  type Drawing,
  type Item,
  type Moved,
  type Note,
  type SearchResults,
} from '../shared/notebook';
import type { Settings } from '../shared/settings';
import { linkIndex } from './links';
import { readTree } from './notebook';
import { searchIndex } from './search';
import { contentHash, ONLINE_ONLY, type Changes } from './watch';

/** The Special folders, as a Notebook's Settings name them. */
type Specials = Pick<Settings, 'attachmentFolder' | 'archiveFolder' | 'trashFolder'>;

export type NotebookIndexOptions = {
  /** The Notebook's folder. */
  notebook: string;
  /** The Search index's SQLite file, on this Mac. */
  database: string;
  /** The Notebook's Settings: they name the Special folders, which the listing leaves out. */
  settings: () => Promise<Specials>;
  /** A Note's or Drawing's text, rejecting as `readFile` does. Every file the index reads, it reads here. */
  read?: (path: string) => Promise<string>;
  /** Walks the Folder `path` ('' the Notebook) as `readTree` does, leaving out `hidden` at the root. */
  walk?: (hidden: string[], path?: string) => Promise<Folder>;
  /** When the file at `path` last changed, as `stat` gives it; null when there is none. Never reads it. */
  modifiedOf?: (path: string) => Promise<number | null>;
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
  removed: string[];
  moved: Changes['moved'];
};

/** The Note or Drawing at `path` as the listing holds it. */
const itemAt = (path: string, modified: number): Note | Drawing => ({
  kind: isDrawing(path) ? 'drawing' : 'note',
  name: titleOf(path),
  path,
  modified,
});

type Pass = { tree: Folder; archive: Folder | null; readAt: number };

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
  modifiedOf = (path) =>
    stat(join(notebook, path)).then(
      ({ mtimeMs }) => mtimeMs,
      (error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error)),
    ),
  searchChanged = () => {},
  indexed = () => {},
}: NotebookIndexOptions) {
  const links = linkIndex(read);
  const search = searchIndex(database, notebook, read);
  /** The hash of each Drawing's contents as Neuron last read, wrote or saw them: what the Search index's hashes are for Notes. */
  const drawings = new Map<string, string>();
  /** The Notes and Drawings known to be online-only: never read, so they have no hash. */
  let onlineOnly = new Set<string>();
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
  let last: string | undefined;
  /** Once no reconcile walks or runs, the next one runs whatever it finds. */
  const idle = () => {
    if (!walking && !running) last = undefined;
  };

  /** Whether `path` is in the Notebook proper: not in a Special folder, so listed, linked and searched as such. */
  const listedIn = (specials: Specials) => (path: string) =>
    ![specials.attachmentFolder, specials.archiveFolder, specials.trashFolder].some((folder) =>
      isIn(folder, path),
    );

  /** Brings Search in line with Notes Neuron itself wrote, created or removed, in one write. Trashed Notes are never indexed. */
  async function reindex(...paths: string[]) {
    if (!paths.length) return;
    const { trashFolder } = await settings();
    return Promise.resolve()
      .then(() => search.drop(...paths.filter((p) => isIn(trashFolder, p))))
      .then(() => search.update(...paths.filter((p) => !isIn(trashFolder, p))))
      .then(searchChanged)
      .catch(() => {}); // shortcut: a Note that failed to reindex is caught by the next reconcile
  }

  /** Walks the Notebook as the Explorer shows it, without the Special folders, and keeps it as the listing unless Neuron changed it meanwhile. */
  async function walkListing() {
    const at = edits;
    const specials = await settings();
    const tree = await walk([
      specials.attachmentFolder,
      specials.archiveFolder,
      specials.trashFolder,
    ]);
    if (!closed && at === edits) {
      listing = tree;
      onlineOnly = new Set(onlineIn(tree));
    }
    return { tree, specials };
  }
  /** Neuron changed what the Notebook holds: the listing is walked again when next asked for. */
  function edited() {
    edits++;
    listing = null;
  }

  /** The Notes and Drawings Neuron has seen anywhere under the Folder `dir`. */
  const under = (dir: string) => [
    ...search.under(dir),
    ...[...drawings.keys(), ...onlineOnly].filter((path) => path.startsWith(`${dir}/`)),
  ];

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
      await Promise.all([
        links.build(linkablesIn(tree), new Set(onlineIn(tree))),
        // Search keeps the Archive too, shown only on request.
        search
          .sync(archive ? { ...tree, children: [...tree.children, archive] } : tree, searchChanged)
          .then(indexed)
          .catch(() => {}), // closed mid-sync: its Notebook was removed or located
      ]);
    }
  }

  return {
    // Events

    /**
     * Walks the Notebook and returns it as the Explorer shows it, then, in the background, brings the
     * Link index and Search in line with it. Overlapping reconciles run one at a time, and one that
     * finds the same files as the one before it does nothing more; one read before a move walks again.
     * `wanted` says, once the walk is done, whether its caller still wants the indexes brought in line.
     */
    async reconcile(wanted: () => boolean = () => true): Promise<Folder> {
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
    },

    /** Neuron wrote `text` to the Note or Drawing at `path`: saved, created, or a Conflicted copy. */
    saved(path: string, text: string): Promise<void> {
      edited(); // a new file, or a new modified time
      onlineOnly.delete(path); // written, so on disk
      if (isDrawing(path)) {
        drawings.set(path, contentHash(text));
        return Promise.resolve();
      }
      links.saved(path, text);
      return reindex(path);
    },

    /** Neuron read `text` from the Drawing at `path`, or found it gone (null). */
    seen,

    /**
     * Neuron moved Notes, Drawings and Folders and rewrote Links (rename, move, archive, unarchive,
     * trash, restore, bookmark, and the undo of each), as `moved` says. An item that left the Notebook
     * for a Special folder no longer links or resolves; one that came back is read again; Search
     * follows each Note without reading it.
     */
    async moved(list: readonly Moved[]) {
      const real = list.filter((done) => done.from !== done.to);
      if (real.length) moves++; // before any wait, so a reconcile reading now is stale
      if (list.length) edited();
      const specials = await settings();
      const listed = listedIn(specials);
      const pairs: [string, string][] = [];
      for (const done of real)
        for (const path of [...onlineOnly])
          if (path === done.from || isIn(done.from, path)) {
            onlineOnly.delete(path);
            onlineOnly.add(movedPath(path, done.from, done.to));
          }
      for (const done of real) {
        if (listed(done.from) && listed(done.to)) pairs.push([done.from, done.to]);
        else if (listed(done.from)) links.gone(done.from);
        else if (listed(done.to)) {
          for (const path of done.after ?? done.notes)
            links.saved(path, await read(path).catch(() => ''));
          for (const path of done.drawings ?? []) links.saved(path, ''); // Links resolve to a Drawing; it holds none
        }
      }
      if (pairs.length) links.moved(pairs);
      const written = list.flatMap((done) => Object.entries(done.written));
      for (const [path, text] of written) if (listed(path)) links.saved(path, text);

      const { trashFolder } = specials;
      const notes = list
        .flatMap((done) =>
          done.notes.map(
            (note, i) => [note, done.after?.[i] ?? movedPath(note, done.from, done.to)] as const,
          ),
        )
        .filter(([from]) => kindOf(from) === 'note'); // Drawings stay out of Search
      try {
        // Trashed Notes are never indexed.
        search.drop(...notes.flatMap(([from, to]) => (isIn(trashFolder, to) ? [from, to] : [])));
        await search.moved(notes.filter(([, to]) => !isIn(trashFolder, to)));
      } catch {} // shortcut: as in reindex, the next reconcile catches what failed
      await reindex(...written.map(([path]) => path));
    },

    /**
     * The watcher found `changes` made outside Neuron; `texts` holds what it read of each changed
     * Note and Drawing, so none is read twice. Brings Search, the Link index, the hashes and the
     * listing in line with each changed path without walking the Notebook (only a Folder that
     * appeared is walked), and returns what changed in the listing and the Notes and Drawings the
     * Explorer shows. Online-only Notes are taken out of Search and link tracking, unread.
     */
    async changedOutside(
      changes: Changes,
      texts: ReadonlyMap<string, string> = new Map(),
    ): Promise<Outside> {
      edits++; // a walk running now may have read the Notebook before these changes
      const specials = await settings();
      const listed = listedIn(specials);
      const special = [specials.attachmentFolder, specials.archiveFolder, specials.trashFolder];
      // Notes in the Special folders stay out of Search and the Explorer, as at launch.
      const shown = (path: string) => listed(path) && !special.includes(path);
      const changed = changes.changed.filter(shown);
      const moved = changes.moved.filter(({ to }) => shown(to));
      const removed = [
        ...changes.removed,
        ...changes.moved.filter(({ to }) => !shown(to)).map(({ from }) => from),
      ];
      const put: Item[] = [];
      const gone: string[] = [];
      const indexed: { path: string; text: string; modified: number }[] = [];

      // Folders first: what they hold now comes whole, and the Notes in them below follow.
      for (const path of changes.folders.filter(shown)) {
        const folder = await walk([], path).catch(() => null);
        if (folder) put.push(folder);
        else if ((await modifiedOf(path)) === null) gone.push(path);
      }
      for (const path of [...removed, ...moved.map(({ from }) => from)]) {
        const modified = await modifiedOf(path);
        // Gone only when there is no file: one that cannot be read now keeps its place, unlinked.
        if (modified === null) {
          gone.push(path);
          onlineOnly.delete(path);
          if (isDrawing(path)) seen(path, null);
          else search.drop(path);
          links.gone(path);
        } else {
          put.push(itemAt(path, modified));
          links.saved(path, '');
        }
      }
      for (const path of [...changed, ...moved.map(({ to }) => to)]) {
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
          links.gone(path);
          continue;
        }
        put.push(itemAt(path, modified));
        if (isDrawing(path)) seen(path, text ?? null);
        else if (text !== undefined) indexed.push({ path, text, modified });
        links.saved(path, isDrawing(path) ? '' : (text ?? ''));
      }
      for (const path of changes.online.filter(shown)) {
        const modified = await modifiedOf(path);
        if (modified === null) continue;
        put.push({ ...itemAt(path, modified), online: true });
        onlineOnly.add(path);
        if (isDrawing(path)) seen(path, null);
        else search.drop(path);
        links.saved(path, '');
      }
      try {
        search.updateWith(indexed);
      } catch {} // shortcut: as in reindex, the next reconcile catches what failed

      const outside: ListingChanges = { removed: gone, put };
      if (listing) listing = applyChanges(listing, outside);
      searchChanged();
      return { listing: outside, tree: listing, changed, removed, moved };
    },

    /** The Notebook is no longer shown: the Search index closes and nothing more runs. Closing twice does nothing. */
    close() {
      if (closed) return;
      closed = true;
      waiting = null;
      search.close();
    },

    // Queries

    /** The Notebook as the Explorer shows it: as last walked, or walked again when Neuron changed it since. */
    async listing(): Promise<Folder> {
      return listing ?? (await walkListing()).tree;
    },

    /** Resolves once the reconciles started so far have brought the indexes in line. */
    settled: async () => {
      while (running) await running;
    },

    /** The best 50 Notes for `query` from `offset`, in the Notebook or, with `archived`, the Archive. */
    async search(query: string, offset: number, archived: boolean): Promise<SearchResults> {
      const { archiveFolder } = await settings();
      return search.search(query, offset, archiveFolder, archived);
    },

    /** The bookmarked Notes, by path. */
    bookmarks: () => search.bookmarks(),

    /** The Notebook's Tags, lower-cased, once each. */
    tags: () => search.tags(),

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
     * Whether the listing holds a Folder at `path`. Without a listing (before the walk, or since
     * Neuron changed the Notebook), true when Neuron has seen something under it, and undefined
     * when it cannot tell.
     */
    folder: (path: string): boolean | undefined =>
      listing ? folderIn(listing, path) : under(path).length > 0 || undefined,

    /** The Notes and Drawings Neuron has seen anywhere under the Folder `dir`. */
    under,
  };
}

export type NotebookIndex = ReturnType<typeof notebookIndex>;

/** Whether `tree` lists a Folder at `path`. */
function folderIn(tree: Folder, path: string): boolean {
  const child = tree.children.find(
    (item) => item.kind === 'folder' && (item.path === path || path.startsWith(`${item.path}/`)),
  ) as Folder | undefined;
  return !!child && (child.path === path || folderIn(child, path));
}
