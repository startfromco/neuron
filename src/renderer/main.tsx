import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { NeuronApi } from '../shared/notebook';
import { Explorer } from './ExplorerView';
import './theme.css';

declare global {
  interface Window {
    neuron: NeuronApi;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Explorer />
  </StrictMode>,
);
