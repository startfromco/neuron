import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { NeuronApi } from '../shared/notebook';
import { App } from './App';
import './theme.css';

declare global {
  interface Window {
    neuron: NeuronApi;
  }
}

void window.neuron.loadExplorer().then((saved) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App saved={saved} />
    </StrictMode>,
  ),
);
