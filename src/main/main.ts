import { app, BrowserWindow, ipcMain } from 'electron';
import { resolve } from 'node:path';
import { listNotes } from './notebook';

// The Notebook is the first app argument: `Neuron.app/Contents/MacOS/Neuron ~/Notes`, or `npm run dev -- ~/Notes`.
const arg = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'));
const notebook = arg ? resolve(arg) : undefined;

ipcMain.handle('notebook:list-notes', () => (notebook ? listNotes(notebook) : []));
ipcMain.once('app:usable', () => {
  if (process.env.NEURON_BENCH)
    console.log(`neuron:usable ${Date.now() - process.getCreationTime()!}`);
});

function createWindow() {
  const window = new BrowserWindow({
    width: 900,
    height: 700,
    title: notebook ?? 'Neuron',
    webPreferences: { preload: `${__dirname}/preload.cjs` },
  });
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) void window.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  else void window.loadFile(`${__dirname}/../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`);
}

void app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
