import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import { join, resolve } from 'node:path';
import type { Folder } from '../shared/notebook';
import { explorerState, notebookDir } from './explorer-state';
import { readNote, readTree } from './notebook';
import { searchIndex } from './search';

// The Notebook is the first app argument: `Neuron.app/Contents/MacOS/Neuron ~/Notes`, or `npm run dev -- ~/Notes`.
const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'));
const notebook = arg ? resolve(arg) : undefined;

const support = join(app.getPath('appData'), 'Neuron');
const state = notebook && explorerState(support, notebook);
/**
 * The Notebook's Search index. When Neuron itself writes a Note (save, create, remove), call
 * `search.update(path)` after the write; it reindexes that one Note without holding anything up.
 */
const search = notebook && searchIndex(join(notebookDir(support, notebook), 'search.db'), notebook);

const searchChanged = () => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('search:changed');
};
let syncing: Promise<void> | undefined;
function indexInBackground(tree: Folder) {
  if (!search || syncing) return;
  syncing = search
    .sync(tree, searchChanged)
    .then(() => {
      if (process.env.NEURON_BENCH)
        console.log(`neuron:indexed ${Date.now() - process.getCreationTime()!}`);
    })
    .finally(() => (syncing = undefined));
}

ipcMain.handle('explorer:load', () =>
  state ? state.load() : { tree: null, unfolded: [], tabs: [], selected: null },
);
ipcMain.handle('explorer:rescan', async () => {
  if (!notebook || !state) return null;
  const tree = await readTree(notebook);
  await state.saveTree(tree);
  indexInBackground(tree);
  return tree;
});
ipcMain.handle('explorer:save-unfolded', async (_event, paths: unknown) => {
  if (state && Array.isArray(paths) && paths.every((path) => typeof path === 'string'))
    await state.saveUnfolded(paths);
});
ipcMain.handle('explorer:save-tabs', async (_event, value: unknown) => {
  const { tabs, selected } = (value ?? {}) as { tabs?: unknown; selected?: unknown };
  const strings = Array.isArray(tabs) && tabs.every((path) => typeof path === 'string');
  if (state && strings && (selected === null || typeof selected === 'string'))
    await state.saveTabs({ tabs, selected });
});
ipcMain.handle('search:query', (_event, query: unknown, offset: unknown) =>
  search && typeof query === 'string' && Number.isInteger(offset)
    ? search.search(query, offset as number)
    : { hits: [], indexing: null },
);
ipcMain.handle('note:read', (_event, path: unknown) => {
  if (!notebook || typeof path !== 'string') throw new Error('No Notebook open');
  return readNote(notebook, path);
});
ipcMain.once('app:usable', () => {
  if (process.env.NEURON_BENCH)
    console.log(`neuron:usable ${Date.now() - process.getCreationTime()!}`);
});

function createWindow() {
  const window = new BrowserWindow({
    width: 1100,
    height: 750,
    title: notebook ?? 'Neuron',
    // The traffic lights sit in the app's own 40px top bar.
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: { preload: `${__dirname}/preload.cjs` },
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void window.loadFile(`${__dirname}/../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);
}

void app.whenReady().then(() => {
  // The default menu's File > Close Window takes Command+W, which closes a Tab instead.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
