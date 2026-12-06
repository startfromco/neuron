export type Note = {
  kind: 'note';
  /** The Note's Title. */
  name: string;
  /** Path of the `.md` file inside the Notebook, `/`-separated. */
  path: string;
  /** The file's modified date on disk, in milliseconds. */
  modified: number;
};

export type Folder = {
  kind: 'folder';
  name: string;
  /** Path inside the Notebook, `/`-separated; `''` for the Notebook itself. */
  path: string;
  /** Folders first, then Notes, both A to Z. */
  children: Item[];
};

export type Item = Folder | Note;

/** What the Explorer remembers per Notebook on this Mac. */
export type ExplorerState = {
  /** The Notebook as last read, or null before the first read. */
  tree: Folder | null;
  /** Paths of the unfolded Folders. */
  unfolded: string[];
};

/** What the preload exposes to the renderer as `window.neuron`. */
export type NeuronApi = {
  /** The saved state, at once; no rescan. */
  loadExplorer: () => Promise<ExplorerState>;
  /** Reads the Notebook afresh and saves it for the next launch. */
  rescan: () => Promise<Folder | null>;
  saveUnfolded: (paths: string[]) => Promise<void>;
  /** Tells main the Explorer is on screen; the budget harness times launch to this (bench/README.md). */
  usable: () => void;
};
