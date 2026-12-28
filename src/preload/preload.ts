import { contextBridge, ipcRenderer, webFrame } from 'electron';
import type { Downloading, NeuronApi, OutsideChanges } from '../shared/notebook';
import type { Loaded } from '../shared/settings';
import { lightsFrom, STOCK_LIGHTS, type Lights } from '../shared/window';

// The page's save, run when main closes the window or switches its Notebook; a page with no Notes has nothing to save.
let save = async () => true;
let stayed = () => {};
// Files chosen for a Task while the page saves for the last time are given to it only if the window stays: main
// deletes the copies of a page that goes, so none may reach a Todo after its last save.
let staying: Promise<void> | undefined;
let stay = () => {};
ipcRenderer.on('app:closing', async () => {
  staying ??= new Promise((done) => (stay = done));
  ipcRenderer.send('app:closed', await save());
});
ipcRenderer.on('app:stayed', () => {
  staying = undefined;
  stay();
  stayed();
});

// TypeScript's DOM types have no Window Controls Overlay yet.
type Overlay = { visible: boolean; getTitlebarAreaRect: () => DOMRect };
// The lights from the window controls overlay (main turns it on), kept from the first look at 100% Zoom or less,
// where the overlay's pixels give back their points exactly; the page first looks before it sets its Zoom.
let lights: Lights | undefined;
function trafficLights() {
  const overlay = (navigator as { windowControlsOverlay?: Overlay }).windowControlsOverlay;
  if (!overlay?.visible) return lights ?? STOCK_LIGHTS;
  const zoom = webFrame.getZoomFactor();
  const now = lightsFrom(overlay.getTitlebarAreaRect(), zoom);
  if (zoom <= 1) lights = now;
  return lights ?? now;
}

const api: NeuronApi = {
  loadExplorer: () => ipcRenderer.invoke('explorer:load'),
  rescan: () => ipcRenderer.invoke('explorer:rescan'),
  saveUnfolded: (paths) => ipcRenderer.invoke('explorer:save-unfolded', paths),
  saveTabs: (tabs) => ipcRenderer.invoke('explorer:save-tabs', tabs),
  saveWidth: (width) => ipcRenderer.invoke('explorer:save-width', width),
  readNote: (path) => ipcRenderer.invoke('note:read', path),
  readDrawing: (path) => ipcRenderer.invoke('drawing:read', path),
  createDrawing: (path, text) => ipcRenderer.invoke('drawing:create', path, text),
  writeDrawing: (path, text, expected) => ipcRenderer.invoke('drawing:write', path, text, expected),
  readTodo: (path) => ipcRenderer.invoke('todo:read', path),
  todoAtHand: (path) => ipcRenderer.invoke('todo:read', path, false),
  createTodo: (path, text) => ipcRenderer.invoke('todo:create', path, text),
  writeTodo: (path, text, expected) => ipcRenderer.invoke('todo:write', path, text, expected),
  scheduled: () => ipcRenderer.invoke('todo:scheduled'),
  search: (query, offset, archived) => ipcRenderer.invoke('search:query', query, offset, archived),
  tags: () => ipcRenderer.invoke('search:tags'),
  bookmarks: () => ipcRenderer.invoke('bookmarks:list'),
  onSearchChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('search:changed', handler);
    return () => void ipcRenderer.off('search:changed', handler);
  },
  writeNote: (path, text, expected) => ipcRenderer.invoke('note:write', path, text, expected),
  writeConflictedCopy: (path, text) => ipcRenderer.invoke('note:conflict', path, text),
  onOutsideChanges: (listener) => {
    const handler = (_event: unknown, changes: OutsideChanges) => listener(changes);
    ipcRenderer.on('notebook:changed', handler);
    return () => void ipcRenderer.off('notebook:changed', handler);
  },
  onDownloading: (listener) => {
    const handler = (_event: unknown, now: Downloading | null) => listener(now);
    ipcRenderer.on('notebook:downloading', handler);
    return () => void ipcRenderer.off('notebook:downloading', handler);
  },
  createNote: (folder, title, text) => ipcRenderer.invoke('note:create', folder, title, text),
  createFolder: (parent, name) => ipcRenderer.invoke('folder:create', parent, name),
  rename: (path, name) => ipcRenderer.invoke('item:rename', path, name),
  move: (paths, folder) => ipcRenderer.invoke('item:move', paths, folder),
  archive: (paths) => ipcRenderer.invoke('item:archive', paths),
  unarchive: (paths) => ipcRenderer.invoke('item:unarchive', paths),
  archiveTree: () => ipcRenderer.invoke('archive:read'),
  trash: (paths) => ipcRenderer.invoke('item:trash', paths),
  restore: (paths) => ipcRenderer.invoke('item:restore', paths),
  bookmark: (paths) => ipcRenderer.invoke('item:bookmark', paths),
  trashTree: () => ipcRenderer.invoke('trash:read'),
  attachmentsTree: () => ipcRenderer.invoke('attachments:read'),
  emptyTrash: () => ipcRenderer.invoke('trash:empty'),
  undo: () => ipcRenderer.invoke('explorer:undo'),
  onClosing: (next, onStayed) => {
    save = next;
    stayed = onStayed;
    return () => {
      save = async () => true;
      stayed = () => {};
    };
  },
  chooseFolder: () => ipcRenderer.invoke('notebook:choose'),
  addNotebook: (choice) => ipcRenderer.invoke('notebook:add', choice),
  notebookCommand: (command) => ipcRenderer.invoke('notebook:command', command),
  listedNotebooks: () => ipcRenderer.invoke('notebook:listed'),
  lookAtNotebooks: () => ipcRenderer.send('notebook:look'),
  switchNotebook: (path) => ipcRenderer.invoke('notebook:switch', path),
  onListedNotebooks: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('notebook:listed-changed', handler);
    return () => void ipcRenderer.off('notebook:listed-changed', handler);
  },
  files: () => ipcRenderer.invoke('notebook:files'),
  saveAttachment: (from, name, bytes) => ipcRenderer.invoke('attachment:save', from, name, bytes),
  chooseAttachments: async (from) => {
    const chosen = await ipcRenderer.invoke('attachment:choose', from);
    await staying;
    return chosen;
  },
  settleAttachments: (id, taken) => ipcRenderer.invoke('attachment:settle', id, taken),
  openAttachment: (path) => ipcRenderer.invoke('attachment:open', path),
  reveal: (path) => ipcRenderer.invoke('item:reveal', path),
  openWebAddress: (url) => ipcRenderer.invoke('web:open', url),
  usable: () => ipcRenderer.send('app:usable'),
  benchWork: () => ipcRenderer.invoke('bench:work'),
  paste: () => ipcRenderer.send('edit:paste'),
  update: () => ipcRenderer.invoke('update:get'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  setZoom: (factor) => webFrame.setZoomFactor(factor),
  trafficLights,
  saveSettings: (changes) => ipcRenderer.invoke('settings:save', changes),
  onSettings: (changed) => {
    const listener = (_event: unknown, loaded: Loaded) => changed(loaded);
    ipcRenderer.on('settings:changed', listener);
    return () => void ipcRenderer.off('settings:changed', listener);
  },
  setThemeColour: (edit) => ipcRenderer.invoke('themes:colour', edit),
  saveThemeSample: (builtIn) => ipcRenderer.invoke('themes:sample', builtIn),
  onThemes: (changed) => {
    const listener = (_event: unknown, themes: Record<string, string>) => changed(themes);
    ipcRenderer.on('themes:changed', listener);
    return () => void ipcRenderer.off('themes:changed', listener);
  },
  trimMemory: () => {
    webFrame.clearCache();
  },
};

contextBridge.exposeInMainWorld('neuron', api);
