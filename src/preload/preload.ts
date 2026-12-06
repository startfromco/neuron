import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi } from '../shared/notebook';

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
  writeNote: (path, text) => ipcRenderer.invoke('note:write', path, text),
  createNote: (folder, title, text) => ipcRenderer.invoke('note:create', folder, title, text),
  createFolder: (parent, name) => ipcRenderer.invoke('folder:create', parent, name),
  rename: (path, name) => ipcRenderer.invoke('item:rename', path, name),
  undo: () => ipcRenderer.invoke('explorer:undo'),
  onClosing: (next) => {
    save = next;
    return () => void (save = async () => true);
  },
  addNotebook: () => ipcRenderer.invoke('notebook:add'),
  notebookMenu: (at) => ipcRenderer.invoke('notebook:menu', at),
  usable: () => ipcRenderer.send('app:usable'),
};

contextBridge.exposeInMainWorld('neuron', api);
