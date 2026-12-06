import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { NeuronApi } from '../shared/notebook';
import { STOCK } from '../shared/theme';
import { AddNotebook, App } from './App';
import { paint } from './look';
import './theme.css';

declare global {
  interface Window {
    neuron: NeuronApi;
  }
}

paint(STOCK, 'system'); // until the Notebook's own Theme is read

void window.neuron
  .loadExplorer()
  .then((saved) =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>{saved ? <App saved={saved} /> : <AddNotebook />}</StrictMode>,
    ),
  );
