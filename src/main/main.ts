import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
} from 'electron';
import { execFile } from 'node:child_process';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { linkablesIn, movedPath, webAddress } from '../shared/links';
import {
  isDrawing,
  isIn,
  onlineIn,
  type Choice,
  type Folder,
  type Moved,
  type OutsideChanges,
  type Survey,
} from '../shared/notebook';
import { explorerState, stateDir } from './explorer-state';
import { linkIndex } from './links';
import {
  createDrawing,
  createFolder,
  createNote,
  dataless,
  drawingProblem,
  freeDrawing,
  inNotebook,
  itemFile,
  readAttachments,
  readFiles,
  readNote,
  readDrawing,
  writeDrawing,
  readTree,
  saveAttachment,
  writeConflictedCopy,
  writeNote,
} from './notebook';
import { labels, registry } from './registry';
import {
  batch,
  bookmarkAll,
  mirror,
  moveAll,
  rename,
  why,
  type MovedAll,
  type Renamed,
} from './rename';
import { notebookSettings } from './settings';
import {
  accepts,
  DEFAULTS,
  isAppearance,
  specialProblems,
  type Settings,
} from '../shared/settings';
import { confirm, survey } from './onboarding';
import { searchIndex } from './search';
import { notebookThemes } from './themes';
import { restore, review, trash } from './trash';
import { latestRelease } from './update';
import { repository } from '../../package.json';
import { changeDetector, contentHash } from './watch';

// `~/Library/Application Support/Neuron`; `--user-data-dir` moves it, as the bench does.
const support = app.getPath('userData');
const notebooks = registry(support);

// A Notebook given as the first app argument opens alone: `Neuron.app/Contents/MacOS/Neuron ~/Notes`, or `pnpm dev ~/Notes`.
const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'));

/** The Notebook each window shows; null while it shows the add-a-Notebook step. */
const shown = new Map<BrowserWindow, string | null>();
let quitting = false;
/** Stops each window's watch on its Notebook's settings and Theme files. */
const unwatch = new Map<BrowserWindow, () => void>();
/** Each open Notebook's link index: saves keep it current, and rename, move, archive, trash and restore rewrite Links from it. */
const links = new Map<string, ReturnType<typeof linkIndex>>();
const linksOf = (notebook: string) => {
  if (!links.has(notebook))
    links.set(
      notebook,
      linkIndex((path) => readNote(notebook, path)),
    );
  return links.get(notebook)!;
};

const notebookOf = (event: IpcMainInvokeEvent) =>
  shown.get(BrowserWindow.fromWebContents(event.sender)!) ?? null;
/** The window's Notebook, for a handler that cannot work without one. */
const openNotebook = (event: IpcMainInvokeEvent) => {
  const notebook = notebookOf(event);
  if (!notebook) throw new Error('No Notebook open');
  return notebook;
};
/** For a renderer call whose arguments are not what the handler takes. */
const badArguments = () => new Error('Bad arguments');
const stateOf = (event: IpcMainInvokeEvent) => {
  const notebook = notebookOf(event);
  return notebook ? explorerState(support, notebook) : undefined;
};

/** Each Notebook's Search index, opened the first time it is needed. */
const indexes = new Map<string, ReturnType<typeof searchIndex>>();
const indexOf = (notebook: string) => {
  let index = indexes.get(notebook);
  if (!index) {
    index = searchIndex(join(stateDir(support, notebook), 'search.db'), notebook);
    indexes.set(notebook, index);
  }
  return index;
};
/** Closes a Notebook's index before its state folder is removed or moved. */
const closeIndex = (notebook: string) => {
  indexes.get(notebook)?.close();
  indexes.delete(notebook);
};
const searchChanged = (notebook: string) => {
  for (const [window, n] of shown) if (n === notebook) window.webContents.send('search:changed');
};
const syncing = new Set<string>();
function indexInBackground(notebook: string, tree: Folder) {
  if (syncing.has(notebook)) return;
  syncing.add(notebook);
  indexOf(notebook)
    .sync(tree, () => searchChanged(notebook))
    .then(() => {
      if (process.env.NEURON_BENCH)
        console.log(`neuron:indexed ${Date.now() - process.getCreationTime()!}`);
    })
    .catch(() => {}) // the index was closed mid-sync: its Notebook was removed or located
    .finally(() => syncing.delete(notebook));
}
/** Keeps the index current after Neuron itself wrote, created or removed the Notes at `paths`, in one write; the change detector then knows them as Neuron's own. */
const reindex = async (notebook: string, ...paths: string[]) => {
  const { trashFolder } = (await notebookSettings(notebook).load()).settings;
  const index = indexOf(notebook);
  // Trashed Notes are never indexed.
  return Promise.resolve()
    .then(() => index.drop(...paths.filter((p) => isIn(trashFolder, p))))
    .then(() => index.update(...paths.filter((p) => !isIn(trashFolder, p))))
    .then(() => searchChanged(notebook))
    .catch(() => {}); // shortcut: a Note that failed to reindex is caught by the next launch's sync
};

/**
 * The hash of each Drawing's contents as Neuron last read, wrote or saw them, by Notebook: what the
 * change detector compares a Drawing with, as the Search index's hashes are for Notes.
 */
const drawingHashes = new Map<string, Map<string, string>>();
const drawingsSeen = (notebook: string) =>
  drawingHashes.get(notebook) ?? drawingHashes.set(notebook, new Map()).get(notebook)!;
/** Records the Drawing at `path` as now holding `text`, or gone when null. */
function sawDrawing(notebook: string, path: string, text: string | null) {
  if (text === null) drawingsSeen(notebook).delete(path);
  else drawingsSeen(notebook).set(path, contentHash(text));
}

/** The Notebook as the Explorer shows it, without the special folders Settings names. */
async function explorerTree(notebook: string) {
  const { settings } = await notebookSettings(notebook).load();
  return readTree(notebook, [
    settings.attachmentFolder,
    settings.archiveFolder,
    settings.trashFolder,
  ]);
}
/** The Archive folder as read now, or null when it does not exist. */
async function archiveTree(notebook: string) {
  const { settings } = await notebookSettings(notebook).load();
  return readTree(notebook, [], settings.archiveFolder).catch(() => null);
}

/** Each Notebook's retention review, run once per launch when it first shows (spec section 14). */
const reviews = new Map<string, Promise<void>>();
const reviewTrash = (notebook: string) => {
  if (!reviews.has(notebook))
    reviews.set(
      notebook,
      notebookSettings(notebook)
        .load()
        .then(({ settings }) =>
          review(notebook, settings.trashFolder, settings.trashRetentionDays, new Date(), (path) =>
            shell.trashItem(path),
          ),
        )
        .catch(() => {}),
    );
  return reviews.get(notebook)!;
};
/** The trash folder as read after the review, or null when it does not exist. */
async function trashTree(notebook: string) {
  await reviewTrash(notebook);
  const { settings } = await notebookSettings(notebook).load();
  return readTree(notebook, [], settings.trashFolder).catch(() => null);
}

/** Watches each shown Notebook for changes made outside Neuron (spec section 16). */
const watchers = new Map<string, FSWatcher>();
function watchShown() {
  const showing = new Set(shown.values());
  for (const [notebook, watcher] of watchers)
    if (!showing.has(notebook)) {
      watcher.close();
      watchers.delete(notebook);
    }
  for (const notebook of showing)
    if (notebook && !watchers.has(notebook))
      try {
        watchers.set(notebook, watchNotebook(notebook));
      } catch {
        // Neuron may not read the folder (macOS privacy, or its permissions): the window must still load; the next call tries again.
      }
}
function watchNotebook(notebook: string) {
  const detector = changeDetector(
    {
      read: (path) => readFile(join(notebook, path), 'utf8').catch(() => null),
      linkablesUnder: (dir) =>
        readTree(notebook, [], dir).then(
          linkablesIn,
          () => [], // not a Folder, or gone
        ),
      online: (paths) => dataless(notebook, paths),
    },
    {
      hashOf: (path) =>
        isDrawing(path) ? drawingsSeen(notebook).get(path) : indexOf(notebook).hashOf(path),
      under: (dir) => [
        ...indexOf(notebook).under(dir),
        ...[...drawingsSeen(notebook).keys()].filter((path) => path.startsWith(`${dir}/`)),
      ],
    },
    async (changes) => {
      if (!watchers.has(notebook)) return; // no longer shown
      const tree = await explorerTree(notebook);
      // Notes in the special folders stay out of Search and the Explorer, as at launch.
      const listed = new Set(linkablesIn(tree));
      const changed = changes.changed.filter((path) => listed.has(path));
      const moved = changes.moved.filter(({ to }) => listed.has(to));
      const removed = [
        ...changes.removed,
        ...changes.moved.filter(({ to }) => !listed.has(to)).map(({ from }) => from),
      ];
      for (const path of [...changed, ...removed, ...moved.flatMap((m) => [m.from, m.to])]) {
        if (isDrawing(path)) {
          sawDrawing(
            notebook,
            path,
            await readFile(join(notebook, path), 'utf8').catch(() => null),
          );
          continue;
        }
        await indexOf(notebook).update(path);
        // A Note gone from disk keeps no Links.
        linksOf(notebook).saved(path, await readNote(notebook, path).catch(() => ''));
      }
      // Gone online-only: out of Search and link tracking until downloaded, and never read.
      for (const path of changes.online) {
        indexOf(notebook).drop(path);
        linksOf(notebook).saved(path, '');
      }
      searchChanged(notebook);
      await explorerState(support, notebook).saveTree(tree);
      const message: OutsideChanges = { ...changes, changed, removed, moved, tree };
      for (const [window, n] of shown)
        if (n === notebook) window.webContents.send('notebook:changed', message);
    },
  );
  const watcher = watch(notebook, { recursive: true }, (_type, file) => {
    if (file) detector.event(file);
  });
  watcher.on('error', () => {}); // the folder went away; the Avatar menu shows it missing
  return watcher;
}

ipcMain.handle('explorer:load', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  const window = BrowserWindow.fromWebContents(event.sender)!;
  // Neuron may not read the folder (macOS privacy, or its permissions): back to the add step, where choosing the folder grants access.
  const readable = await readdir(notebook).then(
    () => true,
    () => false,
  );
  if (!readable) {
    shown.set(window, null);
    watchShown();
    void saveOpen();
    return null;
  }
  const settings = notebookSettings(notebook);
  const loaded = await settings.load(); // creates `.neuron` before the watch needs it
  void reviewTrash(notebook);
  const themes = notebookThemes(notebook);
  unwatch.get(window)?.();
  const stops = [
    settings.watch((loaded) => window.webContents.send('settings:changed', loaded)),
    themes.watch((files) => window.webContents.send('themes:changed', files)),
  ];
  unwatch.set(window, () => stops.forEach((stop) => stop()));
  return {
    name: basename(notebook),
    settings: loaded,
    themes: await themes.read(),
    ...(await stateOf(event)!.load()),
  };
});
ipcMain.handle('settings:save', (event, changes: unknown) => {
  const notebook = openNotebook(event);
  if (typeof changes !== 'object' || changes === null) throw badArguments();
  // Only the keys v1 knows; the file's other keys are kept by the save itself.
  const known = Object.entries(changes).filter(([key]) => key in DEFAULTS);
  // A value the file would ignore on reading never reaches it: the agent reads what Neuron shows.
  if (known.some(([key, value]) => !accepts(key as keyof Settings, value))) throw badArguments();
  return notebookSettings(notebook).save(Object.fromEntries(known) as Partial<Settings>);
});
ipcMain.handle('explorer:rescan', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  // A rename while the tree is read would make it stale for the link index.
  const readAt = linksOf(notebook).moves();
  const tree = await explorerTree(notebook);
  // The window may have switched Notebook while it read.
  if (notebookOf(event) === notebook) {
    await explorerState(support, notebook).saveTree(tree);
    // Search keeps the Archive too, shown only on request.
    const archive = await archiveTree(notebook);
    indexInBackground(
      notebook,
      archive ? { ...tree, children: [...tree.children, archive] } : tree,
    );
  }
  void linksOf(notebook).build(linkablesIn(tree), new Set(onlineIn(tree)), readAt); // in the background
  return tree;
});
ipcMain.handle('explorer:save-unfolded', async (event, paths: unknown) => {
  if (Array.isArray(paths) && paths.every((path) => typeof path === 'string'))
    await stateOf(event)?.saveUnfolded(paths);
});
ipcMain.handle('explorer:save-tabs', async (event, value: unknown) => {
  const { tabs, selected } = (value ?? {}) as { tabs?: unknown; selected?: unknown };
  const strings = Array.isArray(tabs) && tabs.every((path) => typeof path === 'string');
  if (strings && (selected === null || typeof selected === 'string'))
    await stateOf(event)?.saveTabs({ tabs, selected });
});
ipcMain.handle('explorer:save-width', async (event, width: unknown) => {
  if (typeof width === 'number' && width >= 0.25 && width <= 0.75)
    await stateOf(event)?.saveWidth(width);
});
ipcMain.handle('note:read', (event, path: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string') throw badArguments();
  return readNote(notebook, path);
});
ipcMain.handle('drawing:read', async (event, path: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string') throw badArguments();
  const text = await readDrawing(notebook, path);
  sawDrawing(notebook, path, text);
  return text;
});
ipcMain.handle('drawing:write', async (event, path: unknown, text: unknown, expected: unknown) => {
  const notebook = openNotebook(event);
  if (
    typeof path !== 'string' ||
    typeof text !== 'string' ||
    !(expected === undefined || typeof expected === 'string')
  )
    throw badArguments();
  if (!(await writeDrawing(notebook, path, text, expected))) return false;
  sawDrawing(notebook, path, text);
  return true;
});
ipcMain.handle('note:write', async (event, path: unknown, text: unknown, expected: unknown) => {
  const notebook = openNotebook(event);
  if (
    typeof path !== 'string' ||
    typeof text !== 'string' ||
    !(expected === undefined || typeof expected === 'string')
  )
    throw badArguments();
  if (!(await writeNote(notebook, path, text, expected))) return false;
  linksOf(notebook).saved(path, text);
  void reindex(notebook, path);
  return true;
});
ipcMain.handle('note:conflict', async (event, path: unknown, text: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string' || typeof text !== 'string') throw badArguments();
  const copy = await writeConflictedCopy(notebook, path, text);
  if (!isDrawing(copy)) void reindex(notebook, copy); // Drawings stay out of Search
  return copy;
});
ipcMain.handle('notebook:files', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  const { settings } = await notebookSettings(notebook).load();
  return { root: notebook, files: await readFiles(notebook, settings.attachmentFolder) };
});
ipcMain.handle('attachment:save', async (event, from: unknown, name: unknown, bytes: unknown) => {
  const notebook = openNotebook(event);
  if (typeof from !== 'string' || typeof name !== 'string' || !(bytes instanceof Uint8Array))
    throw badArguments();
  const { settings } = await notebookSettings(notebook).load();
  return saveAttachment(notebook, from, name, bytes, settings.attachmentFolder);
});
ipcMain.on('edit:paste', (event) => event.sender.paste());
/** Files an Attachment may open as; anything else, which could be a program, is shown in Finder instead. */
const OPENABLE =
  /\.(pdf|png|jpe?g|gif|webp|heic|tiff?|bmp|svg|txt|csv|json|mp3|m4a|wav|aac|flac|mp4|mov|m4v)$/i;
ipcMain.handle('attachment:open', (event, path: unknown) => {
  const notebook = notebookOf(event);
  if (!notebook || typeof path !== 'string') return;
  const file = resolve(notebook, path);
  if (!inNotebook(notebook, file)) return;
  if (/\.pdf$/i.test(file)) execFile('open', ['-a', 'Preview', file]);
  else execFile('open', OPENABLE.test(file) ? [file] : ['-R', file]);
});
ipcMain.handle('item:reveal', (event, path: unknown) => {
  if (typeof path === 'string') shell.showItemInFolder(itemFile(openNotebook(event), path));
});
// Note text is untrusted: checked here again, not trusted from the page.
ipcMain.handle('web:open', (_event, url: unknown) => {
  const web = typeof url === 'string' && webAddress(url);
  if (web) return shell.openExternal(web);
});
ipcMain.handle('attachments:read', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  const { settings } = await notebookSettings(notebook).load();
  return readAttachments(notebook, settings.attachmentFolder);
});
ipcMain.handle(
  'search:query',
  async (event, query: unknown, offset: unknown, archived: unknown) => {
    const notebook = notebookOf(event);
    if (!notebook || typeof query !== 'string' || !Number.isInteger(offset))
      return { hits: [], indexing: null, archived: 0 };
    const { settings } = await notebookSettings(notebook).load();
    return indexOf(notebook).search(
      query,
      offset as number,
      settings.archiveFolder,
      archived === true,
    );
  },
);
ipcMain.handle('search:tags', (event) => {
  const notebook = notebookOf(event);
  return notebook ? indexOf(notebook).tags() : [];
});
ipcMain.handle('archive:read', (event) => {
  const notebook = notebookOf(event);
  return notebook ? archiveTree(notebook) : null;
});
ipcMain.handle('trash:read', (event) => {
  const notebook = notebookOf(event);
  return notebook ? trashTree(notebook) : null;
});
ipcMain.handle('trash:empty', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook || !(await trashTree(notebook))?.children.length) return false;
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender)!, {
    type: 'warning',
    message: 'Empty the Trash?',
    detail: 'Every Note and Drawing in it goes to the macOS Trash.',
    buttons: ['Empty Trash', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return false;
  const { trashFolder } = (await notebookSettings(notebook).load()).settings;
  await shell.trashItem(join(notebook, trashFolder));
  undos.delete(notebook); // a trash it would undo is gone
  return true;
});
ipcMain.handle('bookmarks:list', (event) => {
  const notebook = notebookOf(event);
  return notebook ? indexOf(notebook).bookmarks() : [];
});
ipcMain.handle('note:create', async (event, folder: unknown, title: unknown, text: unknown) => {
  const notebook = openNotebook(event);
  if (typeof folder !== 'string' || typeof title !== 'string' || typeof text !== 'string')
    throw badArguments();
  const path = await createNote(notebook, folder, title, text);
  linksOf(notebook).saved(path, text);
  void reindex(notebook, path);
  return path;
});
/**
 * New Drawing (spec section 26): the save panel in `folder`, then a blank Drawing where it says; or,
 * given `path`, a blank Drawing there with no panel. Returns the new Drawing's path, or null when cancelled.
 */
ipcMain.handle('drawing:create', async (event, at: unknown) => {
  const notebook = openNotebook(event);
  const { path, folder } = (at ?? {}) as { path?: unknown; folder?: unknown };
  if (typeof path !== 'string' && typeof folder !== 'string') throw badArguments();
  const { settings } = await notebookSettings(notebook).load();
  // A Broken link names its Drawing: no panel, but the panel's refusals (spec section 26).
  if (typeof path === 'string') {
    const why = await drawingProblem(notebook, resolve(notebook, path), settings);
    if (why) throw new Error(why);
    return createDrawing(notebook, path);
  }
  const window = BrowserWindow.fromWebContents(event.sender)!;
  let defaultPath = join(notebook, await freeDrawing(notebook, String(folder), settings));
  for (;;) {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath,
      buttonLabel: 'Create',
      filters: [{ name: 'Drawing', extensions: ['excalidraw'] }],
      properties: ['createDirectory'],
    });
    if (canceled || !filePath) return null;
    const why = await drawingProblem(notebook, filePath, settings);
    // shortcut: Electron's panel cannot refuse and stay open, so it says why on a sheet and opens again where it was.
    if (why) {
      await dialog.showMessageBox(window, { type: 'warning', message: why, buttons: ['OK'] });
      defaultPath = filePath;
      continue;
    }
    return createDrawing(notebook, relative(notebook, filePath).split(sep).join('/'));
  }
});
ipcMain.handle('folder:create', (event, parent: unknown, name: unknown) => {
  const notebook = openNotebook(event);
  if (typeof parent !== 'string' || typeof name !== 'string') throw badArguments();
  return createFolder(notebook, parent, name);
});
/** Each Notebook's last rename, move, archive or trash: Command+Z in the Explorer undoes it, once. */
const undos = new Map<string, () => Promise<Moved[]>>();
/** Search follows the Notes that moved and those whose Links were rewritten; awaited, so the change detector knows them as Neuron's own. */
const reindexMoved = async (notebook: string, moved: Moved[]) => {
  const pairs = moved.flatMap((done) =>
    done.notes.map(
      (note, i) => [note, done.after?.[i] ?? movedPath(note, done.from, done.to)] as const,
    ),
  );
  const { trashFolder } = (await notebookSettings(notebook).load()).settings;
  const index = indexOf(notebook);
  try {
    // Trashed Notes are never indexed.
    index.drop(...pairs.flatMap(([from, to]) => (isIn(trashFolder, to) ? [from, to] : [])));
    await index.moved(pairs.filter(([, to]) => !isIn(trashFolder, to)));
  } catch {} // shortcut: as in reindex, the next launch's sync catches what failed
  await reindex(notebook, ...moved.flatMap((done) => Object.keys(done.written)));
};
/** Runs a rename or move, keeping its undo; a failure comes back as the reason, for the quiet line. */
async function moving(notebook: string, run: Promise<Renamed>) {
  try {
    const { undo, ...done } = await run;
    undos.set(notebook, async () => [await undo()]);
    await reindexMoved(notebook, [done]);
    return done;
  } catch (error) {
    return { error: why(error) };
  }
}
ipcMain.handle('item:rename', (event, path: unknown, name: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string' || typeof name !== 'string') throw badArguments();
  return moving(notebook, rename(notebook, path, name, linksOf(notebook)));
});
/** The paths of a Selection, as the renderer sent them. */
function pathsOf(paths: unknown) {
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) throw badArguments();
  return paths as string[];
}
/** Runs a batch, keeping its one undo; a failure comes back as the reason, for the quiet line. */
async function batching(notebook: string, run: () => Promise<MovedAll>) {
  try {
    const { moved, undo } = await run();
    undos.set(notebook, undo);
    await reindexMoved(notebook, moved);
    return moved;
  } catch (error) {
    return { error: why(error) };
  }
}
ipcMain.handle('item:move', (event, paths: unknown, folder: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  if (typeof folder !== 'string') throw badArguments();
  return batching(notebook, () => moveAll(notebook, list, folder, linksOf(notebook)));
});
for (const [channel, archiving] of [
  ['item:archive', true],
  ['item:unarchive', false],
] as const)
  ipcMain.handle(channel, async (event, paths: unknown) => {
    const notebook = openNotebook(event);
    const list = pathsOf(paths);
    const { archiveFolder } = (await notebookSettings(notebook).load()).settings;
    const [from, to] = archiving ? ['', archiveFolder] : [archiveFolder, ''];
    if (!archiving && !list.every((p) => isIn(archiveFolder, p)))
      throw new Error('Not in the Archive');
    return batching(notebook, () =>
      batch(list, (p) => mirror(notebook, p, from, to, linksOf(notebook))),
    );
  });
ipcMain.handle('item:trash', async (event, paths: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  const { trashFolder } = (await notebookSettings(notebook).load()).settings;
  if (list.some((p) => isIn(trashFolder, p))) throw new Error('Already in the Trash');
  const now = new Date();
  return batching(notebook, () =>
    batch(list, (p) => trash(notebook, p, trashFolder, linksOf(notebook), now)),
  );
});
ipcMain.handle('item:restore', async (event, paths: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  const { trashFolder } = (await notebookSettings(notebook).load()).settings;
  if (!list.every((p) => isIn(trashFolder, p))) throw new Error('Not in the Trash');
  return batching(notebook, () =>
    batch(list, (p) => restore(notebook, p, trashFolder, linksOf(notebook))),
  );
});
ipcMain.handle('item:bookmark', (event, paths: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  return batching(notebook, () => bookmarkAll(notebook, list));
});
ipcMain.handle('explorer:undo', async (event) => {
  const notebook = notebookOf(event);
  const undo = notebook && undos.get(notebook);
  if (!undo) return null;
  undos.delete(notebook);
  try {
    const done = await undo();
    await reindexMoved(notebook, done);
    return done;
  } catch (error) {
    return { error: why(error) };
  }
});
ipcMain.handle('notebook:choose', (event) => choose(BrowserWindow.fromWebContents(event.sender)!));
ipcMain.handle('notebook:add', async (event, choice: unknown) => {
  const { special, appearance, copy } = (choice ?? {}) as Partial<Record<keyof Choice, unknown>>;
  const { notebooks: list } = await notebooks.load();
  if (
    !(Array.isArray(special) && special.length === 3) ||
    specialProblems(special).some(Boolean) ||
    !isAppearance(appearance) ||
    !(copy === null || (typeof copy === 'string' && list.includes(copy)))
  )
    throw new Error('Not a choice Onboarding offers');
  await add(BrowserWindow.fromWebContents(event.sender)!, { special, appearance, copy } as Choice);
});
ipcMain.handle('notebook:command', (event, command: unknown) => {
  const window = BrowserWindow.fromWebContents(event.sender)!;
  if (command === 'switch') return notebookList(window, true);
  if (command === 'window') return notebookList(window, false);
  if (command === 'remove') return remove(window);
});
ipcMain.handle('notebook:menu', (event, at: unknown) => {
  const { x, y } = (at ?? {}) as { x?: unknown; y?: unknown };
  if (typeof x === 'number' && typeof y === 'number')
    void popup(BrowserWindow.fromWebContents(event.sender)!, { x, y });
});
ipcMain.once('app:usable', () => {
  if (process.env.NEURON_BENCH)
    console.log(`neuron:usable ${Date.now() - process.getCreationTime()!}`);
});

// Once at launch, after the first window is usable, so the check never delays it.
const checkForUpdate = () => latestRelease(app.getVersion(), repository.replace(/^github:/, ''));
let update = new Promise<void>((usable) => ipcMain.once('app:usable', () => usable())).then(
  checkForUpdate,
);
ipcMain.handle('update:get', () => update);
ipcMain.handle('update:check', () => (update = checkForUpdate()));

const saveOpen = () =>
  notebooks.setOpen([...shown.values()].filter((notebook) => notebook !== null));

async function saveBounds(window: BrowserWindow) {
  const notebook = shown.get(window);
  if (notebook) await explorerState(support, notebook).saveBounds(window.getNormalBounds());
}

async function createWindow(notebook: string | null) {
  const bounds = notebook && (await explorerState(support, notebook).loadBounds());
  const window = new BrowserWindow({
    width: 1100,
    height: 750,
    // The Tab list and a readable Editor column both need room.
    minWidth: 720,
    minHeight: 400,
    ...bounds,
    title: notebook ? basename(notebook) : 'Neuron',
    // The traffic lights sit in the app's own 40px Launchbar.
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: { preload: `${__dirname}/preload.cjs` },
  });
  window.webContents.setZoomMode('isolated'); // Zoom is a Notebook's Setting, so one window's never reaches another
  // Electron leaves the spelling menu to the app; no misspelled word, no menu.
  window.webContents.on('context-menu', (_event, { misspelledWord, dictionarySuggestions }) => {
    if (!misspelledWord) return;
    const contents = window.webContents;
    Menu.buildFromTemplate([
      ...dictionarySuggestions.map((word) => ({
        label: word,
        click: () => contents.replaceMisspelling(word),
      })),
      ...(dictionarySuggestions.length ? [{ type: 'separator' as const }] : []),
      {
        label: 'Add to Dictionary',
        click: () => contents.session.addWordToSpellCheckerDictionary(misspelledWord),
      },
    ]).popup({ window });
  });
  shown.set(window, notebook);
  watchShown();
  void saveOpen();
  // Closing waits for the page to save every Note (spec section 16), asks once if a save failed, then saves the window's bounds.
  let closing = false;
  window.on('close', (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    void saved(window, ['Quitting', 'Quit Anyway']).then(async (close) => {
      closing = false;
      if (!close) return void (quitting = false);
      await saveBounds(window).catch(() => {});
      window.destroy();
      // The prevented close cancelled the quit; carry on with it.
      if (quitting) app.quit();
    });
  });
  window.on('closed', () => {
    shown.delete(window);
    surveyed.delete(window);
    watchShown();
    unwatch.get(window)?.();
    unwatch.delete(window);
    // The last window to close stays open at quit, so launch brings it back.
    if (!quitting && shown.size > 0) void saveOpen();
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void window.loadFile(`${__dirname}/../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);
}

/** Asks the window's page to save every Note; resolves false if one could not be saved. */
function flush(window: BrowserWindow) {
  return new Promise<boolean>((done) => {
    window.webContents.ipc.once('app:closed', (_event, ok: unknown) => done(ok === true));
    window.webContents.send('app:closing');
  });
}

/** Saves every Note in the window; if one could not be saved, asks once whether to go on and lose it (spec section 16). */
async function saved(window: BrowserWindow, [doing, anyway]: readonly [string, string]) {
  return (
    (await flush(window)) ||
    dialog.showMessageBoxSync(window, {
      type: 'warning',
      message: 'Some Notes could not be saved.',
      detail: `Their latest text is still in their Tabs. ${doing} now loses it.`,
      buttons: ['Cancel', anyway],
      defaultId: 0,
      cancelId: 0,
    }) === 1
  );
}

/** Shows another Notebook (or the add step) in this window; false when a failed save made the user stay. */
async function show(
  window: BrowserWindow,
  notebook: string | null,
  leaving: readonly [string, string] = ['Switching', 'Switch Anyway'],
) {
  if (!(await saved(window, leaving))) return false;
  await saveBounds(window);
  shown.set(window, notebook);
  watchShown();
  const bounds = notebook && (await explorerState(support, notebook).loadBounds());
  if (bounds) window.setBounds(bounds);
  window.setTitle(notebook ? basename(notebook) : 'Neuron');
  void saveOpen();
  window.webContents.reload();
  return true;
}

/** Switch Notebook (in `window`) or Open Notebook in new window (no `window`). */
async function pick(notebook: string, from: BrowserWindow | undefined, replace: boolean) {
  const open = [...shown].find(([, n]) => n === notebook)?.[0];
  if (open) return open.focus(); // a Notebook is open in at most one window
  if (!existsSync(notebook)) return missing(notebook, from, replace);
  if (replace && from) await show(from, notebook);
  else await createWindow(notebook);
}

async function missing(notebook: string, from: BrowserWindow | undefined, replace: boolean) {
  const options = {
    message: `“${basename(notebook)}” is missing`,
    detail: `Neuron can’t find its folder at ${notebook}.`,
    buttons: ['Locate…', 'Remove', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
  };
  const { response } = await (from
    ? dialog.showMessageBox(from, options)
    : dialog.showMessageBox(options));
  if (response === 1) return notebooks.remove(notebook);
  if (response !== 0) return;
  const folder = await chooseFolder(from, 'Locate');
  if (!folder) return;
  closeIndex(notebook);
  await notebooks.locate(notebook, folder);
  await pick(folder, from, replace);
}

async function chooseFolder(from: BrowserWindow | undefined, buttonLabel: string) {
  const options: Electron.OpenDialogOptions = {
    buttonLabel,
    properties: ['openDirectory', 'createDirectory'],
  };
  const { canceled, filePaths } = await (from
    ? dialog.showOpenDialog(from, options)
    : dialog.showOpenDialog(options));
  return canceled ? undefined : filePaths[0];
}

/** The folder each window's Onboarding surveyed; only that folder can be added from it. */
const surveyed = new Map<BrowserWindow, string>();

/** Onboarding's folder picker, then the survey of the chosen folder. A Registered folder just opens. */
async function choose(window: BrowserWindow): Promise<Survey | null> {
  const folder = await chooseFolder(window, 'Choose');
  if (!folder) return null;
  const { notebooks: list } = await notebooks.load();
  if (list.includes(folder)) {
    await pick(folder, window, true);
    return null;
  }
  surveyed.set(window, folder);
  const names = labels(list);
  return survey(
    folder,
    list.map((path, i) => ({ path, label: names[i]! })).filter((n) => existsSync(n.path)),
  );
}

/** Add Notebook: writes the choice into the surveyed folder, registers it and opens it. */
async function add(window: BrowserWindow, choice: Choice) {
  const folder = surveyed.get(window);
  if (!folder) throw new Error('No folder chosen');
  surveyed.delete(window);
  await confirm(folder, choice);
  await notebooks.add(folder);
  await pick(folder, window, true);
}

/** Starts Onboarding in the window, or in a new one when none is open. */
const onboard = (window: BrowserWindow | undefined) =>
  window ? window.webContents.send('notebook:onboard') : void createWindow(null);

async function remove(window: BrowserWindow | undefined) {
  const notebook = window && shown.get(window);
  if (!window || !notebook) return;
  const { response } = await dialog.showMessageBox(window, {
    message: `Remove “${basename(notebook)}” from Neuron?`,
    detail:
      'Neuron forgets its open Tabs and unfolded Folders on this Mac. The folder and its files are untouched.',
    buttons: ['Remove', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return;
  // Before forgetting, so the old page saves nothing more.
  if (!(await show(window, null, ['Removing', 'Remove Anyway']))) return;
  closeIndex(notebook);
  await notebooks.remove(notebook);
}

async function notebookItems(from: BrowserWindow | undefined, replace: boolean) {
  const { notebooks: list } = await notebooks.load();
  const names = labels(list);
  return list.map((notebook, i): MenuItemConstructorOptions => ({
    label: existsSync(notebook) ? names[i] : `${names[i]} (missing)`,
    type: 'checkbox',
    checked: from !== undefined && shown.get(from) === notebook,
    click: () => void pick(notebook, from, replace),
  }));
}

/** The Avatar's menu (spec section 7): the Registered Notebooks, add a Notebook, Settings. */
async function popup(window: BrowserWindow, at: { x: number; y: number }) {
  const menu = Menu.buildFromTemplate([
    ...(await notebookItems(window, true)),
    { type: 'separator' },
    { label: 'Add Notebook…', click: () => onboard(window) },
    { type: 'separator' },
    {
      label: 'Settings',
      enabled: !!shown.get(window),
      click: () => window.webContents.send('settings:open'),
    },
  ]);
  menu.popup({ window, ...at });
}

/** Switch Notebook and Open Notebook in new window: the Registered Notebooks, near the Launchbar's right end. */
async function notebookList(window: BrowserWindow, replace: boolean) {
  const menu = Menu.buildFromTemplate(await notebookItems(window, replace));
  menu.popup({ window, x: window.getContentBounds().width - 240, y: 40 });
}

async function openAtLaunch() {
  if (arg) {
    const notebook = resolve(arg);
    await notebooks.add(notebook);
    return createWindow(notebook);
  }
  const { notebooks: list, open } = await notebooks.load();
  const reopen = open.filter((n) => list.includes(n) && existsSync(n));
  if (reopen.length === 0) {
    const first = list.find((n) => existsSync(n));
    return createWindow(first ?? null); // nothing registered: the add-a-Notebook step
  }
  for (const notebook of reopen) await createWindow(notebook);
}

// Images load from `neuron-file://notebook/<absolute path>`, served only from a Notebook open in a window.
protocol.registerSchemesAsPrivileged([
  { scheme: 'neuron-file', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

void app.whenReady().then(() => {
  protocol.handle('neuron-file', (request) => {
    const file = decodeURIComponent(new URL(request.url).pathname);
    const open = [...shown.values()].some((notebook) => notebook && inNotebook(notebook, file));
    return open ? net.fetch(pathToFileURL(file).toString()) : new Response(null, { status: 404 });
  });
  // The default menu's File > Close Window takes Command+W, which closes a Tab instead.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      // No File menu: the Notebook Commands are in the palette, where `shortcuts` can rebind Command+O.
      { role: 'editMenu' },
      // Not the stock View menu: Reload throws away unsaved typing, Force Reload takes Command+Shift+R (Rename), and Zoom is three Commands that save a Setting.
      { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
      { role: 'windowMenu' },
    ]),
  );
  app.on('before-quit', () => (quitting = true));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void openAtLaunch();
  });
  void openAtLaunch();
});
