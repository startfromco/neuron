import { contextBridge, ipcRenderer } from 'electron';
import type { NeuronApi } from '../shared/notebook';

const api: NeuronApi = {
  listNotes: () => ipcRenderer.invoke('notebook:list-notes'),
};

contextBridge.exposeInMainWorld('neuron', api);
