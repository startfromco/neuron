/**
 * The Command registry (spec section 12). Every action is a Command here: the window binds each
 * Shortcut with TanStack Hotkeys and the Command palette lists every Command whose `when` holds.
 *
 * To add a Command, append one entry to `commands`. If it needs more than the navigation model,
 * add what it needs to `Context` and fill it in where App builds the context.
 */
import {
  hasNonModifierKey,
  normalizeHotkey,
  validateHotkey,
  type RegisterableHotkeyChord,
} from '@tanstack/react-hotkeys';
import { redo, selectAll, undo } from '@codemirror/commands';
import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import {
  AppWindow,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Bold,
  BookMarked,
  BookMinus,
  BookOpen,
  BookPlus,
  Bookmark,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  ClipboardType,
  Clock,
  Code,
  Columns2,
  Command as CommandIcon,
  Copy,
  CopyX,
  CornerDownLeft,
  ExternalLink,
  Files,
  FolderInput,
  FolderPlus,
  FolderSearch,
  FolderTree,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Highlighter,
  Italic,
  Link,
  Link2,
  List,
  ListOrdered,
  ListPlus,
  ListRestart,
  ListTodo,
  SquareCheck,
  Minimize2,
  Minus,
  Palette,
  PanelLeft,
  PanelRight,
  Paperclip,
  Pilcrow,
  Rainbow,
  Redo2,
  RefreshCw,
  RemoveFormatting,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Settings,
  Shapes,
  SquareCode,
  SquarePen,
  Strikethrough,
  SwatchBook,
  Table,
  TextCursorInput,
  TextQuote,
  TextSelect,
  Trash,
  Trash2,
  Undo2,
  Unlink,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';
import { codeBlockAt } from './codeBlock';
import * as format from './formatting';
import { insertLink } from './links';
import { bodyStart, readMode, toggleReadMode } from './livePreview';
import { drawingOf, panesOf, type Navigation, type PaneAction, type View } from './navigation';
import { isDrawing, isSearched, isTodo, kindOf } from '../shared/notebook';

/** The Note showing in the Editor. */
export type OpenNote = {
  view: EditorView;
  /** Opens Search in Note and focuses its field. */
  find: () => void;
  /** An archived Note: Read mode only. */
  readOnly?: boolean;
};

/** The Task list showing in a Pane (spec section 27). */
export type OpenTaskList = {
  /** The Todo it shows. */
  path: string;
  /**
   * The current Task: the one last focused, Open or Completed; null when none is. `subtask` when it
   * is a Subtask of it that was: the Commands that complete, delete and move act on that instead.
   * `attachment` when it is one of its Attachments that was, by name.
   */
  task: () => {
    id: string;
    open: boolean;
    subtask?: { open: boolean };
    attachment?: string;
  } | null;
  /** An archived or trashed Todo, or one whose file failed its check: nothing in it can change. */
  readOnly: boolean;
  /** In Read mode: Tasks and Subtasks can still be completed and reopened; other edits need Edit mode. */
  read: boolean;
  /** A New Todo with no file yet: it stays in Edit mode, as nothing in it could be read or completed. */
  unwritten: boolean;
  /** Switches between Read mode and Edit mode. */
  toggleRead: () => void;
  /** What is being typed joins the Todo, with the cursor staying where it is. */
  keep: () => void;
  /** What "Add a task" holds becomes a Task now: the file is about to move, or the window to close. */
  take: () => void;
  /**
   * As `keep`, but every field lets go of what is typed in it, a title only emptied too: the Todo is
   * about to be read again, and nothing typed over the old text may be written over the new.
   * With `gone` its file was deleted, and what "Add a task" holds goes with it.
   */
  letGo: (gone?: boolean) => void;
  /** Completes the current Task. */
  complete: () => void;
  /** Deletes the current Task for good. */
  remove: () => void;
  /** Moves the current Task one place up (`-1`) or down (`1`) among the Open tasks. */
  move: (by: -1 | 1) => void;
  /** Opens the picker on the current Task. */
  setDue: () => void;
  /** Starts an empty Subtask, last under the current Task. */
  addSubtask: () => void;
  /** Asks for files and makes them Attachments of the current Task. */
  addAttachment: () => void;
  /** Takes the current Attachment off its Task; its file stays. */
  removeAttachment: () => void;
};

/** What a copy Command puts on the clipboard, as the quiet line names it. */
export type Copied = 'path' | 'Markdown' | 'code';

/** What a Command can read and do. */
export type Context = {
  /** The focused Pane's navigation. */
  nav: Navigation;
  /** Acts in the focused Pane, or on the Panes. */
  dispatch: (a: PaneAction) => void;
  togglePalette: () => void;
  /** Saves the Notes with changes now, without waiting for autosave's pause. */
  save: () => void;
  /** A new Note at the Notebook root, its Title ready to type. */
  newNote: () => void;
  /** A new Drawing at the Notebook root, on the Drawing board at once. */
  newDrawing: () => void;
  /** A new Todo at the Notebook root, in the Task list at once. */
  newTodo: () => void;
  /** A new Folder row where the user is working, its name ready to type. */
  newFolder: () => void;
  /** Opens the selected row as Enter does: a Note or Drawing in the Pane, an Attachment in the Mac's own app. */
  open: () => void;
  /** Unfolds every Folder in the focused Pane's Explorer (`true`), or folds them all (`false`). */
  foldAll: (open: boolean) => void;
  /** Rename the selected row in place, or the Title of the Note that shows. */
  rename: () => void;
  /** Pick a Folder in the palette and move the selected rows, or the Note that shows, into it. */
  move: () => void;
  /** Archive the selected rows or the Note that shows; in the Archive View, unarchive the selected rows. */
  archive: () => void;
  /** Trash the selected rows or the Note that shows. */
  trash: () => void;
  /** Restore the Note that shows or the rows selected in the Trash View. */
  restore: () => void;
  /** Asks once, then empties the Trash. */
  emptyTrash: () => void;
  /** Undo the last rename, one step only. */
  undo: () => void;
  /** Bookmarks the Note that shows or removes its Bookmark, else the Notes selected in the base View. */
  toggleBookmark: () => void;
  /** Copies the absolute path of the Note or Drawing that shows, and says so on the quiet line. */
  copyPath: () => void;
  /** Puts `text` on the clipboard and says "Copied <what>" on the quiet line. */
  copy: (text: string, what: Copied) => void;
  /** Shows the selected row's file or Folder in Finder. */
  reveal: () => void;
  /** Lists a look Setting's choices in the palette, each previewed while arrowing, or every Conflicted copy to open. */
  choose: (what: 'theme' | 'conflicted') => void;
  /** Turns the Vibrant colours Setting on or off. */
  toggleVibrantColours: () => void;
  /** Zooms the window one step in (`1`) or out (`-1`), or resets it (`0`). */
  zoom: (step: -1 | 0 | 1) => void;
  /** Shows the Left sidebar beside the Panes, or hides it. */
  toggleLeftSidebar: () => void;
  /** Shows the Right sidebar beside the Panes, or hides it. */
  toggleRightSidebar: () => void;
  /** Puts the Launchbar order back to the default. */
  resetLaunchbarOrder: () => void;
  /** Opens Onboarding: choose a folder, see its Special folders, pick a Theme. */
  addNotebook: () => void;
  /** Checks GitHub for a newer release and opens Settings, which says if there is one. */
  checkForUpdates: () => void;
  /** The Note showing in the Editor, in Read mode or Edit mode; null while none shows. */
  note: OpenNote | null;
  /** The Task list showing in the focused Pane; null while none shows. */
  tasks: OpenTaskList | null;
};

/** What a Command's `when` can read of the Notebook besides the navigation model. */
export type Notebook = {
  /** The Note showing in the Editor, in Read mode or Edit mode; null while none shows. */
  note: OpenNote | null;
  /** The Task list showing in the focused Pane; null while none shows. */
  tasks: OpenTaskList | null;
  /** The window is split into two Panes. */
  split: boolean;
  /** What shows sits in the Archive or the Trash. */
  putAway: boolean;
  /** The Notes the Selection holds, a selected Folder counting by the Notes under it. */
  notes: readonly string[];
  /** The Theme has a vibrant colour to show in the list on screen. */
  vibrant: boolean;
};

/** What a right-click on a list lands on: a Note, Drawing or Attachment row, a Folder row, or the space below the rows. */
export type Clicked = 'file' | 'folder' | 'space';

export type Command = {
  /** Fixed: `.neuron/settings.json` maps these names to keys. */
  name: string;
  /** Its icon in the palette, and wherever else the window draws the Command. */
  icon: LucideIcon;
  /** The default Shortcut, in TanStack Hotkeys form (`Mod` is Command on a Mac). */
  shortcut?: RegisterableHotkeyChord;
  /** Where the Command applies; it runs anywhere when left out. */
  when?: (nav: Navigation, notebook: Notebook) => boolean;
  /** Where the Shortcut works, when narrower than `when`. */
  keyWhen?: (nav: Navigation) => boolean;
  /** The Shortcut stays with text fields when one has focus, even with Command held. */
  leaveFields?: true;
  /** The Shortcut works with a text field focused though it holds no Command key: the field is where the Command acts. */
  inFields?: true;
  /** On the Drawing board (spec section 26) the Shortcut stays Neuron's, or does nothing; left out, Excalidraw has the key. */
  board?: 'neuron' | 'dead';
  /** Picked in the palette, it runs with the palette still open: it turns the palette into a choice list. */
  inPalette?: true;
  /** Where the Row menu (spec section 8) offers it, in table order: by View, on a right-clicked file row, Folder row, or the space below the rows. */
  menu?: Partial<Record<View, readonly Clicked[]>>;
  /** Its words in the Row menu when not its name, by View and whether every Note of the Selection is a Bookmark. */
  label?: (view: View, bookmarked: boolean) => string;
  /** Its words in the palette when what it acts on right now makes its name untrue. */
  words?: (notebook: Notebook) => string | undefined;
  /** `code` is the code of the block whose copy icon was clicked; left out, the Command acts at the cursor. */
  run: (c: Context, code?: string) => void;
};

const showing = (nav: Navigation) => nav.active !== null;
const onExplorer = (nav: Navigation) => !showing(nav) && !nav.search && !nav.settings;
/** The row selected in the base View that shows. */
const rowOf = (nav: Navigation) => (nav.base === 'bookmarks' ? nav.selectedBookmark : nav.selected);
/** Several rows are selected in the list that shows: Commands that act on one row do not apply. */
export const several = (nav: Navigation) =>
  !showing(nav) && nav.base !== 'bookmarks' && nav.paths.length > 1;
const inEditor = (_: Navigation, { note }: Notebook) => note !== null;
/** A Drawing shows on the Drawing board (spec section 26). */
const onBoard = (nav: Navigation) => drawingOf(panesOf(nav)) !== null;
/** Archive and Trash on the board: palette rows only, and none for a Drawing already put there. */
const canPutAway = (nav: Navigation, { putAway }: Notebook) => !onBoard(nav) || !putAway;
/** The code block the cursor is in, in either mode: an archived or trashed Note has code to copy too. */
const codeAtCursor = (note: OpenNote | null) =>
  note && codeBlockAt(note.view.state, note.view.state.selection.main.head);
/** A Todo shows in the Task list (spec section 27). */
const onTodo = (nav: Navigation) => showing(nav) && isTodo(nav.tabs[nav.active!]);
/** The current Task of a Task list in Edit mode, when it has one. */
const currentTask = ({ tasks }: Notebook) =>
  tasks && !tasks.readOnly && !tasks.read ? tasks.task() : null;
const onOpenTask = (_: Navigation, notebook: Notebook) => !!currentTask(notebook)?.open;
/** The words of a Task Command while a Subtask is current, which is what it then acts on. */
const forSubtask = (words: string) => (notebook: Notebook) =>
  currentTask(notebook)?.subtask && words;
/** What the palette calls a Command: its name, or what it does to what it would act on now. */
export const paletteName = (command: Command, notebook: Notebook) =>
  command.words?.(notebook) ?? command.name;
const inEditMode = (_: Navigation, { note }: Notebook) =>
  note !== null && !note.view.state.field(readMode);

/** A Command that changes the open Note in Edit mode, as one undoable transaction. */
const edit = (
  name: string,
  icon: LucideIcon,
  transform: (s: EditorState) => TransactionSpec,
  shortcut?: RegisterableHotkeyChord,
): Command => ({
  name,
  icon,
  shortcut,
  when: inEditMode,
  run: (c) => c.note!.view.dispatch(transform(c.note!.view.state)),
});

/** Copy, Cut and Paste as the Edit menu does them, on the open Note. */
const native = (name: string, icon: LucideIcon, action: 'copy' | 'cut' | 'paste'): Command => ({
  name,
  icon,
  when: inEditMode,
  run: (c) => {
    c.note!.view.focus(); // from the palette, the Note's selection is what the action takes
    if (action === 'paste') window.neuron.paste(); // the page may not read the clipboard itself
    else document.execCommand(action);
  },
});

export const commands: Command[] = [
  {
    name: 'Command palette',
    icon: CommandIcon,
    board: 'neuron',
    shortcut: 'Mod+P',
    run: (c) => c.togglePalette(),
  },
  {
    name: 'Explorer',
    icon: FolderTree,
    board: 'neuron',
    shortcut: 'Mod+Shift+E',
    run: (c) => c.dispatch({ type: 'icon', view: 'explorer' }),
  },
  {
    name: 'Bookmarks',
    icon: Bookmark,
    board: 'neuron',
    shortcut: 'Mod+Shift+D',
    run: (c) => c.dispatch({ type: 'icon', view: 'bookmarks' }),
  },
  {
    name: 'Settings',
    icon: Settings,
    board: 'neuron',
    shortcut: 'Mod+,',
    run: (c) => c.dispatch({ type: 'settings' }),
  },
  {
    name: 'Put away',
    icon: Minimize2,
    shortcut: 'Escape',
    // Esc closes Settings, then Search, Note or not.
    when: (nav) => showing(nav) || nav.search || nav.settings !== null,
    run: (c) => c.dispatch({ type: 'esc' }),
  },
  {
    name: 'Close',
    icon: X,
    board: 'neuron',
    shortcut: 'Mod+W',
    when: showing,
    run: (c) => c.dispatch({ type: 'close' }),
  },
  {
    name: 'Search',
    icon: Search,
    board: 'neuron',
    shortcut: 'Mod+Shift+P',
    run: (c) => c.dispatch({ type: 'search' }),
  },
  { name: 'Save now', icon: Save, board: 'neuron', shortcut: 'Mod+S', run: (c) => c.save() },
  {
    name: 'New Note',
    icon: SquarePen,
    board: 'neuron',
    shortcut: 'Mod+N',
    menu: { explorer: ['folder', 'space'] },
    run: (c) => c.newNote(),
  },
  {
    name: 'New Drawing',
    icon: Shapes,
    board: 'neuron',
    shortcut: 'Mod+Alt+N',
    menu: { explorer: ['folder', 'space'] },
    run: (c) => c.newDrawing(),
  },
  {
    name: 'New Todo',
    icon: ListTodo,
    board: 'neuron',
    // ⌃⌘N; the type knows Mod with Control only the other way round.
    shortcut: 'Mod+Control+N' as RegisterableHotkeyChord,
    menu: { explorer: ['folder', 'space'] },
    run: (c) => c.newTodo(),
  },
  {
    name: 'New Folder',
    icon: FolderPlus,
    board: 'neuron',
    shortcut: 'Mod+Shift+N',
    menu: { explorer: ['folder', 'space'] },
    run: (c) => c.newFolder(),
  },
  {
    name: 'Expand all Folders',
    icon: ChevronsUpDown,
    menu: { explorer: ['space'] },
    when: (nav) => onExplorer(nav) && nav.base === 'explorer',
    run: (c) => c.foldAll(true),
  },
  {
    name: 'Collapse all Folders',
    icon: ChevronsDownUp,
    menu: { explorer: ['space'] },
    when: (nav) => onExplorer(nav) && nav.base === 'explorer',
    run: (c) => c.foldAll(false),
  },
  {
    // Enter opens the row in the list itself; this row serves the palette and the Row menu.
    name: 'Open',
    icon: CornerDownLeft,
    menu: {
      explorer: ['file'],
      bookmarks: ['file'],
      attachments: ['file'],
      archive: ['file'],
      trash: ['file'],
    },
    when: (nav) =>
      onExplorer(nav) &&
      !several(nav) &&
      rowOf(nav) !== null &&
      (nav.base === 'attachments' || kindOf(rowOf(nav)!) !== null),
    run: (c) => c.open(),
  },
  {
    // Search and the palette take Command+Enter on their own selection.
    name: 'Open in other Pane',
    icon: PanelRight,
    menu: { explorer: ['file'], bookmarks: ['file'] },
    shortcut: 'Mod+Enter',
    when: (nav) => onExplorer(nav) && isSearched(rowOf(nav)) && !several(nav),
    run: (c) => c.dispatch({ type: 'beside', action: { type: 'open', path: rowOf(c.nav)! } }),
  },
  {
    name: 'Rename',
    icon: TextCursorInput,
    menu: { explorer: ['file', 'folder'] },
    board: 'neuron',
    shortcut: 'Mod+Shift+R',
    // Rows are renamed in place in the Explorer only; a Todo's Title is locked in Read mode.
    when: (nav, { tasks }) =>
      !nav.search &&
      !nav.settings &&
      (showing(nav) || nav.base === 'explorer') &&
      !several(nav) &&
      !(onTodo(nav) && tasks?.read),
    run: (c) => c.rename(),
  },
  {
    name: 'Move',
    icon: FolderInput,
    inPalette: true,
    menu: { explorer: ['file', 'folder'] },
    when: (nav) => (showing(nav) || nav.selected !== null) && !nav.search && !nav.settings,
    run: (c) => c.move(),
  },
  {
    name: 'Toggle Bookmark',
    icon: Bookmark,
    menu: { explorer: ['file'], bookmarks: ['file'] },
    label: (_view, bookmarked) => (bookmarked ? 'Remove Bookmark' : 'Bookmark'),
    shortcut: 'Mod+D',
    when: (nav, { notes }) =>
      !nav.search &&
      !nav.settings &&
      // A Selection of several skips its Drawings, so it needs a Note.
      (several(nav)
        ? notes.length > 0
        : !isDrawing(showing(nav) ? nav.tabs[nav.active!] : rowOf(nav))),
    run: (c) => c.toggleBookmark(),
  },
  {
    name: 'Archive',
    icon: Archive,
    menu: { explorer: ['file', 'folder'], archive: ['file', 'folder'] },
    // In the Archive View the same Command unarchives.
    label: (view) => (view === 'archive' ? 'Unarchive' : 'Archive'),
    board: 'neuron',
    shortcut: 'Mod+Shift+A',
    when: (nav, notebook) =>
      (showing(nav) || nav.selected !== null) &&
      nav.base !== 'trash' &&
      !nav.search &&
      !nav.settings &&
      canPutAway(nav, notebook),
    keyWhen: (nav) => !onBoard(nav),
    run: (c) => c.archive(),
  },
  {
    name: 'Show Attachments',
    icon: Paperclip,
    run: (c) => c.dispatch({ type: 'icon', view: 'attachments' }),
  },
  {
    name: 'Show Archive',
    icon: Archive,
    run: (c) => c.dispatch({ type: 'icon', view: 'archive' }),
  },
  {
    name: 'Trash',
    icon: Trash,
    menu: { explorer: ['file', 'folder'] },
    board: 'dead',
    shortcut: 'Mod+Backspace',
    // A single Note cannot be deleted from the Trash.
    when: (nav, notebook) =>
      (showing(nav) || nav.selected !== null) &&
      nav.base !== 'trash' &&
      !nav.search &&
      !nav.settings &&
      canPutAway(nav, notebook),
    // Command+Backspace in the Editor deletes to the start of the line.
    keyWhen: (nav) => !showing(nav),
    leaveFields: true,
    run: (c) => c.trash(),
  },
  {
    name: 'Restore',
    icon: ArchiveRestore,
    menu: { trash: ['file', 'folder'] },
    when: (nav) => nav.base === 'trash' && !nav.search && !nav.settings,
    run: (c) => c.restore(),
  },
  {
    name: 'Reveal in Finder',
    icon: FolderSearch,
    menu: {
      explorer: ['file', 'folder'],
      bookmarks: ['file'],
      attachments: ['file'],
      archive: ['file', 'folder'],
      trash: ['file', 'folder'],
    },
    when: (nav) => onExplorer(nav) && rowOf(nav) !== null,
    run: (c) => c.reveal(),
  },
  { name: 'Show Trash', icon: Trash, run: (c) => c.dispatch({ type: 'icon', view: 'trash' }) },
  { name: 'Empty Trash', icon: Trash2, run: (c) => c.emptyTrash() },
  {
    name: 'Undo',
    icon: Undo2,
    shortcut: 'Mod+Z',
    when: onExplorer,
    leaveFields: true,
    run: (c) => c.undo(),
  },
  {
    name: 'Split',
    icon: Columns2,
    board: 'dead',
    shortcut: 'Mod+\\',
    when: (nav) => !onBoard(nav),
    run: (c) => c.dispatch({ type: 'split' }),
  },
  {
    name: 'Switch Pane',
    icon: ArrowLeftRight,
    board: 'dead',
    shortcut: 'Mod+Shift+\\' as RegisterableHotkeyChord,
    when: (_nav, { split }) => split,
    run: (c) => c.dispatch({ type: 'switchPane' }),
  },
  {
    name: 'Close other Tabs',
    icon: CopyX,
    when: (nav) => showing(nav) && nav.tabs.length > 1,
    run: (c) => c.dispatch({ type: 'closeOthers' }),
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Command => ({
    name: `Go to Tab ${n}`,
    icon: Hash,
    board: 'neuron',
    shortcut: `Mod+${n}` as RegisterableHotkeyChord,
    when: (nav) => nav.tabs.length >= n,
    run: (c) => c.dispatch({ type: 'switchTo', n }),
  })),
  {
    name: 'Next Tab',
    icon: ArrowRight,
    board: 'neuron',
    shortcut: 'Control+Tab',
    when: (nav) => nav.tabs.length > 0,
    run: (c) => c.dispatch({ type: 'step', by: 1 }),
  },
  {
    name: 'Previous Tab',
    icon: ArrowLeft,
    board: 'neuron',
    shortcut: 'Control+Shift+Tab',
    when: (nav) => nav.tabs.length > 0,
    run: (c) => c.dispatch({ type: 'step', by: -1 }),
  },
  {
    name: 'Switch Read mode and Edit mode',
    icon: BookOpen,
    board: 'dead',
    shortcut: 'Mod+E',
    when: (_, { note, tasks }) =>
      (note !== null && !note.readOnly) || (tasks !== null && !tasks.readOnly && !tasks.unwritten),
    run: ({ note, tasks }) => {
      if (note) {
        note.view.dispatch({ effects: toggleReadMode.of(null) });
        if (!note.view.state.readOnly) note.view.focus();
      } else {
        tasks!.toggleRead();
      }
    },
  },
  {
    name: 'Search in Note',
    icon: Search,
    shortcut: 'Mod+F',
    when: inEditor,
    run: (c) => c.note!.find(),
  },
  {
    name: 'Copy Path',
    icon: Link2,
    // ⌥⌘C, Finder's Copy as Pathname. On the Drawing board it takes the key from Excalidraw's Copy styles.
    board: 'neuron',
    shortcut: 'Mod+Alt+C',
    when: (nav, notebook) => inEditor(nav, notebook) || onBoard(nav) || onTodo(nav),
    run: (c) => c.copyPath(),
  },
  {
    name: 'Copy Markdown',
    icon: Copy,
    shortcut: 'Mod+Alt+Shift+C',
    when: inEditor,
    // The body as written, without the Frontmatter or the blank lines under it.
    run: ({ note, copy }) => {
      const { state } = note!.view;
      copy(state.sliceDoc(state.field(bodyStart)).replace(/^\n+/, ''), 'Markdown');
    },
  },
  {
    name: 'Copy Code block',
    icon: Copy,
    when: (_, { note }) => codeAtCursor(note) !== null,
    // The code as written, without the fences, the language name, or a list's or quote's indentation.
    // The icon on a block hands over that block's code, wherever the cursor is.
    run: ({ note, copy }, code = codeAtCursor(note)?.code) => {
      if (code !== undefined) copy(code, 'code');
    },
  },
  {
    // Command+Enter in the Task list is the list's own key, as in Search and the palette.
    name: 'Complete Task',
    icon: SquareCheck,
    when: onOpenTask,
    words: (notebook) => {
      const subtask = currentTask(notebook)?.subtask;
      return subtask && (subtask.open ? 'Complete Subtask' : 'Reopen Subtask');
    },
    run: (c) => c.tasks!.complete(),
  },
  // These three are the Task menu's (spec section 27), with Delete Task.
  {
    name: 'Set Due date',
    icon: Clock,
    when: onOpenTask,
    run: (c) => c.tasks!.setDue(),
  },
  {
    name: 'Add Subtask',
    icon: ListPlus,
    when: onOpenTask,
    run: (c) => c.tasks!.addSubtask(),
  },
  {
    name: 'Add Attachment',
    icon: Paperclip,
    when: onOpenTask,
    run: (c) => c.tasks!.addAttachment(),
  },
  {
    // On a chip in the Task list Backspace runs it: a key of the chip's own, as Command+Enter is the list's.
    name: 'Remove Attachment',
    icon: Unlink,
    when: (_, notebook) => currentTask(notebook)?.attachment !== undefined,
    run: (c) => c.tasks!.removeAttachment(),
  },
  {
    // With Shift: Command+Backspace deletes to the start of the line in a Task, as in the Editor.
    name: 'Delete Task',
    icon: Trash2,
    shortcut: 'Mod+Shift+Backspace',
    when: (_, notebook) => currentTask(notebook) !== null,
    words: forSubtask('Delete Subtask'),
    run: (c) => c.tasks!.remove(),
  },
  {
    name: 'Move Task up',
    icon: ArrowUp,
    shortcut: 'Alt+ArrowUp',
    inFields: true,
    when: onOpenTask,
    words: forSubtask('Move Subtask up'),
    run: (c) => c.tasks!.move(-1),
  },
  {
    name: 'Move Task down',
    icon: ArrowDown,
    shortcut: 'Alt+ArrowDown',
    inFields: true,
    when: onOpenTask,
    words: forSubtask('Move Subtask down'),
    run: (c) => c.tasks!.move(1),
  },
  edit('Format: Bold', Bold, format.bold, 'Mod+B'),
  edit('Format: Italic', Italic, format.italic, 'Mod+I'),
  edit('Format: Strikethrough', Strikethrough, format.strikethrough, 'Mod+Shift+X'),
  edit('Format: Highlight', Highlighter, format.highlight, 'Mod+Shift+H'),
  edit('Format: Code', Code, format.code, 'Mod+Shift+C'),
  edit('Format: Clear formatting', RemoveFormatting, format.clearFormatting),
  edit('Paragraph: Bullet list', List, format.paragraph('bullet'), 'Mod+Shift+8'),
  edit('Paragraph: Numbered list', ListOrdered, format.paragraph('numbered'), 'Mod+Shift+7'),
  edit('Paragraph: Task list', ListTodo, format.paragraph('task'), 'Mod+Shift+9'),
  ...[Heading1, Heading2, Heading3, Heading4, Heading5, Heading6].map((icon, i) =>
    edit(
      `Paragraph: Heading ${i + 1}`,
      icon,
      format.heading(i + 1),
      `Mod+Alt+${i + 1}` as RegisterableHotkeyChord,
    ),
  ),
  edit('Paragraph: Body', Pilcrow, format.paragraph('body'), 'Mod+Alt+0'),
  edit('Paragraph: Quote', TextQuote, format.paragraph('quote')),
  edit('Insert: Table', Table, format.table),
  edit('Insert: Horizontal rule', Minus, format.horizontalRule),
  edit('Insert: Code block', SquareCode, format.codeBlock),
  {
    name: 'Insert: Link',
    icon: Link,
    shortcut: 'Mod+K',
    when: inEditMode,
    run: (c) => insertLink(c.note!.view),
  },
  edit('Insert: External link', ExternalLink, format.externalLink),
  // The standard Mac keys for these stay with the Edit menu and the Editor; the rows serve the palette.
  {
    name: 'Editing: Select all',
    icon: TextSelect,
    when: inEditMode,
    run: (c) => selectAll(c.note!.view),
  },
  native('Editing: Copy', Copy, 'copy'),
  native('Editing: Cut', Scissors, 'cut'),
  native('Editing: Paste', ClipboardPaste, 'paste'),
  {
    name: 'Editing: Paste as plain text',
    icon: ClipboardType,
    shortcut: 'Mod+Shift+V',
    when: inEditMode,
    run: ({ note }) =>
      void navigator.clipboard.readText().then((text) =>
        note!.view.dispatch(note!.view.state.replaceSelection(text), {
          userEvent: 'input.paste',
          scrollIntoView: true,
        }),
      ),
  },
  { name: 'Editing: Undo', icon: Undo2, when: inEditMode, run: (c) => undo(c.note!.view) },
  { name: 'Editing: Redo', icon: Redo2, when: inEditMode, run: (c) => redo(c.note!.view) },
  // No `board`: on the Drawing board these keys zoom Excalidraw's canvas.
  { name: 'Zoom in', icon: ZoomIn, shortcut: 'Mod+=', run: (c) => c.zoom(1) },
  { name: 'Zoom out', icon: ZoomOut, shortcut: 'Mod+-', run: (c) => c.zoom(-1) },
  { name: 'Reset zoom', icon: RotateCcw, shortcut: 'Mod+0', run: (c) => c.zoom(0) },
  {
    // Not ⇧⌘←, nor ⇧⌘→ for the Right one: they select to the ends of a line.
    name: 'Show / hide Left sidebar',
    icon: PanelLeft,
    board: 'neuron',
    shortcut: 'Mod+Alt+ArrowLeft',
    run: (c) => c.toggleLeftSidebar(),
  },
  {
    name: 'Show / hide Right sidebar',
    icon: PanelRight,
    board: 'neuron',
    shortcut: 'Mod+Alt+ArrowRight',
    run: (c) => c.toggleRightSidebar(),
  },
  { name: 'Reset Launchbar order', icon: ListRestart, run: (c) => c.resetLaunchbarOrder() },
  { name: 'Themes', icon: Palette, run: (c) => c.dispatch({ type: 'settings', themes: true }) },
  { name: 'Switch theme', icon: SwatchBook, inPalette: true, run: (c) => c.choose('theme') },
  {
    name: 'Toggle vibrant colours',
    icon: Rainbow,
    when: (_, { vibrant }) => vibrant,
    run: (c) => c.toggleVibrantColours(),
  },
  {
    name: 'Show conflicted copies',
    icon: Files,
    inPalette: true,
    run: (c) => c.choose('conflicted'),
  },
  {
    name: 'Switch Notebook',
    icon: BookMarked,
    board: 'neuron',
    shortcut: 'Mod+O',
    run: () => void window.neuron.notebookCommand('switch'),
  },
  { name: 'Open Notebook', icon: BookPlus, run: (c) => c.addNotebook() },
  {
    name: 'Remove Notebook',
    icon: BookMinus,
    run: () => void window.neuron.notebookCommand('remove'),
  },
  {
    name: 'Open Notebook in new window',
    icon: AppWindow,
    run: () => void window.neuron.notebookCommand('window'),
  },
  { name: 'Check for updates', icon: RefreshCw, run: (c) => c.checkForUpdates() },
];

/** The icon of the Command `name`, for the places outside the palette that draw one. */
export function iconOf(name: string): LucideIcon {
  const command = commands.find((c) => c.name === name);
  if (!command) throw new Error(`no Command named ${name}`);
  return command.icon;
}

/** Esc, the arrows and Enter on their own keep their meaning: no Shortcut override may take them. */
export const isFixed = (hotkey: string) =>
  /^(Escape|Enter|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(hotkey);

/** Names Commands had in earlier builds, by their name now; a `shortcuts` entry written under one still applies. */
const renamed: Record<string, string> = {
  Save: 'Save now',
  'Put away Note': 'Put away',
  'Close Note': 'Close',
  Favourites: 'Bookmarks',
  'Favourite / unfavourite': 'Toggle Bookmark',
  'Pin / unpin Tab list': 'Show / hide Left sidebar',
  'Add Notebook': 'Open Notebook',
};

/**
 * The `shortcuts` overrides with Command `name` given `key`, or its override removed when `key` is
 * empty. Entries under the Command's old names go too, so they cannot bring back a cleared Shortcut.
 */
export function withShortcut(overrides: Record<string, string>, name: string, key: string) {
  const next = Object.fromEntries(
    Object.entries(overrides).filter(([written]) => (renamed[written] ?? written) !== name),
  );
  if (key) next[name] = key;
  return next;
}

/** An override's key as the Mac writes it, or undefined when it is fixed, malformed or only modifiers. */
function usable(key: string) {
  if (isFixed(key) || !validateHotkey(key).valid) return undefined;
  const hotkey = normalizeHotkey(key as RegisterableHotkeyChord, 'mac');
  return hasNonModifierKey(hotkey, 'mac') ? hotkey : undefined;
}

/**
 * The Commands with a Notebook's `shortcuts` overrides applied. An override onto a fixed key, an
 * unknown Command or a malformed key is ignored. If two Commands land on one key, the override
 * wins and the other loses its key. An entry under a Command's old name applies unless the file
 * also has a usable one under its name now, which wins.
 */
export function rebind(list: Command[], overrides: Record<string, string>): Command[] {
  const names = new Set(list.map((c) => c.name));
  const taken = new Map<string, string>(); // key → the Command whose override took it
  for (const [written, key] of Object.entries(overrides)) {
    const name = renamed[written] ?? written;
    // A usable entry under the new name wins over one under the old, whichever the file lists first.
    if (name !== written && Object.hasOwn(overrides, name) && usable(overrides[name]!)) continue;
    const hotkey = names.has(name) ? usable(key) : undefined;
    if (hotkey) taken.set(hotkey, name);
  }
  const owner = new Map([...taken].map(([key, name]) => [name, key]));
  return list.map((c) => {
    const key = owner.get(c.name) ?? (c.shortcut && normalizeHotkey(c.shortcut, 'mac'));
    const shortcut =
      key && taken.get(key) !== undefined && taken.get(key) !== c.name ? undefined : key;
    return { ...c, shortcut: shortcut as RegisterableHotkeyChord | undefined };
  });
}
