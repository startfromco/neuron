import { app, BrowserWindow, ipcMain, Menu } from 'electron';
import { join, resolve } from 'node:path';
import { explorerState } from './explorer-state';
import { createNote, readNote, readTree } from './notebook';

// The Notebook is the first app argument: `Neuron.app/Contents/MacOS/Neuron ~/Notes`, or `npm run dev -- ~/Notes`.
const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'));
const notebook = arg ? resolve(arg) : undefined;

const state = notebook && explorerState(join(app.getPath('appData'), 'Neuron'), notebook);

ipcMain.handle('explorer:load', () =>
  state ? state.load() : { tree: null, unfolded: [], tabs: [], selected: null },
);
ipcMain.handle('explorer:rescan', async () => {
  if (!notebook || !state) return null;
  const tree = await readTree(notebook);
  await state.saveTree(tree);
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
ipcMain.handle('note:read', (_event, path: unknown) => {
  if (!notebook || typeof path !== 'string') throw new Error('No Notebook open');
  return readNote(notebook, path);
});
ipcMain.handle('note:create', (_event, title: unknown) => {
  if (!notebook || typeof title !== 'string') throw new Error('No Notebook open');
  return createNote(notebook, title);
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
