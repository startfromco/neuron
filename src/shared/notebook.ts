export type Note = {
  /** Absolute path of the `.md` file on disk. */
  path: string;
  title: string;
};

/** What the preload exposes to the renderer as `window.neuron`. */
export type NeuronApi = {
  listNotes: () => Promise<Note[]>;
};
