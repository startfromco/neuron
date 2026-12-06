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

/** What the preload exposes to the renderer as `window.neuron`. */
export type NeuronApi = {
  /** The saved state, at once; no rescan. */
  loadExplorer: () => Promise<ExplorerState>;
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
