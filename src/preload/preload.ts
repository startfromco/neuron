import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi } from '../shared/notebook';

const api: NeuronApi = {
  listNotes: () => ipcRenderer.invoke('notebook:list-notes'),
  usable: () => ipcRenderer.send('app:usable'),
};

contextBridge.exposeInMainWorld('neuron', api);
