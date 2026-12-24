import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { NeuronApi } from '../shared/notebook';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AddNotebook, App } from './App';
import './theme.css';

declare global {
  interface Window {
    neuron: NeuronApi;
  }
}

// Nothing is painted until the Notebook's own Theme is read: the window shows its canvas meanwhile
// (main gives it the Theme's), so a light Notebook never opens dark.
void window.neuron.loadExplorer().then((saved) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TooltipProvider>{saved ? <App saved={saved} /> : <AddNotebook />}</TooltipProvider>
    </StrictMode>,
  ),
);
