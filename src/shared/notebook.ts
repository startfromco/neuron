import type { FileChanges, ListingChanges, Listings } from './changes';
import type { Loaded, Settings } from './settings';
import type { ThemeEdit } from './themeFile';
import type { ScheduledTodos } from './todo';
import type { Lights } from './window';

/** The extension each kind of file ends with. */
export const EXTENSIONS = { note: '.md', drawing: '.excalidraw', todo: '.todo' } as const;
export type Kind = keyof typeof EXTENSIONS;
/**
 * The one rule for what a file in the Notebook is (spec sections 26 and 27): a Note ends `.md`, a
 * Drawing `.excalidraw`, a Todo `.todo`, anything else is none of them. The special folders are left
 * out by whoever lists files.
 */
export const kindOf = (path: string): Kind | null =>
  path.endsWith('.md')
    ? 'note'
    : path.endsWith('.excalidraw')
      ? 'drawing'
      : path.endsWith('.todo')
        ? 'todo'
        : null;
export const isDrawing = (path: string | null | undefined) => !!path && kindOf(path) === 'drawing';
export const isTodo = (path: string | null | undefined) => !!path && kindOf(path) === 'todo';
/**
 * Whether `path` is a Drawing or a Todo, the two kinds kept as JSON with no Frontmatter: a Link to
 * one carries its extension (ADR 0003), and its `trashed` date is an entry in its file (ADR 0004).
 */
export const isJson = (path: string | null | undefined) => isDrawing(path) || isTodo(path);
/** Whether Search reads `path`: a Note or a Todo, never a Drawing. */
export const isSearched = (path: string | null | undefined) =>
  !!path && (kindOf(path) === 'note' || kindOf(path) === 'todo');
const EXTENSION = /\.(md|excalidraw|todo)$/;
/** A Note's, Drawing's or Todo's Title: its file name without the extension. */
export const titleOf = (path: string) =>
  path.slice(path.lastIndexOf('/') + 1).replace(EXTENSION, '');
/** A Note's Title, or the name of a Folder or any other file (a Drawing or Todo keeps its extension, so moves keep it). */
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
/** The Folder holding `path`; '' at the Notebook root. */
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
/** Whether `path` is inside the Folder `folder`, as a Note in the Archive or the Trash. */
export const isIn = (folder: string, path: string | null | undefined) =>
  !!path?.startsWith(`${folder}/`);
/** A Selection without what is inside a selected Folder: the Folder covers it. */
export const outermost = (paths: readonly string[]) =>
  paths.filter((path) => !paths.some((p) => isIn(p, path)));

export type Note = {
  kind: 'note';
  /** The Note's Title. */
  name: string;
  /** Path of the `.md` file inside the Notebook, `/`-separated. */
  path: string;
  /** The file's modified date on disk, in milliseconds. */
  modified: number;
  /** Online-only: cloud sync has not downloaded it, so the indexes never read it until its download arrives (spec section 16). */
  online?: true;
};

/** An `.excalidraw` file: opens on the Drawing board, never in the Editor. */
export type Drawing = {
  kind: 'drawing';
  /** The Drawing's Title. */
  name: string;
  path: string;
  modified: number;
  /** Online-only, as for a Note. */
  online?: true;
};

/** A `.todo` file: opens in the Task list. */
export type TodoItem = {
  kind: 'todo';
  /** The Todo's Title. */
  name: string;
  path: string;
  modified: number;
  /** Online-only, as for a Note. */
  online?: true;
};

export type Folder = {
  kind: 'folder';
  name: string;
  /** Path inside the Notebook, `/`-separated; `''` for the Notebook itself. */
  path: string;
  /** Folders first, then Notes, both A to Z. */
  children: Item[];
};

/** A Note, Drawing or Todo: what a Folder holds besides Folders. */
export type Leaf = Note | Drawing | TodoItem;
export type Item = Folder | Leaf;

/** The item at `path` in `tree`, found down its Folders alone; undefined when it is not listed. */
export function itemAt(tree: Folder, path: string): Item | undefined {
  let folder = tree;
  for (;;) {
    const at: Item | undefined = folder.children.find(
      (c) => c.path === path || (c.kind === 'folder' && path.startsWith(`${c.path}/`)),
    );
    if (!at || at.path === path || at.kind !== 'folder') return at?.path === path ? at : undefined;
    folder = at;
  }
}

/** Every Note, Drawing and Todo in `folder`, at any depth, in Explorer order. */
export const leavesIn = (folder: Folder): Leaf[] =>
  folder.children.flatMap((item) => (item.kind === 'folder' ? leavesIn(item) : [item]));

/** A Drawing's or Todo's text as its JSON object, or null when it is not one. A byte order mark, which some apps put first and JSON.parse refuses, is passed over. */
export const objectOf = (text: string): Record<string, unknown> | null => {
  try {
    const json: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    return json && typeof json === 'object' && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

/** Spec section 16: a Conflicted copy has the words `conflicted copy` in the filename's trailing brackets. */
export const conflicted = (path: string) =>
  /\([^()]*conflicted copy[^()]*\)\.(md|excalidraw|todo)$/i.test(path);

/** The word that says what a row is beside its Title: a Conflicted copy, or what its icon says to the eye, a Drawing or a Todo. */
export const detailOf = (path: string) =>
  conflicted(path) ? 'conflicted copy' : isDrawing(path) ? 'drawing' : isTodo(path) ? 'todo' : null;

/** The name a Conflicted copy sorts under: its original's, so it sits right after it. */
const original = (item: Item) =>
  item.kind !== 'folder' && conflicted(item.path)
    ? item.name.replace(/\s*\([^()]*\)$/, '')
    : item.name;

/** Explorer order: Folders first, then Notes and Drawings together, both A to Z. */
export const byName = (a: Item, b: Item) =>
  (a.kind === 'folder') === (b.kind === 'folder')
    ? original(a).localeCompare(original(b)) || a.name.localeCompare(b.name)
    : a.kind === 'folder'
      ? -1
      : 1;

/** The online-only Notes and Drawings in a Folder, at any depth. */
export const onlineIn = (folder: Folder): string[] =>
  folder.children.flatMap((item) =>
    item.kind === 'folder' ? onlineIn(item) : item.online ? [item.path] : [],
  );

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
  /** The first Pane's share of the window's width when split, from a quarter to three quarters. */
  width: number;
};

/** What a window opens on: its Notebook's name and remembered state. */
export type Opened = ExplorerState & {
  /** The Notebook's name: its folder's name. */
  name: string;
  /** The Notebook's Settings as its `.neuron/settings.json` holds them. */
  settings: Loaded;
  /** The Notebook's Theme files, `.neuron/themes/<name>.json`, as text by name. */
  themes: Record<string, string>;
};

/** A row of the Right sidebar's Notebooks. */
export type ListedNotebook = {
  path: string;
  /** Its folder's name. */
  name: string;
  /** The name, with the path when another Registered Notebook shares it, as the Switch Notebook menu has it. */
  label: string;
  /** Its Avatar Setting; empty shows the name's first letter. */
  avatar: string;
};

/** What a rename did: the Note or Folder at `from` is at `to`. Move, Archive and Trash reuse it. */
export type Moved = {
  from: string;
  to: string;
  /** The Notes that moved, by their paths before. */
  notes: string[];
  /** The Notes and Drawings Neuron rewrote (Links, Bookmarks, `trashed` dates), by their paths now, with their new text. */
  written: Record<string, string>;
  /** The Notes by their paths now, when a clash renamed some inside a Folder that merged. */
  after?: string[];
  /** Archive, Trash and Restore: the Drawings and Todos that moved, by their paths now. */
  jsons?: string[];
  /** The same Drawings and Todos by their paths before, in the same order. */
  jsonsBefore?: string[];
};
/**
 * Notes changed outside Neuron, and what that changed in the listing. After load the window is
 * sent only this: never the whole listing (spec section 3).
 */
export type OutsideChanges = {
  listing: ListingChanges;
  /** What Neuron's own action in another window of this Notebook changed in the Archive and the Trash. */
  specials?: Pick<Listings, 'archive' | 'trash'>;
  /** Notes added or changed. */
  changed: string[];
  /** Those of `changed` Neuron had before: their text is different now, which the quiet line says. */
  updated?: string[];
  removed: string[];
  /** Notes renamed or moved: a file with identical contents appeared as the old one disappeared. */
  moved: { from: string; to: string }[];
  /** Main could not follow what another window's action changed: the window reads its listings again. */
  reread?: true;
};
/** How far Neuron has got downloading the Notebook's online-only files (spec section 16). */
export type Downloading = { done: number; total: number };
export type Files = { root: string; files: string[] };

/**
 * What one of Neuron's own actions (spec section 3) did, as main answers it: what moved, what that
 * changed in the listings, and, when it stopped part-way, why. The window reads no listing after it.
 */
export type Done = {
  moved: Moved[];
  listings: Listings;
  error?: string;
  /** The Todos a Bookmark passed over, whose files Neuron cannot change. */
  skipped?: string[];
  /** Main could not follow what the action changed: the window reads its listings again instead. */
  reread?: true;
};
/** A new Note, Drawing or Folder Neuron made at `path`, and what that changed in the listings. */
export type Made = { path: string; listings: Listings };

/** What Onboarding found in the chosen folder. */
export type Survey = {
  folder: string;
  notes: number;
  /** The folders at its root, each with the Notes it holds at any depth, so step 2 can say what a name points at. */
  notesInFolder: Record<string, number>;
  /** Some files are online-only, so Onboarding says Neuron will download them. */
  onlineOnly: boolean;
  /** The Special folders it will use: Attachments, the Archive and the Trash, from the folder's own Settings or the defaults. */
  special: [attachment: string, archive: string, trash: string];
  /** The folder's own Theme, when it was a Notebook on another Mac; Carbon otherwise. */
  theme: Settings['theme'];
  /** The folder's own Vibrant colours Setting: Onboarding never asks, but step 2 shows it. */
  vibrantColours: Settings['vibrantColours'];
  /** That Theme's file, as text, when it is one of the folder's Theme files and not a built-in Theme: what step 2 shows the window in. */
  themeFile?: string;
  /** The Registered Notebooks whose Settings can be copied, with their menu names and the Special folder names and look that copying prefills. */
  notebooks: ({ path: string; label: string } & Pick<
    Survey,
    'special' | 'theme' | 'vibrantColours' | 'themeFile'
  >)[];
};

/** What Onboarding writes: the Special folder names, the Theme, and the Registered Notebook whose Settings to copy, if any. */
export type Choice = {
  special: Survey['special'];
  theme: Settings['theme'];
  copy: string | null;
};

/** The work main did on a Notebook since launch, as the bench counts it (NEURON_BENCH only). */
export type Work = {
  /** Files read by the Notebook index, and settings files read for the Right sidebar’s Notebooks. */
  reads: number;
  /** Walks of the Notebook or one of its Folders by the index. */
  walks: number;
  /** Listings sent to a window: a rescan's answer, an outside change, or a read of the Archive, the Trash or the Attachments. */
  listings: number;
  /** When the last of these was done, in ms since the epoch; 0 for none. */
  at: number;
};

/** A newer version of Neuron, and the brew command that updates the one running. */
export type Update = { version: string; command: string };

/** What the preload exposes to the renderer as `window.neuron`. */
export type NeuronApi = {
  /** The saved state, at once; no rescan. Null when the window has no Notebook yet. */
  loadExplorer: () => Promise<Opened | null>;
  /** Reads the Notebook afresh and saves it for the next launch. */
  rescan: () => Promise<Folder | null>;
  saveUnfolded: (paths: string[]) => Promise<void>;
  saveTabs: (tabs: Tabs) => Promise<void>;
  /** Remembers the split width for this Notebook on this Mac. */
  saveWidth: (width: number) => Promise<void>;
  /** A Note's text, by its path inside the Notebook. One that cloud sync made online-only comes from the copy Neuron keeps. */
  readNote: (path: string) => Promise<string>;
  /** A Drawing's JSON text, by its path inside the Notebook. Only reads: opening never rewrites it. */
  readDrawing: (path: string) => Promise<string>;
  /**
   * Makes a Drawing at `path`: a blank one, refused when the name is taken (a Broken link's, the Row
   * menu's); or with `text`, the first write of a New Drawing, which takes the next number when the name is taken.
   */
  createDrawing: (path: string, text?: string) => Promise<Made>;
  /** Replaces a Drawing's file with `text` in one step; with `expected`, a `textHash`, as `writeNote` does. */
  writeDrawing: (path: string, text: string, expected?: string) => Promise<number | false>;
  /** A Todo's JSON text, by its path inside the Notebook. Only reads: opening never rewrites it. */
  readTodo: (path: string) => Promise<string>;
  /** The text the Todo's file holds, to change it; rejects at once, and has it downloaded, when that is not on this Mac. */
  todoAtHand: (path: string) => Promise<string>;
  /** Makes a Todo at `path`, as `createDrawing` makes a Drawing: an empty one, or with `text` the first write of a New Todo. */
  createTodo: (path: string, text?: string) => Promise<Made>;
  /** Replaces a Todo's file with `text` in one step; with `expected`, a `textHash`, as `writeNote` does. */
  writeTodo: (path: string, text: string, expected?: string) => Promise<number | false>;
  /** The Scheduled tasks of every Todo outside the Archive and the Trash, by path, as the Search index knows them. */
  scheduled: () => Promise<ScheduledTodos>;
  /** The best 50 Notes and Todos for what was typed in Search, from `offset`; with `archived`, those in the Archive. */
  search: (query: string, offset: number, archived?: boolean) => Promise<SearchResults>;
  /** The Notebook's Tags, lower-cased and once each, as the Search index knows them. */
  tags: () => Promise<string[]>;
  /** The bookmarked Notes and Todos by path, as the Search index knows them; it follows `onSearchChanged`. */
  bookmarks: () => Promise<string[]>;
  /** Calls `listener` whenever the index has changed, so open results can be asked for again. */
  onSearchChanged: (listener: () => void) => () => void;
  /**
   * Replaces a Note's file with `text` in one step. With `expected`, the `textHash` of the text last
   * read or written, it writes nothing and resolves false when the file changed on disk since.
   * Otherwise resolves to the time the file changed on disk, for its row in the Explorer.
   */
  writeNote: (path: string, text: string, expected?: string) => Promise<number | false>;
  /** Saves `text` beside the Note or Drawing as its Conflicted copy and returns the copy's path. */
  writeConflictedCopy: (path: string, text: string) => Promise<string>;
  /** Calls `listener` when Notes or Settings change outside Neuron. Returns a function that stops it. */
  onOutsideChanges: (listener: (changes: OutsideChanges) => void) => () => void;
  /** Calls `listener` as Neuron downloads the Notebook's online-only files, and with null once none is left. Returns a function that stops it. */
  onDownloading: (listener: (now: Downloading | null) => void) => () => void;
  /** Writes a new Note in `folder` and returns its path; a Title clash there gets " 2" appended. Never replaces a Note. */
  createNote: (folder: string, title: string, text: string) => Promise<Made>;
  /** Makes a new Folder in `parent` and returns its path; a clash gets " 2" appended. */
  createFolder: (parent: string, name: string) => Promise<Made>;
  /** Renames a Note or Folder in its Folder and rewrites every Link to it; a clash gets " 2" appended. */
  rename: (path: string, name: string) => Promise<Done>;
  /** Moves Notes and Folders into `folder` ('' is the Notebook root), all or none, and rewrites the Links they change; anything inside a moving Folder goes with it, and a clash gets " 2" appended. */
  move: (paths: string[], folder: string) => Promise<Done>;
  /** Moves Notes and Folders to the same place in the Archive, all or none; a clash gets " 2" appended, Links are left alone. */
  archive: (paths: string[]) => Promise<Done>;
  /** Moves Notes and Folders from the Archive back to their place, all or none, making their Folders again if they have gone. */
  unarchive: (paths: string[]) => Promise<Done>;
  /** The Archive folder as read now, or null when it does not exist. */
  archiveTree: () => Promise<Folder | null>;
  /** Moves Notes and Folders to the same place in the Trash, all or none, dating their Notes `trashed`. */
  trash: (paths: string[]) => Promise<Done>;
  /** Moves Notes and Folders from the Trash back to their place, all or none, without their `trashed` dates. */
  restore: (paths: string[]) => Promise<Done>;
  /** Bookmarks the Notes in a Selection of several (Folders cover theirs, Drawings are skipped), or removes their Bookmarks when all are; each Note comes back as a move to itself with its new text. */
  bookmark: (paths: string[]) => Promise<Done>;
  /** The trash folder as read after the launch review, or null when it does not exist. */
  trashTree: () => Promise<Folder | null>;
  /** The attachment folder's files as Note-shaped rows named with their extension, or null when there is none. */
  attachmentsTree: () => Promise<Folder | null>;
  /** Asks once, then sends the whole Trash to the macOS Trash; true when it did. */
  emptyTrash: () => Promise<boolean>;
  /** Undoes the last rename, move, archive or trash, a whole batch at once; null when there is nothing to undo. */
  undo: () => Promise<Done | null>;
  /** Runs `save` when the window is about to close or the app to quit; `save` resolves false if something could not be saved, and `stayed` runs if the window then stays. Returns a function that stops it. */
  onClosing: (save: () => Promise<boolean>, stayed: () => void) => () => void;
  /** Onboarding's first step: asks for a folder and surveys it, or null when cancelled or the folder is already Registered (it then opens). Writes nothing. */
  chooseFolder: () => Promise<Survey | null>;
  /** Onboarding's last step: writes the choice into the chosen folder, registers it and opens it in this window. */
  addNotebook: (choice: Choice) => Promise<void>;
  /** Switch Notebook and Open Notebook in new window list the Registered Notebooks; Remove Notebook asks, then forgets this one. */
  notebookCommand: (command: 'switch' | 'window' | 'remove') => Promise<void>;
  /** The Right sidebar's Notebooks: this window's, then the two shown last before it whose folders are there. */
  listedNotebooks: () => Promise<ListedNotebook[]>;
  /** Has main look at the folders and Avatars of those rows again; `onListedNotebooks` tells what changed. */
  lookAtNotebooks: () => void;
  /** What picking the Registered Notebook at `path` in the Switch Notebook menu does. */
  switchNotebook: (path: string) => Promise<void>;
  /** Runs `listener` when `listedNotebooks` may answer something new. Returns a function that stops it. */
  onListedNotebooks: (listener: () => void) => () => void;
  /** The Notebook folder and every file in it that is not a Note (Attachments), by path. */
  files: () => Promise<Files | null>;
  /** Saves a pasted or dropped file into the attachment folder, for the Note at `from`: its path, and what that changed among the files. */
  saveAttachment: (
    from: string,
    name: string,
    bytes: Uint8Array,
  ) => Promise<{ path: string; files: FileChanges }>;
  /** Asks for files and makes them Attachments for a Task of the Todo at `from`: their names, those of the files that could not be, and what that changed among the files. Null when cancelled. `settleAttachments` is told what became of choice `id`. */
  chooseAttachments: (
    from: string,
  ) => Promise<{ id: number; names: string[]; failed: string[]; files: FileChanges } | null>;
  /** Says whether a Task took the files of choice `id`. When none did, or the page goes before it says, the copies made of them are deleted; the originals stay. Resolves to what that changed among the files, if anything. */
  settleAttachments: (id: number, taken: boolean) => Promise<FileChanges | undefined>;
  /** Opens a PDF in Preview, by its path inside the Notebook. */
  openAttachment: (path: string) => Promise<void>;
  /** Shows a file or Folder in Finder, selected; a path outside the Notebook is refused. */
  reveal: (path: string) => Promise<void>;
  /** Opens an http, https or mailto address in the Mac's default browser or mail app; main refuses any other. */
  openWebAddress: (url: string) => Promise<void>;
  /** Tells main the Explorer is on screen; the budget harness times launch to this (bench/README.md). */
  usable: () => void;
  /** With NEURON_BENCH, the work main did on this window's Notebook, once its index has settled (bench/README.md). */
  benchWork: () => Promise<Work>;
  /** Pastes into the focused field as the Edit menu does, images included (the page itself may not). */
  paste: () => void;
  /** The update the launch check found, once it has run; null when there is none or the check failed. */
  update: () => Promise<Update | null>;
  /** Checks GitHub for a newer version again, as `update` reports it. */
  checkForUpdates: () => Promise<Update | null>;
  /** Draws the whole window at `factor` times its size (1 is 100%). */
  setZoom: (factor: number) => void;
  /** Where the traffic lights are, in points, as measured at 100% Zoom or less, so the Zoom never moves them (src/shared/window.ts). */
  trafficLights: () => Lights;
  /** Writes these Settings into `.neuron/settings.json`, keeping its other keys; refuses a file that is not valid JSON or is from a newer Neuron. */
  saveSettings: (changes: Partial<Settings>) => Promise<Loaded>;
  /** Runs `changed` each time the settings file is saved, by Neuron or by hand. Returns a function that stops it. */
  onSettings: (changed: (loaded: Loaded) => void) => () => void;
  /** Changes one colour of a Theme file that is there, keeping the rest of it, and answers with every Theme file. */
  setThemeColour: (edit: ThemeEdit) => Promise<Record<string, string>>;
  /** Asks where to save the built-in Theme `builtIn` as a Theme file to edit, and saves it there; nothing when cancelled. */
  saveThemeSample: (builtIn: string) => Promise<void>;
  /** Runs `changed` with every Theme file each time one is added, saved or removed. Returns a function that stops it. */
  onThemes: (changed: (themes: Record<string, string>) => void) => () => void;
  /** Reclaims renderer caches and unreferenced memory once idle after large Note evictions. */
  trimMemory: () => void;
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
  /** How many Notes in the Archive match, counted with the first page; their hits come on request. */
  archived: number;
};

/** Excalidraw's empty file, as it writes one (spec section 26). */
export const BLANK_DRAWING = `${JSON.stringify(
  {
    type: 'excalidraw',
    version: 2,
    source: 'neuron',
    elements: [],
    appState: { gridSize: 20, gridStep: 5, gridModeEnabled: false, viewBackgroundColor: '#ffffff' },
    files: {},
  },
  null,
  2,
)}\n`;
