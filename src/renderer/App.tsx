import { Text, Transaction, type EditorState, type TransactionSpec } from '@codemirror/state';
import { Folder as FolderIcon, X } from 'lucide-react';
import { useFormatForAria, useFormatForDisplay, useHotkeys } from '@tanstack/react-hotkeys';
import {
  createElement,
  createRef,
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { flushSync } from 'react-dom';
import { brokenPath, movedPath } from '../shared/links';
import {
  applyAttachments,
  applyChanges,
  applyFiles,
  moveFiles,
  applySpecial,
  type FileChanges,
  type ListingChanges,
  type Listings,
} from '../shared/changes';
import {
  BLANK_DRAWING,
  conflicted as isConflicted,
  detailOf,
  EXTENSIONS,
  isDrawing,
  isIn,
  isJson,
  isTodo,
  itemAt,
  kindOf,
  parentOf,
  titleOf,
  type Done,
  type Downloading,
  type Files,
  type Folder,
  type Made,
  type Opened,
} from '../shared/notebook';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Separator } from '@/components/ui/separator';
import { Toggle } from '@/components/ui/toggle';
import { autosave } from './autosave';
import { dropIndex, moveIcon } from './launchbar';
import {
  commands as defaults,
  iconOf,
  rebind,
  several as severalIn,
  type Command,
  type Copied,
  type Context,
  paletteName,
  type OpenTaskList,
  type OpenNote,
} from './commands';
import { Editor, warm, type Jump } from './Editor';
import { TaskList } from './TaskList';
import { TaskPeek } from './TaskPeek';
import { fileOf, openTodos } from './todos';
import { BLANK_TODO, readTodo, setBookmark, writeTodo } from '../shared/todo';
import {
  itemCount,
  placeOf,
  rowMenu,
  selectionNotes,
  titled,
  untitled,
  type Draft,
} from './explorer';
import type { Menu } from './RowMenu';
import { fileIcon } from './rowIcon';
import { Item, ItemDescription } from '@/components/ui/item';
import { column, empty, Explorer } from './ExplorerView';
import { Bookmarks } from './BookmarksView';
import {
  commandHold,
  HOLD,
  isDrag,
  PANES_MIN,
  LEFT_SIDEBAR_CHROME,
  widthAfterDrag,
  widthToSave,
} from './leftSidebar';
import { isBookmarked, toggleBookmark } from '../shared/frontmatter';
import { textHash } from '../shared/hash';
import { findQuery } from '../shared/search-query';
import {
  DEFAULTS,
  family,
  FONT_SIZE,
  specialsDiffer,
  zoomed,
  type Loaded,
  type Settings,
} from '../shared/settings';
import { STOCK, themeChoices, themeOf, type Theme } from '../shared/theme';
import type { Lights } from '../shared/window';
import type { Followed } from './links';
import { bodyStart } from './livePreview';
import { schemeOf, useLook } from './look';
import { ThemesView } from './ThemesView';
import { leaveField } from './fieldKeys';
import { lastSaves } from './lastSaves';
import { savesOut } from './savesOut';
import { themeEdits } from './themeEdits';
import {
  drawingOf,
  overCap,
  panesOf,
  reducePanes,
  restore,
  type Action,
  type Navigation,
  type View,
} from './navigation';
import { created } from './note';
import { embedsIn, setEmbeds } from './livePreview';
import { diskChanged, leftJsonChanged, updatedNotice } from './outside';
import { Onboarding } from './OnboardingView';
import { foldersOf } from './palette';
import { modifiedOf, useListing, wholeReads } from './listing';
import { settingsRequests } from './settingsRequests';
import { Palette } from './PaletteView';
import { Search } from './SearchView';
import { Peek } from './peek';
import { findIn, setSearch } from './searchInNote';
import { SettingsView } from './SettingsView';
import { Tip } from './Tip';
import { HOVER } from './Toolbar';

/** Why main refused, from the error an `invoke` rejects with. */
const whyNot = (e: unknown) =>
  e instanceof Error ? e.message.replace(/^.*Error: /, '') : 'something went wrong';

/** Excalidraw loads with the first Drawing, never at launch. */
const DrawingBoard = lazy(() => import('./DrawingBoard'));

const SAVE_PAUSE = 300;
const QUIET = 5000;
/** Whether the Editor's first draw has been paid for ahead of the first open. */
let warmed = false;
/** Downloads at once that the quiet line counts: a Notebook just added, not a file or two fetched again. */
const MANY_DOWNLOADS = 10;

/** `doc` changed to `text` as one change around what they share, so the cursor stays put. */
function change(doc: Text, text: string) {
  const was = doc.toString();
  let from = 0;
  while (from < was.length && was[from] === text[from]) from++;
  let end = 0;
  while (
    end < was.length - from &&
    end < text.length - from &&
    was.at(-1 - end) === text.at(-1 - end)
  )
    end++;
  return { from, to: was.length - end, insert: text.slice(from, text.length - end) };
}
// Not undoable in the Editor: Command+Z in the Explorer takes it back.
const quietly = { annotations: Transaction.addToHistory.of(false), filter: false };

const NOTHING_UNFOLDED = { unfolded: [] };
const ignore = () => {};
/** A Note's Title or a Folder's name. */
/** The Setting "Switch theme" chooses in the palette. */
type Look = 'theme';

// Left sidebar and Launchbar clicks leave focus in the Pane.
const keepFocus = (e: MouseEvent) => e.preventDefault();

// Every icon is Lucide's, at one size and weight.
const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;
/**
 * The Left sidebar icon's place, in points, as a fourth traffic light: its drawing (1.5px into the 16px icon, in the middle
 * of the 28px button) starts 9 points past the green light, the lights' own gap, and its middle is level with theirs.
 */
const pinPlace = (lights: Lights) => ({ left: lights.right + 9 - 7.5, top: lights.middle - 14 });
/**
 * The Launchbar's room, in the page's pixels: its icons stay centred, 16px apart, and close up in a
 * window too narrow for that, so they never run under the Left sidebar icon or the Avatar. The
 * Notebook's name takes what is left beside them, and goes when that is under 40px.
 */
const launchbarRoom = (icons: number, lights: Lights, zoom: number) => {
  const side = ((pinPlace(lights).left + 28) * 100) / zoom;
  const group = icons * 40 + 1; // 40px buttons and the divider, without the gaps between them
  const name = `(100vw - ${group}px - ${icons} * var(--launchbar-gap)) / 2 - 52px`; // the Avatar, its margin and 8px each side
  return {
    '--launchbar-gap': `clamp(0px, (100vw - ${2 * side + group}px) / ${icons}, 16px)`,
    '--launchbar-name': `clamp(0px, (${name} - 40px) * 999, min(160px, ${name}))`,
  } as CSSProperties;
};
/** The Left sidebar's top padding, in the page's pixels: its content starts 4 points below the lights, or 40px
 * down. */
const sidebarTop = (lights: Lights, zoom: number) =>
  // Less the panel's 4px inset and 1px border.
  Math.max(40, ((lights.bottom + 4) * 100) / zoom - 5);
// A Launchbar icon, ink with a bar over it while its View is on; the window cannot be dragged by it.
const BAR =
  'relative text-graphite [-webkit-app-region:no-drag] aria-pressed:bg-transparent aria-pressed:after:absolute aria-pressed:after:inset-x-3 aria-pressed:after:-top-1 aria-pressed:after:h-0.5 aria-pressed:after:rounded-full aria-pressed:after:bg-lit';
// `save-notice` stays as the bench's hook. A quiet line on the window's own colour, so the Note under it never shows through the words.
const NOTICE =
  'save-notice pointer-events-auto box-border max-w-full rounded-row bg-paper px-2 py-0.5 text-center text-label text-error-ink [overflow-wrap:anywhere]';
// The Left sidebar's bottom rows: the special folders' Views.
const PLACES = [
  ['attachments', 'Attachments', iconOf('Show Attachments')],
  ['archive', 'Archive', iconOf('Show Archive')],
  ['trash', 'Trash', iconOf('Show Trash')],
] as const;

type Live = { path: string } & OpenNote;
const showingIn = (p: { tabs: string[]; active: number | null }) =>
  p.active === null ? null : p.tabs[p.active]!;
// A whole read of the Notebook, the Archive, the Trash, the Attachments or the other files that a
// change overtook brings that change along, so the old listing never comes back.
const wholeRead = wholeReads(
  () => window.neuron.rescan(),
  (tree, changes: ListingChanges) => tree && applyChanges(tree, changes),
);
const rescan = () => wholeRead.read();
const archiveRead = wholeReads(() => window.neuron.archiveTree(), applySpecial);
const trashRead = wholeReads(() => window.neuron.trashTree(), applySpecial);
const attachmentsRead = wholeReads(() => window.neuron.attachmentsTree(), applyAttachments);
const filesRead = wholeReads(
  () => window.neuron.files(),
  (files, change: (files: Files) => Files) => files && change(files),
);
/** Changes to the Notebook, the Archive and the Trash the window applied: reads out now walked before them. */
const heard = ({ notebook, archive, trash }: Listings) => {
  wholeRead.heard(notebook);
  archiveRead.heard(archive);
  trashRead.heard(trash);
};
const clampWidth = (w: number) => Math.min(0.75, Math.max(0.25, w));
/** Follows a drag begun on `e`'s element, the pointer held to it: `move` hears each move, `end` the release. */
function trackDrag(
  e: PointerEvent<HTMLElement>,
  move: (ev: globalThis.PointerEvent) => void,
  end: () => void,
) {
  e.preventDefault();
  const strip = e.currentTarget;
  strip.setPointerCapture(e.pointerId);
  strip.addEventListener('pointermove', move);
  strip.addEventListener(
    'lostpointercapture',
    () => {
      strip.removeEventListener('pointermove', move);
      end();
    },
    { once: true },
  );
}

/** The Commands that, run from the Explorer's Row menu, first show a row to name, and what that row makes. */
const DRAFTED: Record<string, Draft['kind']> = {
  'New Note': 'note',
  'New Drawing': 'drawing',
  'New Todo': 'todo',
};
/** The two kinds of Launchbar icon, as the Settings that hold their order. */
type IconKind = 'viewIcons' | 'actionIcons';
/** The divider's flex `order`: the View icons take the places before it, the Action icons those after. */
const DIVIDER = 100;

/** The window: Launchbar, Left sidebar, and one or two Panes, each with the Explorer, the Editor on top of it and Search on top of either. */
/** The Folder New Folder, New Note from the Explorer header, and both kinds from the Row menu, start in: the selection's, or the Note showing's (spec section 13). */
function newPlace(tree: Folder, nav: Navigation) {
  return placeOf(tree, nav.selected, nav.active === null ? null : nav.tabs[nav.active]!);
}

export function App({ saved }: { saved: Opened }) {
  const [split, dispatch] = useReducer(reducePanes, saved, (s) =>
    panesOf(restore(s.tabs, s.selected)),
  );
  /** The focused Pane's navigation: Commands, the Launchbar and the Tab list act on it. */
  const nav = split.panes[split.focus]!;
  const [states] = useState(() => new Map<string, EditorState>());
  // ⌘ held alone shows every Shortcut hint.
  const [held, setHeld] = useState(false);
  // While a Row menu is open the hold shows that menu's Shortcuts only, and other Shortcuts do nothing.
  const [menuOpen, setMenuOpen] = useState(false);
  /** The hold shows the hints of the Launchbar and the Tabs: ⌘ held, with no Row menu open. */
  const hinting = held && !menuOpen;
  const holdRef = useRef<ReturnType<typeof commandHold>>(undefined);
  const onMenuOpenChange = useCallback((open: boolean) => {
    setMenuOpen(open);
    // Closing calls the hold off, so no hint shows under a ⌘ still down.
    if (!open) holdRef.current?.off();
  }, []);
  // Hidden, the Left sidebar floats in while the pointer is at the left edge or over it.
  const [hover, setHover] = useState(false);
  /** The Left sidebar's width while its edge is dragged; it stays shown until the drag ends, then the Setting takes over. */
  const [draggingWidth, setDraggingWidth] = useState<number | null>(null);
  const latestDrag = useRef(0);
  /** A Launchbar icon pressed: its kind, its name and the place it would drop at, from the press to its release. */
  const [iconDrag, setIconDrag] = useState<{
    kind: IconKind;
    name: string;
    to: number;
    /** The order it moves within, as it stood at the pointer's last move. */
    order: string[];
    /** The icons' DOM order at the press, kept while it is held, so its release still lands on the icon pressed. */
    dom: string[];
    moved: boolean;
  } | null>(null);
  /** Shows the Launchbar again when an icon's save is answered, since a refused one changes no other state. */
  const [, iconSaved] = useReducer((n: number) => n + 1, 0);
  /** Whether the last press on a Launchbar icon dragged it: then its release's click, even after Escape, runs nothing. */
  const dragMoved = useRef(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const hold = commandHold(setHeld);
    holdRef.current = hold;
    const events = ['keydown', 'keyup', 'mousedown', 'blur'] as const;
    // Capture, so a key the Editor handles still counts.
    for (const e of events) window.addEventListener(e, hold[e] as EventListener, true);
    return () => {
      hold.off();
      for (const e of events) window.removeEventListener(e, hold[e] as EventListener, true);
    };
  }, []);
  const showing = showingIn(nav);
  const drawing = drawingOf(split);
  /** A Todo shows in the focused Pane. */
  const onTodo = isTodo(showing);
  const [failed, setFailed] = useState(false);
  /** Takes a Note whose file changed on disk to the conflict path; set by the outside-changes effect. */
  const [changedOnDisk] = useState(() => new Set<(path: string) => void>());
  /** What the Notebook and its Special folders hold, and everything the Views derive from that. */
  const [listing, changeListing] = useListing(saved.tree);
  /** New Notes and Drawings not yet on disk, and those being written. */
  const [unwritten] = useState(() => new Set<string>());
  const [writing] = useState(() => new Map<string, Promise<void>>());
  /** Where a new Drawing was written, when its name was taken by then. */
  const [landed] = useState(() => new Map<string, string>());
  /** Writes a new Drawing's or Todo's file for the first time and gives its path. */
  const writeNew = useRef<(from: string, text: string) => Promise<string>>(undefined);
  // oxlint-disable-next-line react/refs -- a save runs from an event or a timer, never while rendering
  const [saver] = useState(() =>
    autosave(
      async (path, text, expected) => {
        // A Drawing and a Todo are both JSON Neuron writes whole, and are made by their first write.
        const writeJson = isTodo(path) ? window.neuron.writeTodo : window.neuron.writeDrawing;
        // Here, in the saver's own turn: no other write of the Drawing can come before its file is made.
        if (isJson(path) && unwritten.has(path)) return writeNew.current!(path, text);
        // Drawn before the board heard its file landed at another name: that change belongs there too.
        const at = expected === undefined && isDrawing(path) ? landed.get(path) : undefined;
        if (at !== undefined) {
          const modified = await window.neuron.writeDrawing(at, text);
          if (modified !== false) changeListing({ type: 'saved', path: at, modified });
          return at;
        }
        const start = performance.now();
        // The text is sent once: main checks the file against the hash of what was last read or written.
        const hash = expected === undefined ? undefined : await textHash(expected);
        const written = isJson(path)
          ? writeJson(path, text, hash)
          : window.neuron.writeNote(path, text, hash);
        // The bench times a save to main's answer by this measure (bench/README.md).
        const modified = await written.finally(() => performance.measure('neuron:save', { start }));
        // Its row shows the new modified time; main answered it, so nothing is read again.
        if (modified !== false) changeListing({ type: 'saved', path, modified });
        return modified !== false;
      },
      setFailed,
      (path) => changedOnDisk.forEach((check) => check(path)),
    ),
  );
  /** A change to an Open todo, as the file to write; set below, where the first change of a New Todo is seen to. */
  const editedTodo = useRef<(path: string, text: string) => void>(undefined);
  /** The Open todos (spec section 27): what each Task list shows, and its undo. */
  // oxlint-disable-next-line react/refs -- a change comes from an event, never while rendering
  const [todos] = useState(() => openTodos((path, text) => editedTodo.current?.(path, text)));
  /** Each Pane's Task list while it shows one, for the Task Commands. */
  const [taskLists] = useState((): RefObject<OpenTaskList | null>[] => [createRef(), createRef()]);
  /** Each Pane's Note and its view; the same Note may show in both. */
  const [lives] = useState((): RefObject<Live | null>[] => [createRef(), createRef()]);
  const liveOf = useCallback(
    (path: string) => lives.find((l) => l.current?.path === path)?.current,
    [lives],
  );
  const [width, setWidth] = useState(saved.width);
  const [conflicted, setConflicted] = useState<string | null>(null);
  const {
    tree,
    archive,
    trash: trashed,
    attachments,
    files,
    bookmarked,
    entries,
    bookmarks: bookmarkList,
    links,
  } = listing;
  const { resolver } = links;
  /** Finds the files a Todo's Attachments name; unknown, not missing, until the Notebook's files are read. */
  const fileFor = (todo: string) => (name: string) =>
    files === null ? undefined : resolver.file(name, todo);
  /** New Folder: the Folder its row shows in. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const latest = useRef({ nav, tree, split });
  useEffect(() => {
    latest.current = { nav, tree, split };
  });
  /** The bookmarked Notes by path, from the Search index, which reads every Note's Frontmatter. */
  useEffect(() => {
    const load = () =>
      void window.neuron.bookmarks().then((paths) => changeListing({ type: 'bookmarks', paths }));
    load();
    return window.neuron.onSearchChanged(load);
  }, [changeListing]);
  const latestResolver = useRef(resolver);
  const [jump, setJump] = useState<Jump | null>(null);
  /** The row whose name is being edited in place. */
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The quiet line at the bottom of the column: what just happened, for five seconds. */
  const [quiet, setQuiet] = useState<{ text: string; undo?: true } | null>(null);
  useEffect(() => {
    if (!quiet) return;
    const timer = setTimeout(() => setQuiet(null), QUIET);
    return () => clearTimeout(timer);
  }, [quiet]);
  /** How far Neuron has got downloading the Notebook's online-only files; null when none is left. */
  const [downloading, setDownloading] = useState<Downloading | null>(null);
  useEffect(() => window.neuron.onDownloading(setDownloading), []);
  /** Puts `text` on the clipboard and says so on the quiet line, or says it could not. */
  const copy = (text: string, what: Copied) =>
    void navigator.clipboard.writeText(text).then(
      () => setQuiet({ text: `Copied ${what}` }),
      (error: unknown) =>
        setQuiet({
          text: `Couldn’t copy the ${what}: ${error instanceof Error ? error.message : error}`,
        }),
    );
  // One rename or undo at a time: Enter then blur would otherwise send the same rename twice.
  const moving = useRef(false);
  /** Search's selected result, shown in the Peek in the other Pane. */
  const [peeked, setPeeked] = useState<string | null>(null);
  const loadFiles = useCallback(
    () =>
      filesRead
        .read()
        .then((files) => files !== undefined && changeListing({ type: 'files', files })),
    [changeListing],
  );
  /** Shows the Attachments Neuron added or deleted, as main answered them, before it returns: the change that names one follows. */
  const onAttached = useCallback(
    (changes: FileChanges) => {
      filesRead.heard((files) => applyFiles(files, changes));
      attachmentsRead.heard(changes);
      flushSync(() => changeListing({ type: 'attached', changes }));
    },
    [changeListing],
  );
  const onRefused = (names: string[]) =>
    setQuiet({ text: `Couldn’t attach ${names.map((name) => `“${name}”`).join(', ')}` });
  useEffect(() => {
    latestResolver.current = resolver;
  });
  /** Open, closed, listing one look Setting's choices, listing every Conflicted copy, or picking a Folder to move a Note or Folder into. */
  const [palette, setPalette] = useState<boolean | Look | 'conflicted' | { move: string[] }>(false);
  // Recently opened Notes, newest first; at launch, the Tabs from the last opened.
  const [recent, setRecent] = useState(() => [...saved.tabs].reverse());
  const [moved, setMoved] = useState<{ from: string; to: string }[] | null>(null);
  // Expand or Collapse all Folders, for the Explorer of one Pane; a fresh object each time it runs.
  const [fold, setFold] = useState<{ pane: number; open: boolean } | null>(null);
  const [loaded, setLoaded] = useState(saved.settings);
  const { settings } = loaded;
  // Showing it ends what the pointer called up, so hiding it, by whatever means, hides the Left sidebar even
  // with the pointer on it or its icon.
  const [wasShown, setWasShown] = useState(settings.pinTabs);
  if (wasShown !== settings.pinTabs) {
    setWasShown(settings.pinTabs);
    setHover(false);
  }
  const overSidebar = {
    onMouseEnter: () => {
      clearTimeout(leaving.current);
      // Shown already: counted then, the pointer would keep it floating once hidden.
      if (!settings.pinTabs) setHover(true);
    },
    onMouseLeave: () => {
      leaving.current = setTimeout(() => setHover(false), HOLD);
    },
    // It never takes focus: not from its heading or the empty space under the Tabs either.
    onMouseDown: keepFocus,
  };
  /** Whether `path` sits in the Archive or the Trash, where Notes and Drawings are read-only. */
  const putAway = (path: string | null) =>
    [settings.archiveFolder, settings.trashFolder].some((f) => isIn(f, path));
  const commands = useMemo(() => rebind(defaults, settings.shortcuts), [settings.shortcuts]);

  // The Theme, with the one being arrowed through in the palette shown in its place.
  const [themes, setThemes] = useState(saved.themes);
  // A colour changed on the Themes screen shows over the files until it is saved.
  const [themeColours] = useState(() =>
    themeEdits(saved.themes, {
      save: window.neuron.setThemeColour,
      show: setThemes,
      refused: (error) => setQuiet({ text: `Couldn’t save the Theme: ${whyNot(error)}` }),
    }),
  );
  useEffect(() => window.neuron.onThemes(themeColours.loaded), [themeColours]);
  const inThemes = split.panes.some((p) => p.settings === 'themes');
  useEffect(() => {
    if (!inThemes) void themeColours.flush(); // the last colour is saved as the Themes screen closes
  }, [inThemes, themeColours]);
  const [preview, setPreview] = useState<Partial<Pick<Settings, Look>>>({});
  const look = { ...settings, ...preview };
  const { theme } = useMemo(() => themeOf(look.theme, themes), [look.theme, themes]);
  // What Settings says is of the Theme it names, never of one being arrowed through.
  const themeRead = useMemo(() => themeOf(settings.theme, themes), [settings.theme, themes]);
  // Onboarding's second step shows its Theme on the whole window until the overlay closes.
  const [onboardingTheme, setOnboardingTheme] = useState<Theme | null>(null);
  const scheme = useLook(onboardingTheme ?? theme);
  const choices: Record<Look, { label: string; value: string }[]> = {
    theme: themeChoices(Object.keys(themes)),
  };
  // Esc, or any other way out, puts back the old choice.
  const closePalette = () => {
    setPalette(false);
    setPreview({});
  };

  useEffect(() => window.neuron.onOpenSettings(() => dispatch({ type: 'settings' })), []);
  const [onboarding, addNotebook, stopOnboarding] = useOnboarding();
  // The launch check's answer, once main has it; a failed or offline check leaves it null.
  const [update, setUpdate] = useState<string | null>(null);
  useEffect(() => void window.neuron.update().then(setUpdate), []);

  const refresh = useCallback(async () => {
    const [next, archived, inTrash, files] = await Promise.all([
      rescan(),
      archiveRead.read(),
      trashRead.read(),
      attachmentsRead.read(),
    ]);
    if (next) changeListing({ type: 'notebook', tree: next });
    if (archived !== undefined) changeListing({ type: 'archive', tree: archived });
    if (inTrash !== undefined) changeListing({ type: 'trash', tree: inTrash });
    if (files !== undefined) changeListing({ type: 'attachments', tree: files });
  }, [changeListing]);
  /**
   * Shows what one of Neuron's own actions changed, as main answered it (spec section 3): the
   * Explorer, Archive, Trash and Bookmarks follow without reading any listing again, unless main
   * could not follow the action (`reread`).
   */
  const acted = useCallback(
    ({
      listings,
      moved,
      reread,
    }: Pick<Done, 'listings' | 'reread'> & { moved?: Done['moved'] }) => {
      if (reread) return void Promise.all([refresh(), loadFiles()]);
      heard(listings);
      const moves = moved ?? [];
      filesRead.heard((files) => moveFiles(files, moves));
      changeListing({ type: 'listings', listings, moves });
    },
    [changeListing, refresh, loadFiles],
  );

  /** The Settings last applied, to tell a renamed Special folder from any other change. */
  const applied = useRef(saved.settings.settings);
  /**
   * Applies Settings main loaded: a save's answer, or the file changed by hand or in another window.
   * Only a renamed Special folder changes what the Explorer, Archive, Trash and Attachments list, so
   * only then are they read again; any other Setting reads nothing.
   */
  const applySettings = useCallback(
    (next: Loaded) => {
      const before = applied.current;
      applied.current = next.settings;
      setLoaded(next);
      if (!specialsDiffer(before, next.settings)) return;
      void refresh();
      void loadFiles();
    },
    [refresh, loadFiles],
  );
  /** What this window last asked for, so a step (zoom, Font size) pressed again before main answers steps twice. */
  const [requests] = useState(() => settingsRequests(saved.settings.settings));
  // The settings file applies the moment it is saved; a renamed special folder leaves the Explorer.
  useEffect(
    () =>
      window.neuron.onSettings((next) => {
        requests.loaded(next.settings);
        applySettings(next);
      }),
    [requests, applySettings],
  );

  const [savingSettings] = useState(savesOut);
  /** Saves `changes`, or what a step makes of the latest Settings asked for, and applies main's answer. */
  const saveSettings = useCallback(
    (changes: Partial<Settings> | ((latest: Settings) => Partial<Settings>)) => {
      const request = requests.ask(typeof changes === 'function' ? changes : () => changes);
      const save = window.neuron.saveSettings(request.changes).then(
        (next) => {
          request.answered(next.settings);
          applySettings(next);
          return true;
        },
        () => {
          request.answered(null); // a refused save leaves the notice up
          return false;
        },
      );
      savingSettings.add(save);
      return save;
    },
    [requests, applySettings, savingSettings],
  );

  // The fonts sit on the page, not the window's grid, so the palette and other overlays get them too.
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    const set = (name: string, font: string) =>
      font ? style.setProperty(name, family(font)) : style.removeProperty(name);
    set('--interface-font', settings.interfaceFont);
    set('--font', settings.font === DEFAULTS.font ? '' : settings.font);
    set('--monospace-font', settings.monospaceFont);
  }, [settings.interfaceFont, settings.font, settings.monospaceFont]);
  // Where the traffic lights are, looked up before the Zoom is first set (src/shared/window.ts).
  const [lights] = useState(() => window.neuron.trafficLights());
  useLayoutEffect(() => window.neuron.setZoom(settings.zoom / 100), [settings.zoom]);
  // Quick font size adjustment: Ctrl+scroll over a Note, which is also how a trackpad pinch arrives.
  useEffect(() => {
    if (!settings.quickFontSize) return;
    let travelled = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !(e.target as Element).closest?.('.font-note')) return;
      e.preventDefault();
      // A mouse notch is one step; a pinch's small deltas add up to one.
      travelled += Math.max(-10, Math.min(10, e.deltaY));
      if (Math.abs(travelled) < 10) return;
      const size = requests.latest().textSize - Math.sign(travelled);
      travelled = 0;
      if (size >= FONT_SIZE.min && size <= FONT_SIZE.max) void saveSettings({ textSize: size });
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [settings.quickFontSize, requests, saveSettings]);

  // Search in Note for the Search result just opened; dropped once that Note stops showing.
  const [find, setFind] = useState<{ path: string; query: string }>();
  const searching = split.panes.some((p) => p.search);
  if (find && (nav.search || !searching || showing !== find.path)) setFind(undefined);
  /** The Note last opened from Search: Search closing closes its Search in Note too. */
  const fromSearch = useRef<string | null>(null);
  useEffect(() => {
    const path = fromSearch.current;
    if (searching || !path) return;
    fromSearch.current = null;
    const view = liveOf(path)?.view;
    if (view && findIn(view.state)) view.dispatch({ effects: setSearch.of(null) });
    const kept = states.get(path);
    if (kept && findIn(kept)) states.set(path, kept.update({ effects: setSearch.of(null) }).state);
  }, [searching, liveOf, states]);

  // Draw from the saved list at once, then correct it from a fresh read.
  useEffect(() => {
    const draw = (next: Folder | null) => {
      if (!next) return;
      changeListing({ type: 'notebook', tree: next });
      // Two frames: the Explorer is painted before the app counts as usable. Main heeds only the first.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          window.neuron.usable();
          // Once, when nothing else is going on: the first Note then opens as fast as any other.
          if (!warmed) requestIdleCallback(warm, { timeout: 2000 });
          warmed = true;
        }),
      );
    };
    draw(saved.tree);
    void rescan().then((t) => draw(t ?? null));
    void archiveRead
      .read()
      .then((tree) => tree !== undefined && changeListing({ type: 'archive', tree }));
    void trashRead
      .read()
      .then((tree) => tree !== undefined && changeListing({ type: 'trash', tree }));
    void attachmentsRead
      .read()
      .then((tree) => tree !== undefined && changeListing({ type: 'attachments', tree }));
    void loadFiles();
  }, [saved, loadFiles, changeListing]);

  /** Writes a new Note once its Title or body is typed, then moves its Tab, text and undo to the written path. */
  const write = useCallback(
    (from: string, title: string) => {
      if (writing.has(from)) return;
      dispatch({ type: 'keep', path: from });
      const head = created(new Date());
      const done = (async () => {
        const text = head + states.get(from)!.doc.toString();
        let made: Made;
        try {
          made = await window.neuron.createNote(parentOf(from), title, text);
        } catch {
          setFailed(true); // the text stays in the Tab; the next edit tries again
          return;
        } finally {
          writing.delete(from);
        }
        const to = made.path;
        unwritten.delete(from);
        setFailed(false);
        dispatch({ type: 'created', from, to });
        acted(made);
        const kept = states.get(from);
        if (!kept) return; // its Tab was closed meanwhile
        // The Editor kept the latest state, typing included; the Frontmatter goes in above it.
        const changes = kept.changes({ from: 0, insert: head });
        const state = kept.update({
          changes,
          selection: kept.selection.map(changes, 1), // a cursor at the very start stays in the body
          annotations: Transaction.addToHistory.of(false),
          filter: false,
        }).state;
        states.delete(from);
        states.set(to, state);
        saver.opened(to, Text.of(text.split('\n')));
        saver.edited(to, state.doc);
      })();
      writing.set(from, done);
    },
    [states, unwritten, writing, saver, acted],
  );

  const onEdit = useCallback(
    (path: string, doc: Text) => {
      if (unwritten.has(path)) write(path, titleOf(path));
      else saver.edited(path, doc);
    },
    [unwritten, write, saver],
  );
  /** Main renamed `from` to `to`, or undid that, for each item of a batch in order: Tabs, editor states, autosave and the tree follow, and Open notes show their rewritten Links. */
  const followMove = useCallback(
    (done: Done) => {
      const list = done.moved;
      // A rewritten Note is named by its path now; every item of the batch may have moved it.
      const back = (path: string) =>
        list.reduce((p, m) => (p === path ? movedPath(path, m.to, m.from) : p), path);
      for (const [now, text] of list.flatMap((m) => Object.entries(m.written))) {
        if (isDrawing(now)) continue; // its open Tab reads it again from disk
        const path = back(now);
        if (isTodo(now)) {
          // An Open todo shows what main wrote, its Bookmark; one not open reads it when shown.
          if (!todos.get(path)) continue;
          const was = saver.text(path);
          saver.opened(path, fileOf(text)); // first, or it would drop a change made while main wrote
          todos.rewritten(path, text, was);
          continue;
        }
        saver.opened(path, Text.of(text.split('\n')));
        const kept = states.get(path);
        // The Note that shows has its text in the live view, not in `states`; the other view follows it.
        const shown = liveOf(path);
        if (shown) shown.view.dispatch({ changes: change(shown.view.state.doc, text), ...quietly });
        else if (kept)
          states.set(path, kept.update({ changes: change(kept.doc, text), ...quietly }).state);
      }
      for (const m of list) {
        for (const [path, state] of [...states]) {
          const now = movedPath(path, m.from, m.to);
          if (now === path) continue;
          states.delete(path);
          states.set(now, state);
        }
        for (const path of [...unwritten]) {
          const now = movedPath(path, m.from, m.to);
          if (now === path) continue;
          unwritten.delete(path);
          unwritten.add(now);
        }
        saver.moved(m.from, m.to);
        todos.moved(m.from, m.to);
        dispatch({ type: 'moved', from: m.from, to: m.to });
        setRecent((recent) => recent.map((path) => movedPath(path, m.from, m.to)));
      }
      acted(done);
      setMoved(list.map(({ from, to }) => ({ from, to })));
    },
    [states, unwritten, saver, todos, liveOf, acted],
  );

  /**
   * Rename and Move (spec section 13): the files, then every Link they change, with an Undo on the
   * quiet line. Move takes the whole Selection as one batch; an item moved alone stays selected at
   * its new place, and a Selection of several follows its items.
   */
  const relocate = useCallback(
    async (paths: string[], verb: 'rename' | 'move', folder: string, name?: string) => {
      if (moving.current) return;
      moving.current = true;
      try {
        const done = await saver.exclusive(async () => {
          const done =
            verb === 'rename'
              ? await window.neuron.rename(paths[0]!, name!)
              : await window.neuron.move(paths, folder);
          followMove(done); // what stayed moved, when it stopped part-way
          if (!done.error && done.moved.length === 1)
            dispatch({ type: 'select', path: done.moved[0]!.to });
          return done;
        });
        const what = paths.length === 1 ? titleOf(paths[0]!) : itemCount(paths.length);
        const { moved, error } = done;
        if (error) setQuiet({ text: `Couldn’t ${verb} ${what}: ${error}` });
        else
          setQuiet({
            text:
              verb === 'rename'
                ? `Renamed ${titleOf(moved[0]!.to)}`
                : `Moved ${moved.length === 1 ? titleOf(moved[0]!.to) : itemCount(moved.length)} to ${folder || 'Notebook root'}`,
            undo: true,
          });
      } finally {
        moving.current = false;
      }
    },
    [saver, followMove],
  );
  const rename = useCallback(
    // A Drawing's or a Todo's row shows its Title; main keeps only `.md` on its own.
    (path: string, name: string) =>
      relocate([path], 'rename', '', isJson(path) ? name + EXTENSIONS[kindOf(path)!] : name),
    [relocate],
  );

  /** Command+Z in the Explorer: the last rename, one step only. */
  const undo = useCallback(async () => {
    if (moving.current) return;
    moving.current = true;
    try {
      const done = await saver.exclusive(async () => {
        const done = await window.neuron.undo();
        if (done) followMove(done); // what an undo partly done moved back, too
        return done;
      });
      if (!done) setQuiet({ text: 'Nothing to undo' });
      else if (done.error) setQuiet({ text: `Couldn’t undo: ${done.error}` });
      else setQuiet({ text: 'Undone' });
    } finally {
      moving.current = false;
    }
  }, [saver, followMove]);

  /**
   * Archive and Trash (spec section 14): the rows or Note mirror into the Archive or trash folder, or
   * back out of it, as one batch with an Undo on the quiet line. Their Tabs close and the selection
   * passes to the next row.
   */
  const mirror = useCallback(
    async (paths: string[], op: 'archive' | 'unarchive' | 'trash' | 'restore') => {
      if (moving.current) return;
      moving.current = true;
      // Their Tabs are about to close: what is typed there is saved first, or it would be written after
      // them, as a new file where they were. Typing done while main moves them goes with them.
      const field = leaveField();
      try {
        const done = await saver.exclusive(async () => {
          const done = await window.neuron[op](paths);
          leaveField();
          // What stayed moved too, when it stopped part-way.
          for (const d of done.moved) {
            dispatch({ type: 'gone', path: d.from });
            saver.moved(d.from, d.to);
          }
          acted(done);
          return done;
        });
        const what = paths.length === 1 ? titleOf(paths[0]!) : itemCount(paths.length);
        const { moved, error } = done;
        if (error) {
          field?.focus();
          return setQuiet({ text: `Couldn’t ${op} ${what}: ${error}` });
        }
        const folder = parentOf(moved[0]!.to) || 'Notebook root';
        const said =
          moved.length > 1
            ? `${{ archive: 'Archived', unarchive: 'Unarchived', trash: 'Trashed', restore: 'Restored' }[op]} ${itemCount(moved.length)}`
            : {
                archive: `Archived ${what}`,
                unarchive: `Unarchived ${titleOf(moved[0]!.to)} to ${folder}`,
                trash: `Trashed ${what}`,
                restore: `Restored to ${folder}`,
              }[op];
        setQuiet({ text: said, undo: true });
      } finally {
        moving.current = false;
      }
    },
    [saver, acted],
  );

  const onTitle = useCallback(
    (path: string, title: string) =>
      unwritten.has(path) ? write(path, title) : void rename(path, title),
    [unwritten, write, rename],
  );
  /** A Title typed over a New Todo's: it takes that name, and its file is written at once (spec section 27). */
  const onTodoTitle = useCallback(
    (path: string, title: string) => {
      if (!unwritten.has(path)) return void rename(path, title);
      const { tree, nav } = latest.current;
      if (!tree) return; // still loading: it keeps the Title it has
      const to = titled(tree, path, title, [...nav.tabs, ...unwritten]);
      unwritten.delete(path);
      unwritten.add(to);
      landed.delete(to);
      saver.moved(path, to);
      todos.moved(path, to);
      dispatch({ type: 'moved', from: path, to });
      dispatch({ type: 'keep', path: to });
      saver.edited(to, fileOf(todos.text(to)));
      void saver.save();
      return to;
    },
    [unwritten, landed, saver, todos, rename],
  );
  const onRename = useCallback(
    (name: string | null) => {
      setRenaming(null);
      if (name !== null && renaming !== null) void rename(renaming, name);
    },
    [renaming, rename],
  );

  /** The path a new Note, or with a Drawing's `ext` a new Drawing, takes in `folder`. */
  const newName = useCallback(
    (folder: string, ext?: string) => {
      const { tree, nav } = latest.current;
      if (!tree) return null;
      // Closed with its first write still due, a Drawing keeps its name; one showing blank is about to vanish.
      const taken = new Set([...nav.tabs, ...unwritten]);
      if (nav.fresh !== null) taken.delete(nav.fresh);
      return untitled(tree, folder, [...taken], ext);
    },
    [unwritten],
  );

  /** New Note (spec section 13): at the Notebook root, or in `folder` from the Explorer header. */
  const newNote = useCallback(
    (folder = '') => {
      const path = newName(folder);
      if (path === null) return;
      unwritten.add(path);
      dispatch({ type: 'new', path });
    },
    [unwritten, newName],
  );

  /** New Drawing (spec section 26): a blank one at the Notebook root, on the Drawing board at once. */
  const newDrawing = useCallback(() => {
    const path = newName('', EXTENSIONS.drawing);
    if (path === null) return;
    landed.delete(path);
    unwritten.add(path);
    dispatch({ type: 'new', path });
  }, [unwritten, landed, newName]);

  /** New Todo (spec section 27): an empty one at the Notebook root, in the Task list at once. */
  const newTodo = useCallback(() => {
    const path = newName('', EXTENSIONS.todo);
    if (path === null) return;
    landed.delete(path);
    unwritten.add(path);
    dispatch({ type: 'new', path });
  }, [unwritten, landed, newName]);

  useEffect(() => {
    // The first real change to a New Todo keeps it and writes its file at once; the rest autosave.
    editedTodo.current = (path, text) => {
      saver.edited(path, fileOf(text));
      // A Note showing beside it that embeds the Todo shows the change at once.
      for (const live of lives)
        if (live.current && embedsIn(live.current.view.state).includes(path))
          live.current.view.dispatch({ effects: setEmbeds.of(new Map([[path, text]])) });
      if (!unwritten.has(path) || latest.current.nav.fresh !== path) return;
      dispatch({ type: 'keep', path });
      void saver.save();
    };
  }, [saver, unwritten, lives]);

  useEffect(() => {
    writeNew.current = async (from, text) => {
      const making = isTodo(from)
        ? window.neuron.createTodo(from, text)
        : window.neuron.createDrawing(from, text);
      const settled = making.then(
        () => {},
        () => {},
      );
      writing.set(from, settled);
      const made = await making.finally(() => writing.delete(from));
      unwritten.delete(from);
      if (made.path !== from) landed.set(from, made.path);
      todos.moved(from, made.path);
      dispatch({ type: 'created', from, to: made.path });
      acted(made);
      return made.path;
    };
  }, [unwritten, writing, landed, todos, acted]);

  /** A file made outside takes the name of a new Drawing or Todo still without one: that takes the next name, so each opens as itself. */
  useEffect(() => {
    if (!tree) return;
    for (const from of [...unwritten]) {
      if (!isJson(from) || writing.has(from) || !itemAt(tree, from)) continue;
      const to = newName(parentOf(from), EXTENSIONS[kindOf(from)!])!;
      unwritten.delete(from);
      unwritten.add(to);
      saver.moved(from, to);
      todos.moved(from, to);
      dispatch({ type: 'moved', from, to });
    }
  }, [tree, unwritten, writing, newName, saver, todos]);

  /** The first real change to a new Drawing keeps it and writes its file at once; the rest autosave. */
  const onDrawn = useCallback(
    (path: string) => {
      if (!unwritten.has(path) || latest.current.nav.fresh !== path) return;
      dispatch({ type: 'keep', path });
      void saver.save();
    },
    [unwritten, saver],
  );

  /** Runs `then` with the path of a file: a new Drawing or Todo still without one is written first, blank or not. */
  const withFile = (path: string, then: (path: string) => void) => {
    if (!isJson(path) || !unwritten.has(path)) return then(path);
    const blank = isTodo(path) ? BLANK_TODO : BLANK_DRAWING;
    void saver
      .exclusive(async () => {
        // Changes just saved made the file; ones that could not be are still pending, and said so.
        if (unwritten.has(path) && !saver.pending(path))
          saver.moved(path, await writeNew.current!(path, blank));
      })
      .then(
        () => unwritten.has(path) || then(landed.get(path) ?? path),
        (e) => setQuiet({ text: `Couldn’t create ${titleOf(path)}: ${whyNot(e)}` }),
      );
  };

  /**
   * A new row in the Explorer with its name ready to type: New Folder's, or New Note's or New
   * Drawing's from the Row menu, "Untitled" filled in as New Note would name it.
   */
  const startDraft = useCallback((kind: Draft['kind']) => {
    const { nav, tree } = latest.current;
    if (!tree) return;
    const showing = nav.active === null ? null : nav.tabs[nav.active]!;
    const parent = newPlace(tree, nav);
    if (showing) dispatch({ type: 'esc' });
    if (nav.base !== 'explorer') dispatch({ type: 'icon', view: 'explorer' }); // the new row shows there
    setDraft({ parent, kind, name: kind === 'folder' ? '' : titleOf(untitled(tree, parent)) });
  }, []);

  /** New Folder (spec section 13). A Command for the palette. */
  const newFolder = useCallback(() => startDraft('folder'), [startDraft]);

  /** Enter on a new row: a Folder is made and selected; a Note or Drawing is made and opened. */
  const creating = useRef(false);
  const onDraft = useCallback(
    async (name: string | null) => {
      // Enter commits a new Note or Drawing: its row keeps focus until it opens, and repeated Enter,
      // Esc or leaving the row meanwhile does nothing, so neither a second item nor the list gets the keys.
      if (creating.current) return;
      if (name === null || draft === null) return setDraft(null);
      const { parent, kind } = draft;
      if (kind === 'folder') {
        const made = await window.neuron.createFolder(parent, name);
        acted(made);
        dispatch({ type: 'select', path: made.path });
        return setDraft(null);
      }
      creating.current = true;
      let made: Made;
      try {
        made =
          kind === 'note'
            ? await window.neuron.createNote(parent, name, created(new Date()))
            : await (kind === 'todo' ? window.neuron.createTodo : window.neuron.createDrawing)(
                // The name as typed, with or without its extension.
                `${parent ? `${parent}/` : ''}${
                  name.toLowerCase().endsWith(EXTENSIONS[kind])
                    ? name.slice(0, -EXTENSIONS[kind].length)
                    : name
                }${EXTENSIONS[kind]}`,
              );
      } catch (e) {
        // The row stays with the name typed, to change it or Esc.
        creating.current = false;
        return setQuiet({ text: `Couldn’t create ${name}: ${whyNot(e)}` });
      }
      try {
        acted(made);
        dispatch({ type: 'open', path: made.path });
      } finally {
        creating.current = false;
        setDraft(null);
      }
    },
    [draft, acted],
  );

  useEffect(() => {
    const onBlur = () => void saver.save();
    window.addEventListener('blur', onBlur);
    let field: HTMLElement | null = null;
    const onClosing = async () => {
      field = leaveField(); // saves what is typed there, before the saves are waited for
      landed.clear(); // from here it says only where these last saves land
      const { tabs, selected } = latest.current.nav;
      const fresh = latest.current.split.panes.map((p) => p.fresh);
      const refused = savingSettings.refused();
      await Promise.all([...writing.values(), themeColours.close()]);
      await saver.save(); // a new Drawing's first write gives it a Tab to restore
      const written = tabs.filter((t) => !unwritten.has(t)).map((t) => landed.get(t) ?? t);
      await window.neuron.saveTabs({ tabs: written, selected });
      // A typed new Note that could not be written counts as a failed save; a Drawing or a Todo is the saver's to tell.
      const lost = tabs.some((t) => !isJson(t) && unwritten.has(t) && !fresh.includes(t));
      const notes = await saver.save();
      // Last, with nothing to wait for after it: what was changed meanwhile, in a field or not, is saved too.
      const leave = () => (field = leaveField() ?? field);
      const colours = await lastSaves(leave, savingSettings, themeColours);
      return notes && !lost && colours && savingSettings.refused() === refused;
    };
    const stop = window.neuron.onClosing(onClosing, () => {
      themeColours.reopen();
      field?.focus();
    });
    return () => {
      window.removeEventListener('blur', onBlur);
      stop();
    };
  }, [saver, unwritten, writing, landed, themeColours, savingSettings]);

  // Notes changed outside Neuron (spec section 16): the Explorer redraws, Open notes follow, reload or keep a Conflicted copy.
  useEffect(() => {
    const stateOf = (path: string) => liveOf(path)?.view.state ?? states.get(path);
    const apply = (path: string, spec: TransactionSpec) => {
      const shown = liveOf(path);
      if (shown) shown.view.dispatch(spec);
      else states.set(path, states.get(path)!.update(spec).state);
      saver.opened(path, stateOf(path)!.doc);
    };
    /** The Task lists showing the Todo at `path`. */
    const listsOf = (path: string) =>
      taskLists.flatMap(({ current }) => (current?.path === path ? [current] : []));
    /** Reloads an Open note from disk, keeping unsaved typing as a Conflicted copy. One at a time, so the watcher and a refused save never both keep a copy. */
    let checking = Promise.resolve();
    const check = (path: string) => (checking = checking.then(() => checkOne(path)));
    const checkOne = async (path: string) => {
      if (isTodo(path)) {
        if (unwritten.has(path)) return; // the file is not this Todo's, which takes another name
        const { readTodo: read, writeConflictedCopy: keep } = window.neuron;
        // One whose Tab was closed with a save still refused keeps its changes as a Drawing left does.
        if (!todos.get(path)) {
          const copy = await leftJsonChanged(saver, path, read, keep);
          if (copy !== null) setConflicted(copy);
          return;
        }
        const disk = await read(path).catch(() => null);
        if (disk === null) return;
        if (saver.text(path) === disk) return; // Neuron's own save, which leaves typing alone
        // Typing is a field's own until it rests: it is unsaved too, and must not outlive the reload.
        for (const list of listsOf(path)) list.letGo();
        // The disk version keeps the name; what was not saved goes beside it (spec section 27), and
        // again with what was typed while that was being written.
        let mine = saver.unsaved(path);
        let kept: string | undefined;
        while (mine !== undefined && mine !== kept) {
          const copy = await keep(path, mine).catch(() => null);
          if (copy === null) return; // keep the changes in the Tab rather than lose them
          setConflicted(copy);
          kept = mine;
          for (const list of listsOf(path)) list.letGo();
          mine = saver.unsaved(path);
        }
        // In place: the rows are the Tasks by id, so the cursor stays in the Task it was in.
        todos.loaded(path, disk);
        saver.opened(path, fileOf(disk));
        return;
      }
      if (isDrawing(path)) {
        if (unwritten.has(path)) return; // the file is not this Drawing's, which takes another name
        // The Drawing on screen sees to its own; one left with unsaved changes is seen to here.
        if (path === drawingOf(latest.current.split)) return;
        const copy = await leftJsonChanged(
          saver,
          path,
          window.neuron.readDrawing,
          window.neuron.writeConflictedCopy,
        );
        if (copy !== null) setConflicted(copy);
        return;
      }
      if (!stateOf(path)) return; // not loaded: it reads the new text when shown
      const disk = await window.neuron.readNote(path).catch(() => null);
      const state = stateOf(path);
      const outcome = disk === null || !state ? null : diskChanged(state, saver.saved(path), disk);
      if (!outcome) return;
      if (outcome.conflict !== null) {
        // shortcut: typing in the moment the copy is written goes with the reload; fine at keyboard speed.
        const copy = await window.neuron
          .writeConflictedCopy(path, outcome.conflict)
          .catch(() => null);
        if (copy === null) return; // keep the typing in the Tab rather than lose it
        setConflicted(copy);
      }
      apply(path, diskChanged(stateOf(path)!, saver.saved(path), disk!)?.spec ?? {});
    };
    const refused = (path: string) => void check(path);
    changedOnDisk.add(refused);
    const stop = window.neuron.onOutsideChanges(
      async ({ listing, specials, changed, updated = [], removed, moved, reread }) => {
        if (reread) void refresh(); // another window's action main could not follow
        // What is being typed in a Todo counts as unsaved from here on, though it has not rested.
        for (const path of [...updated, ...removed]) for (const list of listsOf(path)) list.keep();
        // Unsaved typing is kept as a Conflicted copy below, which has a notice of its own.
        const said = updated.filter((path) => {
          const state = stateOf(path);
          const saved = saver.saved(path);
          return !(isJson(path) ? saver.pending(path) : state && saved && !state.doc.eq(saved));
        });
        // A line that offers Undo stays.
        if (said.length) setQuiet((was) => (was?.undo ? was : { text: updatedNotice(said) }));
        if (specials) heard({ notebook: listing, ...specials });
        else wholeRead.heard(listing);
        // Another window's own action tells its Archive and Trash changes too.
        changeListing(
          specials
            ? { type: 'listings', listings: { notebook: listing, ...specials }, moves: [] }
            : { type: 'changes', changes: listing },
        );
        // An Embed in a showing Note follows its Note's file.
        for (const live of lives) {
          const shown = live.current;
          const embedded = shown ? embedsIn(shown.view.state) : [];
          for (const path of changed.filter((p) => embedded.includes(p)))
            void (isTodo(path) ? window.neuron.readTodo : window.neuron.readNote)(path).then(
              (text) =>
                live.current === shown &&
                shown!.view.dispatch({ effects: setEmbeds.of(new Map([[path, text]])) }),
              () => {},
            );
        }
        for (const { from, to } of moved) {
          const state = stateOf(from);
          if (state) states.set(to, state);
          saver.moved(from, to);
          todos.moved(from, to);
          dispatch({ type: 'moved', from, to });
        }
        for (const path of removed) {
          const state = stateOf(path);
          const saved = saver.saved(path);
          // Unsaved typing, or an unsaved Drawing or Todo, keeps the Tab; its next save puts the file back.
          const unsaved = isJson(path)
            ? saver.pending(path)
            : state && saved && !state.doc.eq(saved);
          if (unsaved) continue;
          // A title only emptied goes with its file: left as the Tab closes, it would write that again.
          for (const list of listsOf(path)) list.letGo();
          dispatch({ type: 'closeTab', path });
        }
        for (const path of changed) await check(path);
      },
    );
    return () => {
      stop();
      changedOnDisk.delete(refused);
    };
  }, [
    saver,
    states,
    todos,
    lives,
    taskLists,
    liveOf,
    changedOnDisk,
    changeListing,
    refresh,
    unwritten,
  ]);

  useEffect(() => {
    if (!conflicted) return;
    const timer = setTimeout(() => setConflicted(null), 8000);
    return () => clearTimeout(timer);
  }, [conflicted]);

  const visible = split.panes.map(showingIn);
  if (showing && recent[0] !== showing)
    setRecent([showing, ...recent.filter((path) => path !== showing)]);

  /** The row selected in the base View; Bookmarks shows its first row when none is. */
  const picked =
    nav.base === 'bookmarks'
      ? (bookmarkList.find((row) => row.item.path === nav.selectedBookmark) ?? bookmarkList[0])
          ?.item.path
      : nav.selected;

  /** Several rows are selected in the list that shows: the batch Commands take them all. */
  const several = severalIn(nav);
  /** A new Note or Drawing with nothing in it shows: Archive and Trash only close it. */
  const blank = showing !== null && showing === nav.fresh;
  /** The Notes the Selection holds, a selected Folder counting by its Notes in the Explorer's tree. */
  const notes = useMemo(
    () => (tree ? selectionNotes(tree, several ? nav.paths : picked ? [picked] : []) : []),
    [tree, several, nav.paths, picked],
  );

  /** Bookmarking a Selection of several: main writes every Note's Frontmatter as one batch, with an Undo on the quiet line. */
  const bookmarkAll = async (paths: string[]) => {
    if (moving.current) return;
    moving.current = true;
    try {
      const done = await saver.exclusive(async () => {
        const done = await window.neuron.bookmark(paths);
        followMove(done);
        return done;
      });
      const { moved, error, skipped = [] } = done;
      if (error)
        return setQuiet({
          text: `Couldn’t change the Bookmarks on ${itemCount(paths.length)}: ${error}`,
        });
      if (!moved.length) return;
      const [first, text] = Object.entries(moved[0]!.written)[0]!;
      const on = isTodo(first) ? !!readTodo(text).todo?.bookmark : isBookmarked(text);
      changeListing({ type: 'bookmarked', paths: moved.map((d) => d.from), on });
      const noun = moved.length === 1 ? titleOf(moved[0]!.from) : itemCount(moved.length);
      const left = skipped.length === 1 ? titleOf(skipped[0]!) : itemCount(skipped.length);
      setQuiet({
        text: `${on ? 'Bookmarked' : 'Removed Bookmark from'} ${noun}${skipped.length ? `, but couldn’t change ${left}` : ''}`,
        undo: true,
      });
    } finally {
      moving.current = false;
    }
  };

  /** Toggle Bookmark on a Todo (spec section 27): its file's `bookmark`, through the Open todo when it is one. */
  const bookmarkTodo = async (path: string) => {
    if (unwritten.has(path) || putAway(path)) return; // a New Todo has no file yet to list
    let on: boolean;
    const open = todos.get(path);
    if (open) {
      if (!todos.change(path, (todo) => setBookmark(todo, !todo.bookmark)))
        return setQuiet({ text: `Couldn’t change the Bookmark on ${titleOf(path)}` });
      on = !open.todo.bookmark;
    } else {
      try {
        const text = await window.neuron.readTodo(path);
        const read = readTodo(text);
        // A file that failed its check is never written to.
        if (read.fault) throw new Error('not a Todo Neuron can change');
        on = !read.todo.bookmark;
        const written = writeTodo(setBookmark(read.todo, on));
        const modified = await window.neuron.writeTodo(path, written, await textHash(text));
        if (modified === false) throw new Error('changed on disk');
        changeListing({ type: 'saved', path, modified });
      } catch {
        return setQuiet({ text: `Couldn’t change the Bookmark on ${titleOf(path)}` });
      }
    }
    changeListing({ type: 'bookmarked', paths: [path], on });
  };

  /** Command+D (spec section 13): the Note that shows, else the selected Note in the base View. The list follows at once. */
  const bookmark = async () => {
    if (several) return bookmarkAll(nav.paths);
    const path = showing ?? picked;
    if (path && isTodo(path)) return bookmarkTodo(path);
    if (!path?.endsWith('.md') || unwritten.has(path)) return; // a new Note gets Frontmatter once written
    const shown = liveOf(path);
    const kept = shown ? shown.view.state : states.get(path);
    let on: boolean;
    if (kept) {
      // As the tag row edits it: the Frontmatter only, past the filter that guards it.
      const end = kept.field(bodyStart);
      const head = toggleBookmark(kept.sliceDoc(0, end));
      const changes = kept.changes({ from: 0, to: end, insert: head });
      // A cursor at the very start stays in the body, not in front of a Frontmatter that was just made.
      const spec = { changes, selection: kept.selection.map(changes, 1), filter: false };
      if (shown) shown.view.dispatch(spec);
      else {
        const state = kept.update(spec).state;
        states.set(path, state);
        saver.edited(path, state.doc);
      }
      on = isBookmarked(head);
    } else {
      try {
        const read = await window.neuron.readNote(path);
        const text = toggleBookmark(read);
        const modified = await window.neuron.writeNote(path, text, await textHash(read));
        if (modified === false) throw new Error('changed on disk');
        changeListing({ type: 'saved', path, modified });
        on = isBookmarked(text);
      } catch {
        return setQuiet({ text: `Couldn’t change the Bookmark on ${titleOf(path)}` });
      }
    }
    changeListing({ type: 'bookmarked', paths: [path], on });
  };

  const context: Context = {
    nav,
    dispatch,
    togglePalette: () => (palette ? closePalette() : setPalette(true)),
    save: () => {
      for (const list of taskLists) list.current?.keep();
      void saver.save();
    },
    newNote: () => newNote(),
    newDrawing,
    newTodo,
    newFolder,
    open: () => {
      if (!picked) return;
      if (nav.base === 'attachments') void window.neuron.openAttachment(picked);
      else dispatch({ type: 'open', path: picked });
    },
    foldAll: (open) => setFold({ pane: split.focus, open }),
    rename: () => {
      const title = document.querySelector<HTMLTextAreaElement>(
        `[data-pane="${split.focus}"] textarea.note-title`,
      );
      if (showing !== null && title) {
        title.focus();
        return title.setSelectionRange(title.value.length, title.value.length); // caret after the Title
      }
      // From the Drawing board: put it away to the Explorer, its row ready to rename.
      if (drawing !== null) {
        return withFile(drawing, (path) => {
          dispatch({ type: 'icon', view: 'explorer' });
          setRenaming(path);
        });
      }
      const row = nav.selected ?? tree?.children[0]?.path;
      if (row) setRenaming(row);
    },
    undo: () => void undo(),
    archive: () => {
      const archived = (path: string | null) => isIn(settings.archiveFolder, path);
      if (blank) return dispatch({ type: 'close' });
      // An archived Note is unarchived from its row in the Archive View, not while it shows.
      if (showing !== null)
        return void (
          archived(showing) || withFile(showing, (path) => void mirror([path], 'archive'))
        );
      // The two lists share the selection: one from the other list stands for the first row, as it shows.
      const back = nav.base === 'archive';
      if (several) return void mirror(nav.paths, back ? 'unarchive' : 'archive');
      const row =
        (archived(picked) === back ? picked : null) ?? (back ? archive : tree)?.children[0]?.path;
      if (row) void mirror([row], back ? 'unarchive' : 'archive');
    },
    trash: () => {
      if (several) return void mirror(nav.paths, 'trash');
      if (blank) return dispatch({ type: 'close' });
      const path = showing ?? picked;
      if (path && !putAway(path)) withFile(path, (path) => void mirror([path], 'trash'));
    },
    restore: () => {
      if (several) return void mirror(nav.paths, 'restore');
      const inTrash = (path: string | null) => isIn(settings.trashFolder, path);
      const path = [showing, picked].find(inTrash) ?? trashed?.children[0]?.path;
      if (path) void mirror([path], 'restore');
    },
    emptyTrash: () =>
      void window.neuron.emptyTrash().then((emptied) => {
        if (!emptied) return;
        setQuiet({ text: 'Emptied the Trash' });
        // The whole folder went to the macOS Trash.
        const { trashFolder: folder } = settings;
        trashRead.heard({ folder, removed: [folder], put: [] });
        changeListing({ type: 'trash', tree: null });
      }),
    choose: setPalette,
    toggleBookmark: () => void bookmark(),
    copyPath: () => {
      if (files && showing !== null)
        withFile(showing, (path) => copy(`${files.root}/${path}`, 'path'));
    },
    copy,
    reveal: () => {
      if (picked) void window.neuron.reveal(picked);
    },
    move: () => {
      if (several) return setPalette({ move: nav.paths });
      const path = showing ?? picked;
      if (path != null) withFile(path, (path) => setPalette({ move: [path] }));
    },
    zoom: (step) => void saveSettings((s) => ({ zoom: zoomed(s.zoom, step) })),
    toggleLeftSidebar: () => void saveSettings((s) => ({ pinTabs: !s.pinTabs })),
    resetLaunchbarOrder: () =>
      void saveSettings({ viewIcons: DEFAULTS.viewIcons, actionIcons: DEFAULTS.actionIcons }),
    addNotebook,
    checkForUpdates: () => {
      dispatch({ type: 'settings' });
      void window.neuron.checkForUpdates().then(setUpdate);
    },
    // Read when a Command runs: the Editor sets it after this render.
    get note() {
      return lives[split.focus]!.current;
    },
    get tasks() {
      return taskLists[split.focus]!.current;
    },
  };
  /** What the Commands ask about, read as they are asked. */
  const notebook = () => ({
    note: lives[split.focus]!.current,
    tasks: taskLists[split.focus]!.current,
    split: split.panes.length > 1,
    putAway: putAway(showing),
    notes,
  });
  const applies = (c: Command) => !c.when || c.when(nav, notebook());
  // A Command picked in the palette runs once the palette has closed and given focus back, or
  // its focus trap would pull focus away from what the Command focuses (a name field, a Title).
  // One that turns the palette into a choice list runs now, so the palette stays open.
  const chosen = useRef<Command | null>(null);
  const run = (c: Command, code?: string) => {
    if (palette && c.name !== 'Command palette') {
      setPalette(false);
      if (c.inPalette) return c.run(context);
      chosen.current = c;
      return;
    }
    c.run(context, code);
  };
  useEffect(() => {
    if (palette || !chosen.current) return;
    chosen.current.run(context);
    chosen.current = null;
  });
  /** Whether a Command's Shortcut works right now. */
  const works = (c: Command) => applies(c) && (!c.keyWhen || c.keyWhen(nav)) && !onboarding;
  const format = useFormatForDisplay();
  const formatAria = useFormatForAria();
  /** The Shortcut of the Command `name`, when it has one that works right now. */
  const keyOf = (name: string) => {
    const c = commands.find((c) => c.name === name);
    return c?.shortcut && works(c) ? c.shortcut : undefined;
  };
  /** The Row menu of a list in `view`: the Commands the table says apply, each with its Shortcut. */
  const menuOf = (view: View): Menu => ({
    view,
    held,
    onOpenChange: onMenuOpenChange,
    entries: (clicked) =>
      rowMenu(
        clicked,
        view,
        (name) => applies(commands.find((c) => c.name === name)!),
        // The batch rule: Remove Bookmark only when every Note of the Selection is a Bookmark.
        notes.length > 0 && notes.every((n) => bookmarked.has(n)),
      ).map(({ command, label }) => ({
        label,
        hotkey: keyOf(command),
        run: () =>
          // From the Row menu, New Note, New Drawing and New Todo first show their row to name in the Explorer.
          view === 'explorer' && command in DRAFTED
            ? startDraft(DRAFTED[command]!)
            : run(commands.find((c) => c.name === command)!),
      })),
  });
  /** While ⌘ is held: a key-cap badge under a Launchbar button with the Shortcut of the Command `name`. */
  const hint = (name: string, align: 'centre' | 'right' = 'centre') => {
    const shortcut = hinting && keyOf(name);
    return (
      shortcut && (
        <Kbd
          aria-hidden
          className={`absolute top-full mt-1 ${
            align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2'
          } shadow-float`}
        >
          {format(shortcut, { separatorToken: '' }) as string}
        </Kbd>
      )
    );
  };
  /**
   * The Explorer header (DESIGN.md "Explorer header") of the Pane showing `p`. New Note lands where
   * the selection is, and its tooltip says so; at the root it is the Command, Shortcut and all.
   */
  const explorerHeader = (p: Navigation, unfolded: boolean) => {
    const folder = tree ? newPlace(tree, p) : '';
    const fold = unfolded ? 'Collapse all Folders' : 'Expand all Folders';
    const command = (name: string) => ({
      icon: iconOf(name),
      label: name,
      hotkey: keyOf(name),
      run: () => run(commands.find((c) => c.name === name)!),
    });
    const buttons = {
      note: folder
        ? {
            icon: iconOf('New Note'),
            label: `New Note in ${folder.split('/').at(-1)}`,
            hotkey: undefined,
            run: () => newNote(folder),
          }
        : command('New Note'),
      folder: command('New Folder'),
      // One icon that expands or collapses, so a click on it keeps its place and its tooltip.
      fold: command(fold),
    };
    return Object.entries(buttons).map(([key, { icon, label, hotkey, run }]) => (
      <Tip key={key} label={label} hotkey={hotkey} side="top">
        <Button
          type="button"
          size="icon"
          className={HOVER}
          aria-label={label}
          onMouseDown={(e) => e.preventDefault()} // focus stays in the list
          onClick={run}
        >
          {createElement(icon, ICON)}
        </Button>
      </Tip>
    ));
  };
  // Keys the Editor, the Explorer or the palette used are theirs (Esc, arrows, Enter).
  useHotkeys(
    commands.flatMap((c) =>
      c.shortcut
        ? [
            {
              hotkey: c.shortcut,
              callback: () => run(c),
              options: {
                // On the Drawing board only Neuron's own keys stay Neuron's, for the palette over it;
                // DrawingBoard runs them, and Esc, from the board itself.
                // An open Row menu takes the keys: it runs its own entries' Shortcuts.
                // One that acts on the Task being typed in is not the palette's field's to run.
                enabled: () =>
                  works(c) &&
                  !menuOpen &&
                  (drawing === null || c.board === 'neuron') &&
                  !(c.inFields && palette),
                ignoreInputs: c.leaveFields ? true : c.inFields ? false : undefined,
              },
            },
          ]
        : [],
    ),
    { ignoreDefaultPrevented: true },
  );

  useEffect(() => {
    const timer = setTimeout(
      () =>
        void window.neuron.saveTabs({
          tabs: nav.tabs.filter((t) => !unwritten.has(t)),
          selected: nav.selected,
        }),
      SAVE_PAUSE,
    );
    return () => clearTimeout(timer);
  }, [nav.tabs, nav.selected, unwritten]);

  useEffect(() => {
    for (const path of states.keys()) if (!nav.tabs.includes(path)) states.delete(path);
    // A closed Todo forgets its undo (spec section 27); changes still to save are the saver's by now.
    for (const path of todos.paths()) if (!nav.tabs.includes(path)) todos.closed(path);
    // A new Note or Drawing that vanished; one being written settles itself.
    for (const path of unwritten)
      if (!nav.tabs.includes(path) && !writing.has(path) && !saver.pending(path))
        unwritten.delete(path);
  }, [nav.tabs, states, todos, unwritten, writing, saver]);

  // Past the most Tabs kept open, the oldest opened close as by hand; a showing or unwritten Note stays.
  // The Split kept under Search comes back when Search closes, so its Notes count as showing.
  const keptOpen = [...split.panes, ...(split.under?.panes ?? [])]
    .map(showingIn)
    .concat([...unwritten])
    .filter((p) => p !== null);
  // Rerun when what must stay changes: a Note put away may now be the one to close.
  const kept = keptOpen.join('\n');
  useEffect(() => {
    for (const path of overCap(nav.tabs, keptOpen, settings.maxTabs))
      dispatch({ type: 'closeTab', path });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keptOpen is new each render; `kept` stands in for it
  }, [nav.tabs, kept, settings.maxTabs]);

  const closeSettings = useCallback(() => dispatch({ type: 'esc' }), []);
  const onUnreadable = useCallback((path: string) => dispatch({ type: 'closeTab', path }), []);
  const beside = (path: string) => dispatch({ type: 'beside', action: { type: 'open', path } });
  /** Enter on a Search result: the Note opens in the Peek's Pane, at the query's first match. */
  const openBeside = (path: string) => {
    beside(path);
    fromSearch.current = path;
    const query = findQuery(nav.query);
    setFind(query ? { path, query } : undefined);
  };
  // A Link opens its Note in a Tab in its Pane; a Broken link first creates it beside the linking Note.
  const onFollow = useCallback(
    async (pane: number, link: Followed, from: string) => {
      // A Link to an archived Note is left as written and opens it in the Archive.
      let path = latestResolver.current.link(link.target, from);
      if (!path) {
        const broken = brokenPath(link.target, from);
        try {
          // Main refuses a Drawing or a Todo where New Drawing would (spec section 26), and any an unusable name.
          const made = isJson(broken)
            ? await (isTodo(broken) ? window.neuron.createTodo : window.neuron.createDrawing)(
                broken,
              )
            : await window.neuron.createNote(
                parentOf(broken),
                titleOf(broken),
                created(new Date()),
              );
          acted(made);
          path = made.path;
        } catch (e) {
          return setQuiet({ text: `Couldn’t create ${titleOf(broken)}: ${whyNot(e)}` });
        }
      }
      setJump({ path, heading: link.heading });
      dispatch({ type: 'in', pane, action: { type: 'open', path } });
    },
    [acted],
  );

  /** Drag the line between Panes: each keeps at least a quarter of the window. */
  const resize = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    let last = width;
    trackDrag(
      e,
      (ev) => setWidth((last = clampWidth((ev.clientX - box.left) / box.width))),
      () => void window.neuron.saveWidth(last),
    );
  };

  /** Each Launchbar icon by its Command's name, as the Launchbar order names it. */
  const launchbarIcons: Record<string, { glyph: ReactNode; pressed: boolean; run: () => void }> = {
    Explorer: {
      glyph: createElement(iconOf('Explorer'), ICON),
      pressed: showing === null && !nav.search && !nav.settings && nav.base === 'explorer',
      run: () => dispatch({ type: 'icon', view: 'explorer' }),
    },
    Bookmarks: {
      glyph: createElement(iconOf('Bookmarks'), ICON),
      pressed: showing === null && !nav.search && !nav.settings && nav.base === 'bookmarks',
      run: () => dispatch({ type: 'icon', view: 'bookmarks' }),
    },
    Search: {
      glyph: createElement(iconOf('Search'), ICON),
      pressed: nav.search && !nav.settings,
      run: () => dispatch({ type: 'icon', view: 'search' }),
    },
    'New Note': {
      glyph: createElement(iconOf('New Note'), ICON),
      pressed: showing !== null && drawing === null && !onTodo && !nav.search && !nav.settings,
      run: () => newNote(),
    },
    'New Drawing': {
      glyph: createElement(iconOf('New Drawing'), ICON),
      pressed: drawing !== null,
      run: newDrawing,
    },
    'New Todo': {
      glyph: createElement(iconOf('New Todo'), ICON),
      pressed: onTodo && !nav.search && !nav.settings,
      run: newTodo,
    },
  };

  /**
   * Drag a Launchbar icon to a new place among the icons of its kind. The others give way as the
   * pointer passes their middles; release saves the order shown, Escape puts it back.
   */
  const dragIcon = (e: PointerEvent<HTMLButtonElement>, kind: IconKind, name: string) => {
    if (e.button !== 0) return;
    const button = e.currentTarget;
    // The places of the kind's icons, left to right. They are one width, so a place stays where it
    // is whichever icon shows in it.
    const middleOf = (box: DOMRect) => box.left + box.width / 2;
    const middles = [...button.parentElement!.querySelectorAll(`[data-icon="${kind}"]`)]
      .map((icon) => middleOf(icon.getBoundingClientRect()))
      .sort((a, b) => a - b);
    // The place the icon shows in at the press, which a change from sync during the drag does not move.
    const own = middleOf(button.getBoundingClientRect());
    const start = middles.indexOf(
      middles.reduce((a, b) => (Math.abs(b - own) < Math.abs(a - own) ? b : a)),
    );
    /** The order the drag moves within: the latest asked for, so a drop still saving or a change from sync counts. */
    const order = () => requests.latest()[kind];
    let to = order().indexOf(name);
    const dom = order();
    setIconDrag({ kind, name, to, order: dom, dom, moved: false });
    let dragged = false;
    let cancelled = false;
    dragMoved.current = false;
    // Escape is the drag's alone: it puts the order back at once and does not also Put away.
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      cancelled = true;
      setIconDrag({ kind, name, to: order().indexOf(name), order: order(), dom, moved: false });
    };
    const move = (ev: globalThis.PointerEvent) => {
      if (cancelled || ev.pointerId !== e.pointerId) return;
      // A press that jitters a pixel or two is still a click.
      if (!dragged && !isDrag(ev.clientX - e.clientX)) return;
      if (!dragged) window.addEventListener('keydown', onKey, true);
      dragged = dragMoved.current = true;
      to = dropIndex(middles, start, ev.clientX);
      setIconDrag({ kind, name, to, order: order(), dom, moved: true });
    };
    // Heard on the window, not through pointer capture, which the icon can lose mid-drag. Not
    // trackDrag: it cancels the press, and the mousedown that keeps focus in the Pane would never come.
    const end = (ev: Event) => {
      if (ev instanceof globalThis.PointerEvent && ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', end, true);
      window.removeEventListener('pointercancel', end, true);
      window.removeEventListener('keydown', onKey, true);
      const from = order();
      // Only a release drops: a cancelled pointer puts the order back.
      const drop = ev.type === 'pointerup' && dragged && !cancelled;
      // Asked for before the drag lets go, so the icons show the drop from the latest order asked for.
      if (drop && moveIcon(from, name, to).join() !== from.join())
        void saveSettings((s) => ({ [kind]: moveIcon(s[kind], name, to) })).finally(iconSaved);
      setIconDrag(null);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
  };

  /** Drag the Left sidebar's right edge to set its width; the Setting is saved when the drag ends. */
  const resizeSidebar = (e: PointerEvent<HTMLDivElement>) => {
    // From the width it shows, which shown in a narrow window is less than the Setting. Whole
    // pixels, as a drag ends on, so one that comes back to where it started saves nothing.
    const from = Math.round(parseFloat(getComputedStyle(e.currentTarget.parentElement!).width));
    const drag = ++latestDrag.current;
    const done = () => drag === latestDrag.current && setDraggingWidth(null);
    let last = from;
    let dragged = false;
    setDraggingWidth(from);
    trackDrag(
      e,
      (ev) => {
        // A click, as each half of a double-click is, may jitter a pixel or two: that is no drag.
        dragged ||= isDrag(ev.clientX - e.clientX);
        if (dragged) setDraggingWidth((last = widthAfterDrag(from, ev.clientX - e.clientX)));
      },
      () => {
        if (!dragged || last === from) return done();
        // Held until the save lands, so the list does not flick back to the old width; a newer
        // drag's width is its own to let go.
        void saveSettings((s) => ({
          tabListWidth: widthToSave(s.tabListWidth, from, last),
        })).finally(done);
      },
    );
  };
  const sidebarWidth = draggingWidth ?? settings.tabListWidth;
  // A shown Left sidebar takes its own column: what sits beside it starts LEFT_SIDEBAR_CHROME past its width.
  // In a narrow window, or at a high Zoom, it shows narrower so the Panes keep PANES_MIN; floating, it
  // always shows at its width.
  const sidebarShown = settings.pinTabs
    ? `max(0px, min(${sidebarWidth}px, 100vw - ${LEFT_SIDEBAR_CHROME + PANES_MIN}px))`
    : `${sidebarWidth}px`;
  const panesLeft = settings.pinTabs ? 'left-(--panes-left)' : 'left-0';

  return (
    <div
      className="grid grid-rows-[40px_1fr] h-screen"
      style={
        {
          '--text-size': `${settings.textSize}px`,
          '--editor-width': `${settings.editorWidth}px`,
          '--left-sidebar-width': sidebarShown,
          '--panes-left': `calc(var(--left-sidebar-width) + ${LEFT_SIDEBAR_CHROME}px)`,
        } as CSSProperties
      }
    >
      {/* Under the palette the window is out of reach, so VoiceOver stays in it. */}
      {/* Above the page, so the Shortcut hints can hang below it. */}
      <header
        className="relative z-20 flex justify-center items-center gap-(--launchbar-gap) [-webkit-app-region:drag]"
        style={launchbarRoom(
          settings.viewIcons.length + settings.actionIcons.length,
          lights,
          settings.zoom,
        )}
        inert={!!palette}
      >
        {(['viewIcons', 'actionIcons'] as const).map((kind) => {
          // The latest order asked for, so a drop still saving shows and a later press keeps it.
          const latest = requests.latest()[kind];
          const held = iconDrag?.kind === kind ? iconDrag : null;
          const shown = held ? moveIcon(held.order, held.name, held.to) : latest;
          return (
            <Fragment key={kind}>
              {kind === 'actionIcons' && (
                <Separator
                  orientation="vertical"
                  className="h-4 data-[orientation=vertical]:self-center"
                  style={{ order: DIVIDER }}
                />
              )}
              {(held?.dom ?? latest).map((name) => {
                const icon = launchbarIcons[name]!;
                return (
                  <Tip key={name} label={name} hotkey={keyOf(name)}>
                    <Toggle
                      data-icon={kind}
                      data-dragging={held?.moved && held.name === name ? '' : undefined}
                      aria-label={name}
                      size="bar"
                      className={`${BAR} data-dragging:text-ink`}
                      // The DOM keeps the order asked for, as VoiceOver reads it; a drag shows its new order by
                      // `order` alone, so the icon pressed stays the node its release lands on.
                      style={{
                        order: (kind === 'actionIcons' ? DIVIDER + 1 : 0) + shown.indexOf(name),
                      }}
                      pressed={icon.pressed}
                      tabIndex={-1}
                      onMouseDown={keepFocus}
                      onPointerDown={(e) => dragIcon(e, kind, name)}
                      // A click with no press behind it (VoiceOver, `detail` 0) always runs the icon.
                      onClick={(e) => (e.detail > 0 && dragMoved.current ? undefined : icon.run())}
                    >
                      {icon.glyph}
                      {hint(name)}
                    </Toggle>
                  </Tip>
                );
              })}
            </Fragment>
          );
        })}
        {/* Out of the row's flow, so the icons stay centred in the window. */}
        <div className="absolute right-3 flex items-center gap-2">
          <span className="max-w-(--launchbar-name) truncate text-small text-pencil" aria-hidden>
            {saved.name}
          </span>
          <Tip label={saved.name}>
            <Button
              type="button"
              // The Notebook's Avatar: a monochrome circle at the Launchbar's right end, as tall as the icons.
              className="relative size-6 rounded-full bg-highlight text-pencil text-label font-[600] [-webkit-app-region:no-drag]"
              aria-label={`Notebook ${saved.name}`}
              aria-keyshortcuts={formatAria(keyOf('Switch Notebook'))}
              tabIndex={-1}
              onMouseDown={keepFocus}
              onClick={(e) => {
                const { left, bottom } = e.currentTarget.getBoundingClientRect();
                void window.neuron.notebookMenu({ x: Math.round(left), y: Math.round(bottom + 4) });
              }}
            >
              {settings.avatar || Array.from(saved.name)[0]?.toUpperCase()}
              {hint('Switch Notebook', 'right')}
            </Button>
          </Tip>
        </div>
      </header>
      {/* Below the Launchbar: the Panes, and the Left sidebar floating over their left edge when called up, or beside them when shown. */}
      <div className="relative flex min-h-0" inert={!!palette}>
        <main className={`flex-1 flex min-w-0 ${settings.pinTabs ? 'ml-(--panes-left)' : ''}`}>
          {split.panes.map((p, i) => {
            const focused = i === split.focus;
            const shows = showingIn(p);
            const act = (action: Action) => dispatch({ type: 'in', pane: i, action });
            // Search in the focused Pane shows its selected result here, over what this Pane shows.
            const searching = split.panes[split.focus]!;
            const peek = !focused && searching.search && !searching.settings;
            const covered =
              shows !== null || p.search || p.settings !== null || p.base !== 'explorer';
            /** The special folders' Views: an Attachment is a Note-shaped row, so opening one goes to the Mac's own app. */
            const PLACE = {
              archive: {
                tree: archive,
                label: 'Archive',
                action: 'Unarchive',
                open: undefined,
                none: 'Nothing in the Archive',
              },
              trash: {
                tree: trashed,
                label: 'Trash',
                action: 'Restore',
                open: undefined,
                none: 'The Trash is empty',
              },
              attachments: {
                tree: attachments,
                label: 'Attachments',
                none: 'No Attachments. Paste or drop a file into a Note to add one.',
                action: undefined,
                open: (path: string) => void window.neuron.openAttachment(path),
              },
            };
            return (
              <Fragment key={i}>
                {i > 0 && (
                  // The line between Panes, dragged to resize them.
                  <div
                    className="flex-none flex justify-center w-[11px] cursor-col-resize touch-none after:w-px after:bg-rule hover:after:bg-pencil"
                    onPointerDown={resize}
                    onDoubleClick={() => {
                      setWidth(0.5);
                      void window.neuron.saveWidth(0.5);
                    }}
                  />
                )}
                {/* A click anywhere in the unfocused Pane focuses it. */}
                <section
                  className="relative flex-[1_1_0] min-w-0 min-h-0"
                  aria-label={split.panes.length > 1 ? (i ? 'Right Pane' : 'Left Pane') : undefined}
                  data-pane={i}
                  style={{ flexGrow: split.panes.length === 1 ? 1 : i ? 1 - width : width }}
                  onMouseDownCapture={() => focused || peek || dispatch({ type: 'switchPane' })}
                >
                  <Explorer
                    tree={tree}
                    saved={saved}
                    selected={p.selected}
                    paths={p.paths}
                    anchor={p.anchor}
                    onSelect={(path, several) => act({ type: 'select', path, ...several })}
                    onOpen={(path) => act({ type: 'open', path })}
                    covered={covered}
                    focused={focused}
                    draft={focused ? draft : null}
                    onDraft={onDraft}
                    renaming={focused ? renaming : null}
                    onRename={onRename}
                    onUnfolded={window.neuron.saveUnfolded}
                    moved={moved}
                    fold={fold?.pane === i ? fold : null}
                    // An empty Notebook has only its empty state, even while a first draft is typed.
                    header={
                      tree?.children.length ? (unfolded) => explorerHeader(p, unfolded) : undefined
                    }
                    menu={menuOf('explorer')}
                    onDrop={(paths, folder) => void relocate(paths, 'move', folder)}
                  />
                  {tree?.children.length === 0 && !covered && !(focused && draft) && (
                    <div className="absolute inset-0">
                      <div
                        className={`${column} px-4 py-16 flex flex-col items-center gap-3 text-center`}
                      >
                        <p className="m-0 text-title">No Notes yet</p>
                        <p className="m-0 text-pencil">
                          Notes you write here are Markdown files in this folder.
                        </p>
                        <p className="m-0 flex gap-2">
                          <Button
                            type="button"
                            variant="filled"
                            size="action"
                            onClick={() => run(commands.find((c) => c.name === 'New Note')!)}
                          >
                            New Note
                            {keyOf('New Note') && (
                              <Kbd
                                aria-hidden
                                className="ml-2 bg-transparent border-paper text-paper"
                              >
                                {format(keyOf('New Note')!, { separatorToken: '' }) as string}
                              </Kbd>
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="bordered"
                            size="action"
                            onClick={() => run(commands.find((c) => c.name === 'Command palette')!)}
                          >
                            All Commands
                            {keyOf('Command palette') && (
                              <Kbd aria-hidden className="ml-2">
                                {
                                  format(keyOf('Command palette')!, {
                                    separatorToken: '',
                                  }) as string
                                }
                              </Kbd>
                            )}
                          </Button>
                        </p>
                      </div>
                    </div>
                  )}
                  {(p.base === 'archive' || p.base === 'trash' || p.base === 'attachments') && (
                    <div className="absolute inset-0 bg-paper">
                      {PLACE[p.base].tree?.children.length ? (
                        <Explorer
                          key={p.base}
                          tree={PLACE[p.base].tree}
                          saved={NOTHING_UNFOLDED}
                          selected={p.selected}
                          paths={p.paths}
                          anchor={p.anchor}
                          onSelect={(path, several) => act({ type: 'select', path, ...several })}
                          onOpen={PLACE[p.base].open ?? ((path) => act({ type: 'open', path }))}
                          covered={shows !== null || p.search || p.settings !== null}
                          focused={focused}
                          draft={null}
                          onDraft={ignore}
                          renaming={null}
                          onRename={ignore}
                          label={PLACE[p.base].label}
                          action={PLACE[p.base].action}
                          menu={menuOf(p.base)}
                        />
                      ) : (
                        <div className={`${column} px-4 py-6`}>
                          <Item className={`${empty} justify-center`}>{PLACE[p.base].none}</Item>
                        </div>
                      )}
                    </div>
                  )}
                  {p.base === 'bookmarks' && (
                    <Bookmarks
                      rows={bookmarkList}
                      selected={p.selectedBookmark}
                      onSelect={(path) => act({ type: 'select', path })}
                      onOpen={(path) => act({ type: 'open', path })}
                      covered={shows !== null || p.search || p.settings !== null}
                      focused={focused}
                      menu={menuOf('bookmarks')}
                    />
                  )}
                  {/* Under Search or Settings the Editor unmounts (saving its Note); its state is kept in `states` and it takes focus again on return. */}
                  {shows !== null && !p.search && !p.settings && isTodo(shows) && (
                    <TaskList
                      path={shows}
                      focused={focused}
                      todos={todos}
                      saver={saver}
                      unwritten={unwritten.has(shows)}
                      readOnly={putAway(shows)}
                      onUnreadable={onUnreadable}
                      onTitle={onTodoTitle}
                      listRef={taskLists[i]!}
                      onCommand={(name) => run(commands.find((c) => c.name === name)!)}
                      shortcutOf={keyOf}
                      menu={{ held, onOpenChange: onMenuOpenChange }}
                      findFile={fileFor(shows)}
                      readFiles={loadFiles}
                      onAttached={onAttached}
                      onRefused={onRefused}
                    />
                  )}
                  {shows !== null && !p.search && !p.settings && !isJson(shows) && (
                    <Editor
                      path={shows}
                      focused={focused}
                      states={states}
                      todos={todos}
                      onUnreadable={onUnreadable}
                      saver={saver}
                      liveRef={lives[i]!}
                      find={focused ? find : undefined}
                      onEdit={onEdit}
                      unwritten={unwritten.has(shows)}
                      onTitle={onTitle}
                      links={links}
                      onAttached={onAttached}
                      onRefused={onRefused}
                      jump={focused ? jump : null}
                      onFollow={(link, from) => void onFollow(i, link, from)}
                      onCommand={(name, code) =>
                        run(
                          commands.find((c) => c.name === name)!,
                          code,
                        )
                      }
                      shortcutOf={keyOf}
                      readOnly={putAway(shows)}
                    />
                  )}
                  {/* Kept while it has a query, hidden under an opened result, so it comes back as it was left. */}
                  {(p.search || p.query) && (
                    <Search
                      shown={p.search && !p.settings}
                      focused={focused}
                      query={p.query}
                      onQuery={(text) => act({ type: 'query', text })}
                      onOpen={openBeside}
                      onBeside={openBeside}
                      onClose={() => act({ type: 'esc' })}
                      onSelect={setPeeked}
                    />
                  )}
                  {peek && (
                    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
                    <div
                      className="search-peek absolute inset-0 overflow-auto bg-paper"
                      // A scroller is a Tab stop by default; the Peek stays out of the focus order.
                      tabIndex={-1}
                      // Clicking or scrolling the Peek leaves the cursor in Search's field.
                      onMouseDown={keepFocus}
                    >
                      {peeked && isTodo(peeked) && (
                        <TaskPeek
                          path={peeked}
                          modified={modifiedOf(listing, peeked)}
                          findFile={fileFor(peeked)}
                        />
                      )}
                      {peeked && !isTodo(peeked) && (
                        <Peek
                          path={peeked}
                          modified={modifiedOf(listing, peeked)}
                          query={findQuery(searching.query)}
                          links={links}
                        />
                      )}
                    </div>
                  )}
                  {p.settings === 'themes' && (
                    <ThemesView
                      name={settings.theme}
                      read={themeRead}
                      scheme={schemeOf(themeRead.theme)}
                      themes={choices.theme}
                      choiceLocked={loaded.problem !== null}
                      onChoose={(name) => void saveSettings({ theme: name })}
                      onEdit={themeColours.change}
                      onSample={() =>
                        void window.neuron
                          .saveThemeSample(settings.theme)
                          .catch((e) => setQuiet({ text: `Couldn’t save the Theme: ${whyNot(e)}` }))
                      }
                      onClose={closeSettings}
                    />
                  )}
                  {p.settings === 'settings' && (
                    <SettingsView
                      loaded={loaded}
                      commands={commands}
                      themeRead={themeRead}
                      update={update}
                      themes={choices.theme}
                      onSave={saveSettings}
                      onClose={closeSettings}
                    />
                  )}
                  {/* The only mark of the focused Pane; the other stays in full ink to read. */}
                  {focused && split.panes.length > 1 && (
                    <div
                      aria-hidden
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-12 h-0.5 rounded-full bg-lit pointer-events-none"
                    />
                  )}
                </section>
              </Fragment>
            );
          })}
        </main>
        {/* The Drawing board fills the window below the Launchbar, right of a shown Left sidebar, over the one Pane (spec section 26). */}
        {drawing !== null && (
          <div className={`absolute inset-y-0 right-0 ${panesLeft} bg-paper`}>
            <Suspense fallback={null}>
              <DrawingBoard
                key={drawing}
                path={drawing}
                title={titleOf(drawing)}
                scheme={scheme}
                saver={saver}
                // The Shortcuts that work now, and the dead ones; a Drawing shows, so no Note can change under it.
                // oxlint-disable-next-line react/refs -- as for the palette below
                commands={commands.filter((c) => works(c) || c.board === 'dead')}
                onRun={run}
                onAway={() => run(commands.find((c) => c.name === 'Put away')!)}
                readOnly={putAway(drawing)}
                unwritten={unwritten}
                onDrawn={onDrawn}
                changedOnDisk={changedOnDisk}
                onConflicted={setConflicted}
              />
            </Suspense>
          </div>
        )}
        {/* One live region, always there, so VoiceOver reads each notice as it appears. One line under another, so two at once never print over each other; the strip lets clicks through beside them. */}
        <output
          className={`notices pointer-events-none absolute right-0 bottom-2.5 ${panesLeft} flex flex-col items-center gap-1 px-4`}
        >
          {loaded.problem && !failed && (
            <span className={NOTICE}>
              {loaded.problem === 'invalid'
                ? 'Settings file isn’t valid JSON; using the defaults.'
                : 'Settings file is from a newer Neuron; changes aren’t saved.'}
            </span>
          )}
          {failed ? (
            <span className={NOTICE}>
              Couldn’t save. Your text is kept and saving will try again as you type.
            </span>
          ) : quiet ? (
            <span className={NOTICE} key={quiet.text}>
              {quiet.text}
              {quiet.undo && (
                <>
                  {' · '}
                  <Button
                    type="button"
                    className="underline cursor-pointer"
                    onMouseDown={keepFocus}
                    onClick={() => void undo()}
                  >
                    Undo
                  </Button>
                </>
              )}
            </span>
          ) : (
            // Only a whole Notebook's worth: a few files fetched again after cloud sync took them away says nothing.
            downloading &&
            downloading.total >= MANY_DOWNLOADS &&
            !conflicted && (
              <span className={`${NOTICE} tabular-nums`}>
                Downloading your Notebook: {downloading.done} of {downloading.total}
              </span>
            )
          )}
          {conflicted && (
            <span className={NOTICE}>
              Changed elsewhere: your{' '}
              {isDrawing(conflicted) ? 'drawing' : isTodo(conflicted) ? 'changes are' : 'typing'}{' '}
              {isTodo(conflicted) ? '' : 'is '}kept in “{titleOf(conflicted)}”.
            </span>
          )}
        </output>
        {/* The left edge: the pointer here calls up the Left sidebar. */}
        <div
          className="absolute inset-y-0 left-0 w-2"
          onMouseEnter={(e) => {
            // Only a pointer that moves here calls it up. One that came from the Left sidebar, which overlaps the edge,
            // is over a floating one still or had it hidden from under it; one that came from the body had what
            // covered the edge, as the palette does, close under it.
            const from = e.relatedTarget;
            if (from instanceof Node && sidebarRef.current?.contains(from))
              clearTimeout(leaving.current);
            else if (e.nativeEvent.relatedTarget !== document.body) overSidebar.onMouseEnter();
          }}
          onMouseLeave={overSidebar.onMouseLeave}
        />
        {/* Shows and hides the Left sidebar: one icon beside the traffic lights, shown whether the Left sidebar is or not, placed from where the window says they are. The lights do not follow the Zoom, so the icon is drawn against it and keeps its place and size beside them. */}
        <Tip label="Show / hide Left sidebar" hotkey={keyOf('Show / hide Left sidebar')}>
          <Toggle
            size="icon"
            className="fixed z-40 text-graphite hover:text-ink aria-pressed:bg-transparent aria-pressed:text-graphite aria-pressed:hover:text-ink [-webkit-app-region:no-drag]"
            style={{ zoom: 100 / settings.zoom, ...pinPlace(lights) }}
            aria-label="Show / hide Left sidebar"
            pressed={settings.pinTabs}
            tabIndex={-1}
            onMouseDown={keepFocus}
            // It lies over the Left sidebar but outside it: the pointer on it keeps a floating one shown, and does not call up a hidden one.
            onMouseEnter={() => clearTimeout(leaving.current)}
            onMouseLeave={overSidebar.onMouseLeave}
            onPressedChange={() =>
              run(commands.find((c) => c.name === 'Show / hide Left sidebar')!)
            }
          >
            {createElement(iconOf('Show / hide Left sidebar'), ICON)}
          </Toggle>
        </Tip>
        <nav
          ref={sidebarRef}
          // Hidden by opacity, not unmounted, so VoiceOver can still reach the Tabs.
          // A panel 4px in from the window's top, left and bottom, in the window's own paper with a 1px rule and 8px
          // corners, over the Launchbar: the traffic lights sit inside it and its content starts below them, at a small
          // Zoom too (4 points below the lights, which keep their size whatever the Zoom). Floating, the Float shadow too.
          className={`fixed top-1 bottom-1 left-1 z-30 w-(--left-sidebar-width) px-2 pb-2 [-webkit-app-region:no-drag] flex flex-col text-small bg-paper border border-solid border-rule rounded-float ${settings.pinTabs ? '' : 'shadow-float'} ${
            hover || draggingWidth !== null || settings.pinTabs
              ? ''
              : 'opacity-0 pointer-events-none'
          }`}
          style={{ paddingTop: sidebarTop(lights, settings.zoom) }}
          aria-label="Left sidebar"
          {...overSidebar}
        >
          {/* The right edge, dragged to set the width as the line between Panes is; a double-click resets it. */}
          <div
            className="absolute inset-y-0 -right-[5px] z-10 w-[9px] cursor-col-resize touch-none"
            onPointerDown={resizeSidebar}
            onDoubleClick={() => saveSettings({ tabListWidth: DEFAULTS.tabListWidth })}
          />
          {/* The Tab list's heading, its left edge in line with the numbers. It stays put, and shows with no Tab
              open too, so the first Tab does not move the list. */}
          <h2
            id="tab-list-heading"
            className="shrink-0 mt-1 mx-0 mb-1.5 px-1 truncate text-pencil text-label font-semibold"
          >
            Tabs
          </h2>
          {/* The Tabs scroll; the heading above and the places below stay put. */}
          {nav.tabs.length ? (
            <ol
              className="flex-1 min-h-0 overflow-y-auto m-0 p-0 list-none"
              aria-labelledby="tab-list-heading"
            >
              {/* Newest opened at the top, as Tab 1; `tabs` keeps the order they were opened. */}
              {nav.tabs.toReversed().map((path, j) => {
                const i = nav.tabs.length - 1 - j;
                const n = j + 1;
                return (
                  <li
                    key={path}
                    // Split: both visible Notes in full ink, the focused one in bold.
                    className={
                      i === nav.active
                        ? split.panes.length > 1
                          ? 'group flex items-center rounded-row bg-highlight text-ink font-[600]'
                          : 'group flex items-center rounded-row bg-highlight text-ink'
                        : visible.includes(path)
                          ? 'group flex items-center rounded-row text-ink'
                          : 'group flex items-center rounded-row text-pencil'
                    }
                  >
                    <Button
                      className="flex-1 min-w-0 justify-start gap-2 px-1 py-[3px] text-left"
                      tabIndex={-1}
                      aria-current={i === nav.active ? 'page' : undefined}
                      aria-keyshortcuts={formatAria(keyOf(`Go to Tab ${n}`))}
                      onMouseDown={keepFocus}
                      onClick={() => {
                        dispatch({ type: 'switchTo', n });
                        setHover(false);
                      }}
                    >
                      {/* While ⌘ is held, the number becomes its Shortcut, in a fixed width so the Title stays put. */}
                      {hinting && keyOf(`Go to Tab ${n}`) ? (
                        <span className="w-6 shrink-0 flex" aria-hidden>
                          <Kbd className="-my-px h-auto px-px leading-[inherit]">
                            {format(keyOf(`Go to Tab ${n}`)!, { separatorToken: '' }) as string}
                          </Kbd>
                        </span>
                      ) : (
                        <span className="w-6 shrink-0 text-graphite tabular-nums">{n}</span>
                      )}
                      {createElement(fileIcon(path), {
                        size: 14,
                        strokeWidth: 2,
                        'aria-hidden': true,
                        className: visible.includes(path) ? 'text-pencil' : 'text-graphite',
                      })}
                      <span className="min-w-0 overflow-hidden text-ellipsis">{titleOf(path)}</span>
                      {/* The icon says "drawing" to the eye; only "conflicted copy" stays as a word. */}
                      {detailOf(path) && (
                        <ItemDescription className={isConflicted(path) ? undefined : 'sr-only'}>
                          {detailOf(path)}
                        </ItemDescription>
                      )}
                    </Button>
                    <Button
                      // Hidden by opacity, not visibility, so VoiceOver can still reach it.
                      className="px-1 py-[3px] opacity-0 group-hover:opacity-100"
                      aria-label={`Close ${titleOf(path)}`}
                      tabIndex={-1}
                      onMouseDown={keepFocus}
                      onClick={() => dispatch({ type: 'closeTab', path })}
                    >
                      <X size={12} strokeWidth={1.5} aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="flex-1 min-h-0 m-0 px-1 py-[3px] truncate text-graphite">Nothing open</p>
          )}
          <Separator className="my-2" />
          {PLACES.map(([view, name, Icon]) => (
            <Button
              key={view}
              className={`w-full justify-start gap-2 px-1 py-[3px] text-left rounded-row ${
                nav.base === view
                  ? 'bg-highlight text-ink'
                  : 'group/place text-pencil hover:bg-code-paper hover:text-ink'
              }`}
              tabIndex={-1}
              aria-current={nav.base === view ? 'page' : undefined}
              onMouseDown={keepFocus}
              onClick={() => {
                dispatch({ type: 'icon', view });
                setHover(false);
              }}
            >
              <span className="w-6 shrink-0 flex text-graphite group-hover/place:text-ink">
                <Icon {...ICON} />
              </span>
              {name}
            </Button>
          ))}
        </nav>
      </div>
      {onboarding && <Onboarding onTheme={setOnboardingTheme} onClose={stopOnboarding} />}
      {palette && (
        <Palette
          notes={entries}
          // The palette is open already; running it from there would only close it.
          // oxlint-disable-next-line react/refs -- opening the palette renders afresh, and the open Note cannot change while it is open
          commands={commands.flatMap((c) =>
            c.name === 'Command palette' || !applies(c)
              ? []
              : [
                  {
                    ...c,
                    name: paletteName(c, notebook()),
                    // A Shortcut that does not work here is not shown.
                    shortcut: c.keyWhen && !c.keyWhen(nav) ? undefined : c.shortcut,
                  },
                ],
          )}
          recent={recent}
          onOpen={(path) => {
            setPalette(false);
            dispatch({ type: 'open', path });
          }}
          onBeside={
            drawing === null
              ? (path) => {
                  setPalette(false);
                  beside(path);
                }
              : undefined
          }
          onRun={run}
          onCreate={(title) => {
            setPalette(false);
            void window.neuron.createNote('', title, created(new Date())).then(
              (made) => {
                acted(made);
                dispatch({ type: 'open', path: made.path });
              },
              (e: unknown) =>
                setQuiet({
                  text: `Couldn’t create ${title}: ${whyNot(e)}`,
                }),
            );
          }}
          onSearch={(text) => {
            setPalette(false);
            dispatch({ type: 'search' });
            dispatch({ type: 'query', text });
          }}
          choice={
            palette === 'conflicted'
              ? {
                  options: entries
                    .filter((note) => isConflicted(note.path))
                    .map((note) => ({
                      label: note.path.slice(0, -EXTENSIONS[kindOf(note.path)!].length),
                      value: note.path,
                    })),
                  icon: fileIcon,
                  current: '',
                  onPick: (path) => {
                    setPalette(false);
                    dispatch({ type: 'open', path });
                  },
                }
              : typeof palette === 'object' && tree
                ? {
                    options: foldersOf(tree, palette.move),
                    icon: () => FolderIcon,
                    first: { label: 'Notebook root', value: '' },
                    onPick: (folder) => {
                      setPalette(false);
                      void relocate(palette.move, 'move', folder);
                    },
                    onCreate: (name) => {
                      setPalette(false);
                      void window.neuron.createFolder('', name).then(
                        (made) => {
                          acted(made);
                          return relocate(palette.move, 'move', made.path);
                        },
                        () => setQuiet({ text: `Couldn’t create ${name}` }),
                      );
                    },
                  }
                : typeof palette === 'string'
                  ? {
                      options: choices[palette],
                      icon: () => iconOf('Switch theme'),
                      current: settings[palette],
                      onPreview: (value) => setPreview({ [palette]: value }),
                      onPick: (value) => {
                        setPalette(false);
                        // The preview stays until the saved file says the same, so nothing flickers.
                        void saveSettings({ [palette]: value }).finally(() => setPreview({}));
                      },
                    }
                  : undefined
          }
          onClose={closePalette}
        />
      )}
    </div>
  );
}

/** Whether Onboarding's overlay is open. The Add Notebook Command and the menu open it. */
function useOnboarding(open = false) {
  const [onboarding, setOnboarding] = useState(open);
  const start = useCallback(() => setOnboarding(true), []);
  const stop = useCallback(() => setOnboarding(false), []);
  useEffect(() => window.neuron.onOnboard(start), [start]);
  return [onboarding, start, stop] as const;
}

/** A window with no Notebook yet: Onboarding opens by itself, and cancelling leaves this to reopen it. */
export function AddNotebook() {
  const [theme, setTheme] = useState<Theme | null>(null);
  useLook(theme ?? STOCK);
  const [onboarding, start, stop] = useOnboarding(true);
  return (
    <div className="grid grid-rows-[40px_1fr] h-screen">
      <header className="relative flex justify-center items-center gap-1 [-webkit-app-region:drag]" />
      <main className="flex flex-col items-center justify-center gap-2 text-pencil">
        {!onboarding && (
          <>
            <p>Neuron opens a folder of Markdown Notes as a Notebook.</p>
            <Button type="button" variant="filled" size="action" onClick={start}>
              Add Notebook…
            </Button>
          </>
        )}
      </main>
      {onboarding && <Onboarding onTheme={setTheme} onClose={stop} />}
    </div>
  );
}
