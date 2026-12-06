import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi } from '../shared/notebook';

const api: NeuronApi = {
  loadExplorer: () => ipcRenderer.invoke('explorer:load'),
  rescan: () => ipcRenderer.invoke('explorer:rescan'),
  saveUnfolded: (paths) => ipcRenderer.invoke('explorer:save-unfolded', paths),
};

contextBridge.exposeInMainWorld('neuron', api);
