import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { NeuronApi, Note } from '../shared/notebook';
import './theme.css';

declare global {
  interface Window {
    neuron: NeuronApi;
  }
}

function NoteList() {
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => {
    void window.neuron.listNotes().then((loaded) => {
      setNotes(loaded);
      // Two frames: the loaded list is painted before the app counts as usable.
      requestAnimationFrame(() => requestAnimationFrame(() => window.neuron.usable()));
    });
  }, []);
  return (
    <ul>
      {notes.map((note) => (
        <li key={note.path}>{note.title}</li>
      ))}
    </ul>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NoteList />
  </StrictMode>,
);
