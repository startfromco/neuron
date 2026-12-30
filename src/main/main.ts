import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  protocol,
  shell,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { linkablesIn, webAddress } from '../shared/links';
import {
  isDrawing,
  isJson,
  isIn,
  kindOf,
  leavesIn,
  type Choice,
  type Folder,
  type Made,
  type Moved,
  type OutsideChanges,
  type Survey,
  type Work,
} from '../shared/notebook';
import { explorerState, stateDir } from './explorer-state';
import { chosenFiles, onPageGone } from './chosen';
import { copyMoves, copyStore, keeper } from './keep';
import type { FileChanges, Listings } from '../shared/changes';
import {
  blankOf,
  createBlank,
  createFolder,
  createNote,
  dataless,
  datalessIn,
  download,
  drawingFile,
  newFileProblem,
  inNotebook,
  newJson,
  otherCaseOf,
  itemFile,
  noteFile,
  attachFiles,
  discardCopies,
  fileChanges,
  readAttachments,
  readFiles,
  readNote,
  readJson,
  todoFile,
  writeJson,
  readTree,
  saveAttachment,
  stamp,
  writeConflictedCopy,
  writeNote,
} from './notebook';
import { listedNotebooks } from './listed';
import { labels, registry } from './registry';
import { batch, bookmarkAll, mirror, moveAll, rename } from './rename';
import { actions, type Action } from './acting';
import { notebookSettings } from './settings';
import { accepts, DEFAULTS, specialProblems, type Settings } from '../shared/settings';
import { builtInLabel, isBuiltIn } from '../shared/theme';
import { isThemeEdit } from '../shared/themeFile';
import { TRAFFIC_LIGHTS } from '../shared/window';
import { confirm, settingsIn, survey } from './onboarding';
import { notebookIndex, type NotebookIndex } from './notebook-index';
import { toOthers, toOthersUnfollowed } from './others';
import { firstCanvas, notebookThemes } from './themes';
import { restoreAll, review, trashAll } from './trash';
import { latestRelease } from './update';
import { repository } from '../../package.json';
import { changeDetector } from './watch';

// Keep V8 heaps compact on a 10,000-Note Notebook (spec section 3).
setFlagsFromString('--optimize-for-size');
app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=2 --memory-reducer');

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

/**
 * Each Notebook's index, opened the first time it is needed: all main knows of what the Notebook
 * holds (Links, Search, Bookmarks, the hashes the change detector compares). Handlers and the watcher
 * tell it what happened and ask it what it knows; see `notebook-index.ts`.
 */
const indexes = new Map<string, NotebookIndex>();
/** With NEURON_BENCH, the work main did per Notebook, for the bench to tell work from none: see `bench:work`. */
const work = new Map<string, Work>();
/** No work yet. */
const noWork = (): Work => ({ reads: 0, walks: 0, listings: 0, at: 0 });
/** Counts one piece of `what` for the Notebook, with NEURON_BENCH; does nothing otherwise. */
function worked(notebook: string, what: Exclude<keyof Work, 'at'>) {
  if (!process.env.NEURON_BENCH) return;
  const done = work.get(notebook) ?? noWork();
  done[what]++;
  done.at = Date.now();
  work.set(notebook, done);
}
const indexOf = (notebook: string) => {
  let index = indexes.get(notebook);
  if (!index) {
    index = notebookIndex({
      notebook,
      database: join(stateDir(support, notebook), 'search.db'),
      settings: () =>
        notebookSettings(notebook)
          .load()
          .then(({ settings }) => settings),
      read: (path) =>
        (isJson(path) ? readJson : readNote)(notebook, path).finally(() =>
          worked(notebook, 'reads'),
        ),
      kept: (path) => keeperOf(notebook).kept(path),
      walk: (hidden, path) =>
        readTree(notebook, hidden, path).finally(() => worked(notebook, 'walks')),
      searchChanged: () => searchChanged(notebook),
      indexed: () => {
        if (process.env.NEURON_BENCH)
          console.log(`neuron:indexed ${Date.now() - process.getCreationTime()!}`);
      },
    });
    indexes.set(notebook, index);
  }
  return index;
};
/** Closes a Notebook's index and kept copies before its state folder is removed or moved. */
const closeIndex = (notebook: string) => {
  indexes.get(notebook)?.close();
  indexes.delete(notebook);
  keepers.get(notebook)?.close();
  keepers.delete(notebook);
};
/**
 * The Notebook's keeper, made now if it has none yet, or undefined once the Notebook is closed: a
 * save or a move that ends after `closeIndex` makes none for a state folder being removed.
 */
const openKeeper = (notebook: string) => (indexes.has(notebook) ? keeperOf(notebook) : undefined);
/** Sends `channel` to each window showing the Notebook but `except`. */
function sendTo(notebook: string, channel: string, message?: unknown, except?: WebContents) {
  for (const [window, n] of shown)
    if (n === notebook && window.webContents !== except) window.webContents.send(channel, message);
}
const searchChanged = (notebook: string) => sendTo(notebook, 'search:changed');

/**
 * Each Notebook's keeper, made the first time it is needed: it downloads every online-only file and
 * keeps a copy of every Note's and Drawing's text, so an open never waits on the cloud (spec section 16).
 */
const keepers = new Map<string, ReturnType<typeof keeper>>();
const keeperOf = (notebook: string) => {
  let keep = keepers.get(notebook);
  if (!keep) {
    keep = keeper(
      {
        stat: (path) =>
          stamp(join(notebook, path)).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; // gone
            throw error;
          }),
        read: (path) =>
          readFile(join(notebook, path), 'utf8').finally(() => worked(notebook, 'reads')),
        download: (path, stop) => download(join(notebook, path), stop),
      },
      copyStore(join(stateDir(support, notebook), 'copies.db')),
      {
        arrived: (path, stale) => void arrived(notebook, path, stale).catch(() => {}),
        progress: (now) => sendTo(notebook, 'notebook:downloading', now),
      },
    );
    keepers.set(notebook, keep);
  }
  return keep;
};
/**
 * A file's download arrived. A Note or Drawing is looked at as after any file event, so Search,
 * Links and the Explorer follow; one in the Archive, which the change detector leaves alone and
 * Search keeps, is read by a reconcile. One whose kept copy was `stale` may be showing that copy:
 * when the look reports nothing for it, the windows are told here.
 */
async function arrived(notebook: string, path: string, stale: boolean) {
  const detector = detectors.get(notebook);
  if (!detector || !kindOf(path)) return;
  const index = indexOf(notebook);
  const before = index.hashOf(path);
  detector.event(path);
  const { archiveFolder } = await index.specials();
  if (!isDrawing(path) && isIn(archiveFolder, path)) reconcileSoon(notebook);
  if (!stale) return;
  await detector.flush();
  if (index.hashOf(path) !== before || !watchers.has(notebook)) return;
  const message: OutsideChanges = {
    listing: { removed: [], put: [] },
    changed: [path],
    updated: [path],
    removed: [],
    moved: [],
  };
  sendTo(notebook, 'notebook:changed', message);
}
/** Reconciles a Notebook once the downloads arriving in its Archive have gone quiet. */
const soon = new Map<string, ReturnType<typeof setTimeout>>();
function reconcileSoon(notebook: string) {
  clearTimeout(soon.get(notebook));
  soon.set(
    notebook,
    setTimeout(() => {
      soon.delete(notebook);
      if (watchers.has(notebook))
        void indexOf(notebook)
          .reconcile()
          .catch(() => {});
    }, 1000),
  );
}
/**
 * After a rescan walked `tree`: the whole Notebook is kept on this Mac. Every online-only file, of
 * any kind and in the Special folders too, is queued for download, each looked at as it arrives;
 * once the indexes have read what changed, the copies are brought in line with the same files.
 */
async function keepAll(notebook: string, tree: Folder) {
  const index = indexOf(notebook);
  const { attachmentFolder, archiveFolder, trashFolder } = await index.specials();
  const walk = (folder: string) =>
    readTree(notebook, [], folder)
      .catch(() => null)
      .finally(() => worked(notebook, 'walks'));
  const [online, archive, trashed] = await Promise.all([
    datalessIn(notebook, [attachmentFolder, archiveFolder, trashFolder]),
    walk(archiveFolder),
    walk(trashFolder),
  ]);
  if (!indexes.has(notebook)) return; // removed or located meanwhile
  await keeperOf(notebook).keep(
    [tree, archive, trashed].flatMap((folder) => (folder ? leavesIn(folder) : [])),
    online,
    index.settled(),
  );
  // The budget harness starts its checks from here: nothing is left reading the Notebook (bench/README.md).
  if (process.env.NEURON_BENCH)
    console.log(`neuron:settled ${Date.now() - process.getCreationTime()!}`);
}
/** The kept copies follow Neuron's own action: each Note and Drawing to where it went, each rewritten Note read again. */
function keptMoved(notebook: string, moved: readonly Moved[]) {
  const keep = openKeeper(notebook);
  if (!keep) return; // closed meanwhile: the next launch copies what is there
  keep.moved(copyMoves(moved));
  void keep.refresh(moved.flatMap((done) => Object.keys(done.written)));
}

/** The Archive folder as read now, or null when it does not exist. */
async function archiveTree(notebook: string) {
  const { archiveFolder } = await indexOf(notebook).specials();
  return readTree(notebook, [], archiveFolder).catch(() => null);
}

/** Each Notebook's retention review, run once per launch when it first shows (spec section 14). */
const reviews = new Map<string, Promise<void>>();
const reviewTrash = (notebook: string) => {
  if (!reviews.has(notebook))
    reviews.set(
      notebook,
      Promise.all([notebookSettings(notebook).load(), indexOf(notebook).specials()])
        .then(([{ settings }, { trashFolder }]) =>
          review(notebook, trashFolder, settings.trashRetentionDays, new Date(), (path) =>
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
  const { trashFolder } = await indexOf(notebook).specials();
  return readTree(notebook, [], trashFolder).catch(() => null);
}

/** Watches each shown Notebook for changes made outside Neuron (spec section 16). */
const watchers = new Map<string, FSWatcher>();
const detectors = new Map<string, ReturnType<typeof changeDetector>>();
function watchShown() {
  const showing = new Set(shown.values());
  for (const [notebook, watcher] of watchers)
    if (!showing.has(notebook)) {
      watcher.close();
      watchers.delete(notebook);
      detectors.delete(notebook);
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
          () => null, // not a Folder, or gone
        ),
      online: (paths) => dataless(notebook, paths),
      otherCaseOf: (path) => otherCaseOf(notebook, path),
      modified: (path) =>
        stat(join(notebook, path)).then(
          (file) => (file.isFile() ? file.mtimeMs : null),
          () => null,
        ),
    },
    {
      hashOf: (path) => indexOf(notebook).hashOf(path),
      seenModified: (path) => indexOf(notebook).seenModified(path),
      ownUnlooked: (path) => indexOf(notebook).ownUnlooked(path),
      writing: (path) => indexOf(notebook).writing(path),
      under: (dir) => indexOf(notebook).under(dir),
      folder: (path) => indexOf(notebook).folder(path),
      listed: (path) => indexOf(notebook).listed(path),
      ownBegun: () => indexOf(notebook).actions().begun,
      ownDone: () => indexOf(notebook).actions().done,
    },
    async (changes, texts) => {
      if (!watchers.has(notebook)) return; // no longer shown
      // The epoch time main noticed the change, for the bench's outside-change check.
      if (process.env.NEURON_BENCH)
        console.log(`neuron:noticed ${performance.timeOrigin + performance.now()}`);
      const keep = keeperOf(notebook);
      keep.moved(changes.moved.map(({ from, to }) => [from, to])); // first, so a copy is at its new path before its download is fetched
      // Cloud sync took their downloads away, or they are new from another Mac: fetched, and looked at again once here.
      keep.fetch(changes.online);
      keep.gone(changes.removed);
      // Read again for the copies: a copy's date and size must be the ones its text was read at (`keep.ts`).
      void keep.refresh(changes.changed);
      const { tree, listing, changed, updated, removed, moved } = await indexOf(
        notebook,
      ).changedOutside(changes, texts);
      // A path Neuron could not tell about may turn out to change nothing.
      if (![listing.removed, listing.put, changed, removed, moved].some((list) => list.length))
        return;
      // Only what changed: never the whole listing, so `listings` counts none.
      const message: OutsideChanges = { listing, changed, updated, removed, moved };
      sendTo(notebook, 'notebook:changed', message);
      if (tree) await saveListing(notebook);
    },
  );
  detectors.set(notebook, detector);
  const watcher = watch(notebook, { recursive: true }, (_type, file) => {
    if (file) detector.event(file);
  });
  watcher.on('error', () => {}); // the folder went away; Switch Notebook shows it missing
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
  // The Settings may have changed while no window showed the Notebook.
  indexes.get(notebook)?.settingsChanged(loaded.settings);
  void reviewTrash(notebook);
  const themes = notebookThemes(notebook);
  unwatch.get(window)?.();
  const stops = [
    settings.watch((loaded) => {
      indexes.get(notebook)?.settingsChanged(loaded.settings); // changed by hand, or in another window
      window.webContents.send('settings:changed', loaded);
    }),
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
ipcMain.handle('settings:save', async (event, changes: unknown) => {
  const notebook = openNotebook(event);
  if (typeof changes !== 'object' || changes === null) throw badArguments();
  // Only the keys v1 knows; the file's other keys are kept by the save itself.
  const known = Object.entries(changes).filter(([key]) => key in DEFAULTS);
  // A value the file would ignore on reading never reaches it: the agent reads what Neuron shows.
  if (known.some(([key, value]) => !accepts(key as keyof Settings, value))) throw badArguments();
  const loaded = await notebookSettings(notebook).save(
    Object.fromEntries(known) as Partial<Settings>,
  );
  // Before the answer, so the window's rescan after renaming a Special folder walks with the new name.
  indexes.get(notebook)?.settingsChanged(loaded.settings);
  return loaded;
});
ipcMain.handle('themes:colour', (event, edit: unknown) => {
  const notebook = openNotebook(event);
  if (!isThemeEdit(edit)) throw badArguments();
  return notebookThemes(notebook).setColour(edit);
});
/** A built-in Theme saved as a Theme file to edit (spec section 18): the Save dialog in the themes folder. */
ipcMain.handle('themes:sample', async (event, builtIn: unknown) => {
  const notebook = openNotebook(event);
  if (typeof builtIn !== 'string' || !isBuiltIn(builtIn)) throw badArguments();
  const themes = notebookThemes(notebook);
  const window = BrowserWindow.fromWebContents(event.sender)!;
  let defaultPath = join(await themes.makeFolder(), `My ${builtInLabel(builtIn)}.json`);
  for (;;) {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath,
      filters: [{ name: 'Theme file', extensions: ['json'] }],
      properties: ['createDirectory'],
    });
    if (canceled || !filePath) return;
    // Sent, not left to the watch, which sees nothing in a themes folder that is a link to another.
    const why = await themes.saveSample(builtIn, filePath, (files) =>
      sendTo(notebook, 'themes:changed', files),
    );
    if (!why) return;
    // shortcut: Electron's panel cannot refuse and stay open, so it says why on a sheet and opens again where it was.
    await dialog.showMessageBox(window, { type: 'warning', message: why, buttons: ['OK'] });
    defaultPath = filePath;
  }
});
ipcMain.handle('explorer:rescan', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  // The window may have switched Notebook while it read: then the indexes are left as they are.
  const showing = () => notebookOf(event) === notebook;
  // The listing is saved before the indexes read a Note, so the save does not wait behind their reads.
  const tree = await indexOf(notebook).reconcile(showing, (walked) =>
    explorerState(support, notebook).saveTree(walked),
  );
  worked(notebook, 'listings');
  if (showing()) void keepAll(notebook, tree).catch(() => {}); // in the background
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
  noteFile(notebook, path); // refuses a path that is not a Note in this Notebook
  return keeperOf(notebook).read(path);
});
ipcMain.handle('drawing:read', async (event, path: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string') throw badArguments();
  drawingFile(notebook, path); // refuses a path that is not a Drawing in this Notebook
  const text = await keeperOf(notebook).read(path);
  indexOf(notebook).seen(path, text);
  return text;
});
/** Saves a Drawing or a Todo, whichever `file` lets through, as `note:write` saves a Note. */
const saveJson =
  (file: typeof drawingFile) =>
  async (event: IpcMainInvokeEvent, path: unknown, text: unknown, expected: unknown) => {
    const notebook = openNotebook(event);
    if (
      typeof path !== 'string' ||
      typeof text !== 'string' ||
      !(expected === undefined || typeof expected === 'string')
    )
      throw badArguments();
    file(notebook, path); // refuses a path that is not of its kind in this Notebook
    return indexOf(notebook).save(path, text, () =>
      keptSave(
        notebook,
        path,
        text,
        writeJson(notebook, path, text, expected, () => keeperOf(notebook).current(path)),
      ),
    );
  };
ipcMain.handle('drawing:write', saveJson(drawingFile));
ipcMain.handle('todo:read', (event, path: unknown, wait: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string') throw badArguments();
  todoFile(notebook, path); // refuses a path that is not a Todo in this Notebook
  return keeperOf(notebook).read(path, wait !== false);
});
ipcMain.handle('todo:write', saveJson(todoFile));
ipcMain.handle('note:write', async (event, path: unknown, text: unknown, expected: unknown) => {
  const notebook = openNotebook(event);
  if (
    typeof path !== 'string' ||
    typeof text !== 'string' ||
    !(expected === undefined || typeof expected === 'string')
  )
    throw badArguments();
  return indexOf(notebook).save(path, text, () =>
    keptSave(
      notebook,
      path,
      text,
      writeNote(notebook, path, text, expected, () => keeperOf(notebook).current(path)),
    ),
  );
});
/**
 * A save as it is written: the kept copy takes the text, with the date the write gave the file, the
 * moment the write ends, so no look at the file that follows is taken for an older one.
 */
async function keptSave(
  notebook: string,
  path: string,
  text: string,
  write: Promise<number | false>,
) {
  const modified = await write;
  if (modified !== false) openKeeper(notebook)?.wrote(path, text, modified);
  return modified;
}
ipcMain.handle('note:conflict', async (event, path: unknown, text: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string' || typeof text !== 'string') throw badArguments();
  const write = () => writeConflictedCopy(notebook, path, text);
  // A Drawing's copy stays unseen, so the watcher reports it and the Explorer shows it.
  if (isDrawing(path)) {
    const drawing = await write();
    void openKeeper(notebook)?.refresh([drawing]);
    return drawing;
  }
  const copy = await indexOf(notebook).created(text, write);
  void openKeeper(notebook)?.refresh([copy.path]);
  tellOthers(notebook, copy.listings);
  return copy.path;
});
ipcMain.handle('notebook:files', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  const { attachmentFolder } = await indexOf(notebook).specials();
  return { root: notebook, files: await readFiles(notebook, attachmentFolder) };
});
ipcMain.handle('attachment:save', async (event, from: unknown, name: unknown, bytes: unknown) => {
  const notebook = openNotebook(event);
  if (typeof from !== 'string' || typeof name !== 'string' || !(bytes instanceof Uint8Array))
    throw badArguments();
  const { attachmentFolder } = await indexOf(notebook).specials();
  const path = await saveAttachment(notebook, from, name, bytes, attachmentFolder);
  return { path, files: await fileChanges(notebook, { added: [path] }, attachmentFolder) };
});
/** The files chosen for a Task that no Task is known to have taken yet, by the page that asked. */
const chosen = chosenFiles<WebContents, FileChanges>();
/** Asks for files for a Task of the Todo at `from`, and makes them Attachments; null when cancelled. */
ipcMain.handle('attachment:choose', async (event, from: unknown) => {
  const notebook = openNotebook(event);
  if (typeof from !== 'string') throw badArguments();
  todoFile(notebook, from); // refuses a path that is not a Todo in this Notebook
  let setting: string | undefined; // the attachment folder the copies went into
  return chosen.choose(
    event.sender,
    () => chooseFiles(BrowserWindow.fromWebContents(event.sender)!),
    async (files) => {
      const specials = await indexOf(notebook).specials();
      const { paths, alike, ...made } = await attachFiles(notebook, from, files, specials);
      setting = specials.attachmentFolder;
      return { ...made, files: await fileChanges(notebook, { added: paths, alike }, setting) };
    },
    async (copies) =>
      fileChanges(notebook, { removed: await discardCopies(notebook, copies) }, setting),
  );
});
/** Whether a Task took the files of a choice; when none did, the copies made of them go. */
ipcMain.handle('attachment:settle', (event, id: unknown, taken: unknown) => {
  if (typeof id !== 'number' || typeof taken !== 'boolean') throw badArguments();
  return chosen.settle(event.sender, id, taken);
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
  const { attachmentFolder } = await indexOf(notebook).specials();
  worked(notebook, 'listings');
  return readAttachments(notebook, attachmentFolder);
});
ipcMain.handle(
  'search:query',
  async (event, query: unknown, offset: unknown, archived: unknown) => {
    const notebook = notebookOf(event);
    if (!notebook || typeof query !== 'string' || !Number.isInteger(offset))
      return { hits: [], indexing: null, archived: 0 };
    return indexOf(notebook).search(query, offset as number, archived === true);
  },
);
ipcMain.handle('search:tags', (event) => {
  const notebook = notebookOf(event);
  return notebook ? indexOf(notebook).tags() : [];
});
ipcMain.handle('archive:read', (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  worked(notebook, 'listings');
  return archiveTree(notebook);
});
ipcMain.handle('trash:read', (event) => {
  const notebook = notebookOf(event);
  if (!notebook) return null;
  worked(notebook, 'listings');
  return trashTree(notebook);
});
ipcMain.handle('trash:empty', async (event) => {
  const notebook = notebookOf(event);
  if (!notebook || !(await trashTree(notebook))?.children.length) return false;
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender)!, {
    type: 'warning',
    message: 'Empty the Trash?',
    detail: 'Every Note, Drawing and Todo in it goes to the macOS Trash.',
    buttons: ['Empty Trash', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return false;
  const { trashFolder } = await indexOf(notebook).specials();
  await shell.trashItem(join(notebook, trashFolder));
  own.forget(notebook); // a trash it would undo is gone
  return true;
});
ipcMain.handle('bookmarks:list', (event) => {
  const notebook = notebookOf(event);
  return notebook ? indexOf(notebook).bookmarks() : [];
});
ipcMain.handle('todo:scheduled', (event) => {
  const notebook = notebookOf(event);
  return notebook ? indexOf(notebook).scheduled() : { tasks: {}, complete: false };
});
ipcMain.handle('note:create', async (event, folder: unknown, title: unknown, text: unknown) => {
  const notebook = openNotebook(event);
  if (typeof folder !== 'string' || typeof title !== 'string' || typeof text !== 'string')
    throw badArguments();
  const done = await indexOf(notebook).created(text, () =>
    createNote(notebook, folder, title, text),
  );
  void openKeeper(notebook)?.refresh([done.path]);
  return made(event, notebook, done);
});
/**
 * Makes a Drawing (spec section 26) or a Todo (section 27) at `path`, whichever `kind` says: blank,
 * with a refusal when it cannot go there; or with `text`, the first write of a new one, with the
 * next number when the name is taken by now.
 */
const createJson =
  (kind: 'drawing' | 'todo') => async (event: IpcMainInvokeEvent, path: unknown, text: unknown) => {
    const notebook = openNotebook(event);
    if (typeof path !== 'string' || !(text === undefined || typeof text === 'string'))
      throw badArguments();
    if (text === undefined) {
      const specials = await indexOf(notebook).specials();
      const why = await newFileProblem(notebook, resolve(notebook, path), specials, kind);
      if (why) throw new Error(why);
    } else (kind === 'todo' ? todoFile : drawingFile)(notebook, path);
    // Known to the index as Neuron's own from before it is written.
    const done = await indexOf(notebook).created(text ?? blankOf(path), () =>
      text === undefined ? createBlank(notebook, path) : newJson(notebook, path, text),
    );
    void openKeeper(notebook)?.refresh([done.path]);
    return made(event, notebook, done);
  };
ipcMain.handle('drawing:create', createJson('drawing'));
ipcMain.handle('todo:create', createJson('todo'));
ipcMain.handle('folder:create', async (event, parent: unknown, name: unknown) => {
  const notebook = openNotebook(event);
  if (typeof parent !== 'string' || typeof name !== 'string') throw badArguments();
  const path = await createFolder(notebook, parent, name);
  return made(event, notebook, { path, listings: await indexOf(notebook).madeFolder(path) });
});
/** Answers a new Note, Drawing or Folder with what it changed in the listings; other windows on the Notebook are told too. */
function made(event: IpcMainInvokeEvent, notebook: string, done: Made): Made {
  tellOthers(notebook, done.listings, event.sender);
  return done;
}
/** Rename, move, archive, trash and their undo: other windows on the Notebook are told what each changed. */
const own = actions<WebContents>((notebook, { listings, moved, reread }, by) => {
  keptMoved(notebook, moved);
  if (reread) sendTo(notebook, 'notebook:changed', toOthersUnfollowed(moved), by); // the listing is walked again
  else tellOthers(notebook, listings, by, moved);
});
/** Runs one of Neuron's own actions that moves or writes, for the window that asked. */
const acting = (event: IpcMainInvokeEvent, notebook: string, run: Action) =>
  own.act(indexOf(notebook), notebook, event.sender, run);
/**
 * After Neuron's own change: the other windows on the Notebook are sent what it changed (`toOthers`),
 * and the listing is saved for the next launch to draw at once.
 */
function tellOthers(notebook: string, listings: Listings, by?: WebContents, moved: Moved[] = []) {
  sendTo(notebook, 'notebook:changed', toOthers(listings, moved), by);
  void saveListing(notebook);
}
/** Each Notebook's save of its listing for the next launch, one after another. */
const treeSaves = new Map<string, Promise<void>>();
/** Saves the listing the index holds now, after any save before it; none while it holds none. */
function saveListing(notebook: string) {
  const next = (treeSaves.get(notebook) ?? Promise.resolve()).then(async () => {
    const tree = indexOf(notebook).held();
    if (tree) await explorerState(support, notebook).saveTree(tree);
  });
  treeSaves.set(
    notebook,
    next.catch(() => {}), // the launch walk corrects a listing not saved
  );
  return next.catch(() => {});
}
ipcMain.handle('item:rename', (event, path: unknown, name: unknown) => {
  const notebook = openNotebook(event);
  if (typeof path !== 'string' || typeof name !== 'string') throw badArguments();
  return acting(event, notebook, async (links) => {
    const { undo, ...done } = await rename(notebook, path, name, links);
    return { moved: [done], undo: async () => [await undo()] };
  });
});
/** The paths of a Selection, as the renderer sent them. */
function pathsOf(paths: unknown) {
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) throw badArguments();
  return paths as string[];
}
ipcMain.handle('item:move', (event, paths: unknown, folder: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  if (typeof folder !== 'string') throw badArguments();
  return acting(event, notebook, (links) => moveAll(notebook, list, folder, links));
});
for (const [channel, archiving] of [
  ['item:archive', true],
  ['item:unarchive', false],
] as const)
  ipcMain.handle(channel, async (event, paths: unknown) => {
    const notebook = openNotebook(event);
    const list = pathsOf(paths);
    const { archiveFolder } = await indexOf(notebook).specials();
    const [from, to] = archiving ? ['', archiveFolder] : [archiveFolder, ''];
    if (!archiving && !list.every((p) => isIn(archiveFolder, p)))
      throw new Error('Not in the Archive');
    return acting(event, notebook, () => batch(list, (p) => mirror(notebook, p, from, to)));
  });
ipcMain.handle('item:trash', async (event, paths: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  const { trashFolder } = await indexOf(notebook).specials();
  if (list.some((p) => isIn(trashFolder, p))) throw new Error('Already in the Trash');
  const now = new Date();
  return acting(event, notebook, (links) => trashAll(notebook, list, trashFolder, now, links.own));
});
ipcMain.handle('item:restore', async (event, paths: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  const { trashFolder } = await indexOf(notebook).specials();
  if (!list.every((p) => isIn(trashFolder, p))) throw new Error('Not in the Trash');
  return acting(event, notebook, (links) => restoreAll(notebook, list, trashFolder, links.own));
});
ipcMain.handle('item:bookmark', (event, paths: unknown) => {
  const notebook = openNotebook(event);
  const list = pathsOf(paths);
  return acting(event, notebook, (links) => bookmarkAll(notebook, list, links.own));
});
ipcMain.handle('explorer:undo', async (event) => {
  const notebook = notebookOf(event);
  return notebook ? own.undo(indexOf(notebook), notebook, event.sender) : null;
});
ipcMain.handle('notebook:choose', (event) => choose(BrowserWindow.fromWebContents(event.sender)!));
ipcMain.handle('notebook:add', async (event, choice: unknown) => {
  const { special, theme, copy } = (choice ?? {}) as Partial<Record<keyof Choice, unknown>>;
  const { notebooks: list } = await notebooks.load();
  if (
    !(Array.isArray(special) && special.length === 3) ||
    specialProblems(special).some(Boolean) ||
    !accepts('theme', theme) ||
    !(copy === null || (typeof copy === 'string' && list.includes(copy)))
  )
    throw new Error('Not a choice Onboarding offers');
  await add(BrowserWindow.fromWebContents(event.sender)!, { special, theme, copy } as Choice);
});
ipcMain.handle('notebook:listed', (event) => {
  const notebook = notebookOf(event);
  return notebook ? listed.list(notebook) : [];
});
ipcMain.on('notebook:look', () => void listed.look());
ipcMain.handle('notebook:switch', async (event, notebook: unknown) => {
  const { notebooks: list } = await notebooks.load();
  if (typeof notebook !== 'string' || !list.includes(notebook)) throw badArguments();
  await pick(notebook, BrowserWindow.fromWebContents(event.sender)!, true);
});
ipcMain.handle('notebook:command', (event, command: unknown) => {
  const window = BrowserWindow.fromWebContents(event.sender)!;
  if (command === 'switch') return notebookList(window, true);
  if (command === 'window') return notebookList(window, false);
  if (command === 'remove') return remove(window);
});
// The bench's look at main's work on every Notebook, once the index of the window's has settled (bench/README.md).
if (process.env.NEURON_BENCH)
  ipcMain.handle('bench:work', async (event): Promise<Work> => {
    const notebook = openNotebook(event);
    await indexes.get(notebook)?.settled();
    const sum = noWork();
    for (const { reads, walks, listings, at } of work.values()) {
      sum.reads += reads;
      sum.walks += walks;
      sum.listings += listings;
      sum.at = Math.max(sum.at, at);
    }
    return sum;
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

/** Keeps that windows show these now, and tells every window, whose Right sidebars list the last shown. */
const showed = (list: string[]) => notebooks.showed(list).then(registryChanged);
const tellListed = () => {
  for (const window of shown.keys()) window.webContents.send('notebook:listed-changed');
};
const listed = listedNotebooks({
  notebooks,
  avatarOf: (notebook) =>
    settingsIn(notebook)
      .then(({ avatar }) => avatar)
      .finally(() => worked(notebook, 'reads')),
  changed: tellListed,
});
/** The registry's Notebooks or their order changed: every window lists them anew, and one new to it is looked at. */
function registryChanged() {
  tellListed();
  void listed.look();
}

async function saveBounds(window: BrowserWindow) {
  const notebook = shown.get(window);
  if (notebook) await explorerState(support, notebook).saveBounds(window.getNormalBounds());
}

/**
 * With NEURON_BENCH, the window takes the mouse events the harness sends and none of the Mac's pointer,
 * which over a window, moving or not, would call a sidebar up or keep it from leaving (bench/README.md).
 * Its presses go to the window below; its moves, which still come, count no clicks, as the harness's do.
 */
function ignorePointer(window: BrowserWindow) {
  window.setIgnoreMouseEvents(true);
  window.webContents.on('before-mouse-event', (event, { type, clickCount }) => {
    if (type === 'mouseEnter' || type === 'mouseLeave' || (type === 'mouseMove' && !clickCount))
      event.preventDefault();
  });
}

async function createWindow(notebook: string | null) {
  const [bounds, backgroundColor] = await Promise.all([
    notebook && explorerState(support, notebook).loadBounds(),
    firstCanvas(notebook, nativeTheme.shouldUseDarkColors),
  ]);
  const window = new BrowserWindow({
    width: 1100,
    height: 750,
    // The Left sidebar and a readable Editor column both need room.
    minWidth: 720,
    minHeight: 400,
    ...bounds,
    // The Notebook's own canvas until its page draws: no white window, and no Carbon before Paper.
    backgroundColor,
    title: notebook ? basename(notebook) : 'Neuron',
    // The traffic lights sit in the app's own 40px Launchbar. The overlay draws nothing on macOS: it tells the page
    // where the lights are, for the icon that shows the Left sidebar and the Tabs below them (src/shared/window.ts).
    titleBarStyle: 'hidden',
    trafficLightPosition: TRAFFIC_LIGHTS,
    titleBarOverlay: true,
    webPreferences: { preload: `${__dirname}/preload.cjs` },
  });
  if (process.env.NEURON_BENCH) ignorePointer(window);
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
  const contents = window.webContents;
  onPageGone(contents, () => void chosen.gone(contents));
  // Closing waits for the page to save everything (spec section 16), asks once if a save failed, then saves the window's bounds.
  let closing = false;
  window.on('close', (event) => {
    event.preventDefault();
    if (closing) return;
    closing = true;
    void saved(window, ['Quitting', 'Quit Anyway']).then(async (close) => {
      closing = false;
      if (!close) return void (quitting = false);
      await chosen.gone(contents); // before the quit, which would not wait for it
      await saveBounds(window).catch(() => {});
      window.destroy();
      // The prevented close cancelled the quit; carry on with it.
      if (quitting) app.quit();
    });
  });
  window.on('closed', () => {
    void chosen.gone(contents);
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

/**
 * Asks on a sheet and gives the button pressed. With NEURON_BENCH, the button named in the file
 * NEURON_BENCH_ANSWER names stands in for the sheet, which no script can press reliably, and
 * `neuron:asked` is printed with the question (bench/README.md).
 */
function ask(
  window: BrowserWindow,
  options: Electron.MessageBoxSyncOptions & { buttons: string[] },
) {
  const answer = process.env.NEURON_BENCH && process.env.NEURON_BENCH_ANSWER;
  if (!answer) return dialog.showMessageBoxSync(window, options);
  console.log(`neuron:asked ${options.message}`);
  return options.buttons.indexOf(readFileSync(answer, 'utf8'));
}

/** Asks the window's page to save everything; resolves false if something could not be saved. */
function flush(window: BrowserWindow) {
  return new Promise<boolean>((done) => {
    window.webContents.ipc.once('app:closed', (_event, ok: unknown) => done(ok === true));
    window.webContents.send('app:closing');
  });
}

/**
 * Saves everything unsaved in the window: Notes, Drawings, Settings and Theme colours. If something
 * could not be saved, asks once whether to go on and lose it (spec section 16).
 */
async function saved(window: BrowserWindow, [doing, anyway]: readonly [string, string]) {
  if (await flush(window)) return true;
  const goOn =
    ask(window, {
      type: 'warning',
      message: 'Some changes could not be saved.',
      detail: `They are still in this window. ${doing} now loses them.`,
      buttons: ['Cancel', anyway],
      defaultId: 0,
      cancelId: 0,
    }) === 1;
  if (!goOn) window.webContents.send('app:stayed');
  return goOn;
}

/** The windows on their way to another Notebook, and which; null for the add step. */
const switching = new Map<BrowserWindow, string | null>();
/** The Notebooks a new window is being made for. */
const opening = new Set<string>();
/**
 * Shows another Notebook (or the add step) in this window; false when a failed save made the user stay,
 * or when it is switching already, as on a second press of a row before the first is done.
 */
async function show(
  window: BrowserWindow,
  notebook: string | null,
  leaving?: readonly [string, string],
) {
  if (switching.has(window)) return false;
  switching.set(window, notebook);
  try {
    return await turnTo(window, notebook, leaving);
  } finally {
    switching.delete(window);
  }
}

/** What `show` does once the window is free to: saves the page, then draws it again with `notebook`. */
async function turnTo(
  window: BrowserWindow,
  notebook: string | null,
  leaving: readonly [string, string] = ['Switching', 'Switch Anyway'],
) {
  if (!(await saved(window, leaving))) return false;
  await chosen.gone(window.webContents);
  await saveBounds(window).catch(() => {}); // the page takes no more changes, so there is no staying now
  shown.set(window, notebook);
  watchShown();
  const [bounds, canvas] = await Promise.all([
    notebook && explorerState(support, notebook).loadBounds(),
    firstCanvas(notebook, nativeTheme.shouldUseDarkColors),
  ]);
  if (bounds) window.setBounds(bounds);
  window.setTitle(notebook ? basename(notebook) : 'Neuron');
  // Before the page is drawn again: the Notebook's own canvas (Carbon's for the add step), never the last one's.
  window.setBackgroundColor(canvas);
  void saveOpen();
  if (notebook) void showed([notebook]);
  window.webContents.reload();
  return true;
}

/** Switch Notebook (in `window`) or Open Notebook in new window (no `window`). */
async function pick(notebook: string, from: BrowserWindow | undefined, replace: boolean) {
  // A Notebook is open in at most one window, one still on its way to it included.
  if (opening.has(notebook)) return;
  const coming = [...switching].find(([, n]) => n === notebook)?.[0];
  if (coming) return coming.focus();
  const open = [...shown].find(([, n]) => n === notebook)?.[0];
  if (open) {
    if (open.isMinimized()) open.restore();
    open.focus();
    return showed([notebook]);
  }
  if (!existsSync(notebook)) return missing(notebook, from, replace);
  if (replace && from) await show(from, notebook);
  else {
    opening.add(notebook);
    await createWindow(notebook).finally(() => opening.delete(notebook));
    await showed([notebook]);
  }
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
  if (response === 1) return notebooks.remove(notebook).then(registryChanged);
  if (response !== 0) return;
  const folder = await chooseFolder(from, 'Locate');
  if (!folder) return;
  closeIndex(notebook);
  await notebooks.locate(notebook, folder);
  registryChanged();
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

/**
 * The files picked in the Mac's Open dialog; undefined when cancelled. With NEURON_BENCH, the paths
 * listed in the file NEURON_BENCH_CHOOSE names stand in for the dialog, which no script can answer
 * reliably (bench/README.md).
 */
async function chooseFiles(from: BrowserWindow): Promise<string[] | undefined> {
  if (process.env.NEURON_BENCH && process.env.NEURON_BENCH_CHOOSE)
    return JSON.parse(await readFile(process.env.NEURON_BENCH_CHOOSE, 'utf8')) as string[];
  const { canceled, filePaths } = await dialog.showOpenDialog(from, {
    buttonLabel: 'Attach',
    properties: ['openFile', 'multiSelections'],
  });
  return canceled ? undefined : filePaths;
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

/** Onboarding's last step: writes the choice into the surveyed folder, registers it and opens it. */
async function add(window: BrowserWindow, choice: Choice) {
  const folder = surveyed.get(window);
  if (!folder) throw new Error('No folder chosen');
  surveyed.delete(window);
  await confirm(folder, choice);
  await notebooks.add(folder);
  await pick(folder, window, true);
}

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
  registryChanged();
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

/** Switch Notebook and Open Notebook in new window: the Registered Notebooks, near the Launchbar's right end. */
async function notebookList(window: BrowserWindow, replace: boolean) {
  const menu = Menu.buildFromTemplate(await notebookItems(window, replace));
  menu.popup({ window, x: window.getContentBounds().width - 240, y: 40 });
}

async function openAtLaunch() {
  void listed.look();
  if (arg) {
    const notebook = resolve(arg);
    await notebooks.add(notebook);
    await notebooks.showed([notebook]);
    return createWindow(notebook);
  }
  const { notebooks: list, open } = await notebooks.load();
  const reopen = open.filter((n) => list.includes(n) && existsSync(n));
  if (reopen.length === 0) {
    const first = list.find((n) => existsSync(n));
    if (first) await notebooks.showed([first]);
    return createWindow(first ?? null); // nothing registered: the add-a-Notebook step
  }
  await notebooks.showed(reopen);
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
