import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi } from '../shared/notebook';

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
  usable: () => ipcRenderer.send('app:usable'),
};

contextBridge.exposeInMainWorld('neuron', api);
