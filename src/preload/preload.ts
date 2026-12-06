import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi } from '../shared/notebook';

const api: NeuronApi = {
  loadExplorer: () => ipcRenderer.invoke('explorer:load'),
  rescan: () => ipcRenderer.invoke('explorer:rescan'),
  saveUnfolded: (paths) => ipcRenderer.invoke('explorer:save-unfolded', paths),
  saveTabs: (tabs) => ipcRenderer.invoke('explorer:save-tabs', tabs),
  readNote: (path) => ipcRenderer.invoke('note:read', path),
  writeNote: (path, text) => ipcRenderer.invoke('note:write', path, text),
  onClosing: (save) => {
    const listener = async () => ipcRenderer.send('app:closed', await save());
    ipcRenderer.on('app:closing', listener);
    return () => ipcRenderer.off('app:closing', listener);
  },
  usable: () => ipcRenderer.send('app:usable'),
};

contextBridge.exposeInMainWorld('neuron', api);
