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

/** The Open notes and the selected row, which come back at launch. */
export type Tabs = {
  /** Paths of the Open notes, in Tab order. */
  tabs: string[];
  /** Path of the row selected in the Explorer. */
  selected: string | null;
};

/** What the window remembers per Notebook on this Mac. */
export type ExplorerState = Tabs & {
  /** The Notebook as last read, or null before the first read. */
  tree: Folder | null;
  /** Paths of the unfolded Folders. */
  unfolded: string[];
};

/** What a window opens on: its Notebook's name and remembered state. */
export type Opened = ExplorerState & {
  /** The Notebook's name: its folder's name. */
  name: string;
};

/** Notes and Settings changed outside Neuron, with the Notebook as now read. */
export type OutsideChanges = {
  tree: Folder;
  /** Notes added or changed. */
  changed: string[];
  removed: string[];
  /** Notes renamed or moved: a file with identical contents appeared as the old one disappeared. */
  moved: { from: string; to: string }[];
  /** Settings and Theme files under `.neuron/` that changed. */
  settings: string[];
};

/** What the preload exposes to the renderer as `window.neuron`. */
export type NeuronApi = {
  /** The saved state, at once; no rescan. Null when the window has no Notebook yet. */
  loadExplorer: () => Promise<Opened | null>;
  /** Reads the Notebook afresh and saves it for the next launch. */
  rescan: () => Promise<Folder | null>;
  saveUnfolded: (paths: string[]) => Promise<void>;
  saveTabs: (tabs: Tabs) => Promise<void>;
  /** A Note's text, by its path inside the Notebook. */
  readNote: (path: string) => Promise<string>;
  /** The best 50 Notes for what was typed in Search, from `offset`. */
  search: (query: string, offset: number) => Promise<SearchResults>;
  /** Calls `listener` whenever the index has changed, so open results can be asked for again. */
  onSearchChanged: (listener: () => void) => () => void;
  /** Makes a Note with this Title at the Notebook root and returns its path. */
  createNote: (title: string) => Promise<string>;
  /** Replaces a Note's file with `text` in one step. */
  writeNote: (path: string, text: string) => Promise<void>;
  /** Saves `text` beside the Note as its Conflicted copy and returns the copy's path. */
  writeConflictedCopy: (path: string, text: string) => Promise<string>;
  /** Calls `listener` when Notes or Settings change outside Neuron. Returns a function that stops it. */
  onOutsideChanges: (listener: (changes: OutsideChanges) => void) => () => void;
  /** Runs `save` when the window is about to close or the app to quit; `save` resolves false if a Note could not be saved. Returns a function that stops it. */
  onClosing: (save: () => Promise<boolean>) => () => void;
  /** Asks for a folder and opens it as a Registered Notebook in this window. */
  addNotebook: () => Promise<void>;
  /** Opens the Avatar's menu with its top-left corner at `at`, in window coordinates. */
  notebookMenu: (at: { x: number; y: number }) => Promise<void>;
  /** Tells main the Explorer is on screen; the budget harness times launch to this (bench/README.md). */
  usable: () => void;
};

/** Wrap the matched words in a search hit's `title` and `excerpt`. */
export const MATCH_START = '\u0002';
export const MATCH_END = '\u0003';

export type SearchHit = {
  path: string;
  /** The Title, matched words wrapped in MATCH_START and MATCH_END. */
  title: string;
  /** A few words of the body around the best match, marked the same way. */
  excerpt: string;
};

export type SearchResults = {
  hits: SearchHit[];
  /** How far the background indexing has got, or null when the index is complete. */
  indexing: { done: number; total: number } | null;
};
