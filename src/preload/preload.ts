import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi, OutsideChanges } from '../shared/notebook';

// The page's save, run when main closes the window or switches its Notebook; a page with no Notes has nothing to save.
let save = async () => true;
ipcRenderer.on('app:closing', async () => ipcRenderer.send('app:closed', await save()));

const api: NeuronApi = {
  loadExplorer: () => ipcRenderer.invoke('explorer:load'),
  rescan: () => ipcRenderer.invoke('explorer:rescan'),
  saveUnfolded: (paths) => ipcRenderer.invoke('explorer:save-unfolded', paths),
  saveTabs: (tabs) => ipcRenderer.invoke('explorer:save-tabs', tabs),
  readNote: (path) => ipcRenderer.invoke('note:read', path),
  search: (query, offset) => ipcRenderer.invoke('search:query', query, offset),
  onSearchChanged: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('search:changed', handler);
    return () => void ipcRenderer.off('search:changed', handler);
  },
  createNote: (title) => ipcRenderer.invoke('note:create', title),
  writeNote: (path, text) => ipcRenderer.invoke('note:write', path, text),
  writeConflictedCopy: (path, text) => ipcRenderer.invoke('note:conflict', path, text),
  onOutsideChanges: (listener) => {
    const handler = (_event: unknown, changes: OutsideChanges) => listener(changes);
    ipcRenderer.on('notebook:changed', handler);
    return () => void ipcRenderer.off('notebook:changed', handler);
  },
  onClosing: (next) => {
    save = next;
    return () => void (save = async () => true);
  },
  addNotebook: () => ipcRenderer.invoke('notebook:add'),
  notebookMenu: (at) => ipcRenderer.invoke('notebook:menu', at),
  usable: () => ipcRenderer.send('app:usable'),
};

contextBridge.exposeInMainWorld('neuron', api);
