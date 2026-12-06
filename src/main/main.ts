import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { join, resolve } from 'node:path';
import { explorerState } from './explorer-state';
import { readNote, readTree, writeNote } from './notebook';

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
ipcMain.handle('note:write', (_event, path: unknown, text: unknown) => {
  if (!notebook || typeof path !== 'string' || typeof text !== 'string')
    throw new Error('No Notebook open');
  return writeNote(notebook, path, text);
});
ipcMain.once('app:usable', () => {
  if (process.env.NEURON_BENCH)
    console.log(`neuron:usable ${Date.now() - process.getCreationTime()!}`);
});

// Set by Command+Q, so the window's close can carry on into the quit it held up.
let quitting = false;
app.on('before-quit', () => (quitting = true));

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
  // Closing waits for the renderer to save every Note (spec section 16), then asks once if a save failed.
  let saved = false;
  window.on('close', (event) => {
    if (saved) return;
    event.preventDefault();
    window.webContents.send('app:closing');
  });
  window.webContents.ipc.on('app:closed', (_event, ok: unknown) => {
    const quit =
      ok === true ||
      dialog.showMessageBoxSync(window, {
        type: 'warning',
        message: 'Some Notes could not be saved.',
        detail: 'Their latest text is still in their Tabs. Quitting now loses it.',
        buttons: ['Cancel', 'Quit Anyway'],
        defaultId: 0,
        cancelId: 0,
      }) === 1;
    if (!quit) return void (quitting = false);
    saved = true;
    if (quitting) app.quit();
    else window.close();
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
