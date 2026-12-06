/**
 * The Command registry (spec section 12). Every action is a Command here: the window binds each
 * Shortcut with TanStack Hotkeys and the Command palette lists every Command whose `when` holds.
 *
 * To add a Command, append one entry to `commands`. If it needs more than the navigation model,
 * add what it needs to `Context` and fill it in where App builds the context.
 */
import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import type { Action, Navigation } from './navigation';

/** What a Command can read and do. */
export type Context = {
  nav: Navigation;
  dispatch: (a: Action) => void;
  togglePalette: () => void;
  /** Saves the Notes with changes now, without waiting for autosave's pause. */
  save: () => void;
  /** A new Note where the user is working, its Title ready to type. */
  newNote: () => void;
  /** A new Folder row where the user is working, its name ready to type. */
  newFolder: () => void;
  /** Rename the selected row in place, or the Title of the Note that shows. */
  rename: () => void;
  /** Undo the last rename, one step only. */
  undo: () => void;
};

export type Command = {
  /** Fixed: `.neuron/settings.json` maps these names to keys. */
  name: string;
  /** The default Shortcut, in TanStack Hotkeys form (`Mod` is Command on a Mac). */
  shortcut?: RegisterableHotkeyChord;
  /** Where the Command applies; it runs anywhere when left out. */
  when?: (nav: Navigation) => boolean;
  /** The Shortcut stays with text fields when one has focus, even with Command held. */
  leaveFields?: true;
  run: (c: Context) => void;
};

const showing = (nav: Navigation) => nav.active !== null;

export const commands: Command[] = [
  { name: 'Command palette', shortcut: 'Mod+P', run: (c) => c.togglePalette() },
  {
    name: 'Explorer',
    shortcut: 'Mod+Shift+E',
    run: (c) => c.dispatch({ type: 'icon', view: 'explorer' }),
  },
  {
    name: 'Put away Note',
    shortcut: 'Escape',
    // Esc closes Search first, Note or not.
    when: (nav) => showing(nav) || nav.search,
    run: (c) => c.dispatch({ type: 'esc' }),
  },
  {
    name: 'Close Note',
    shortcut: 'Mod+W',
    when: showing,
    run: (c) => c.dispatch({ type: 'close' }),
  },
  {
    name: 'Search',
    shortcut: 'Mod+Shift+F',
    run: (c) => c.dispatch({ type: 'search' }),
  },
  { name: 'Save', shortcut: 'Mod+S', run: (c) => c.save() },
  { name: 'New Note', shortcut: 'Mod+N', run: (c) => c.newNote() },
  { name: 'New Folder', shortcut: 'Mod+Shift+N', run: (c) => c.newFolder() },
  {
    name: 'Rename',
    shortcut: 'Mod+Shift+R',
    when: (nav) => !nav.search,
    run: (c) => c.rename(),
  },
  {
    name: 'Undo',
    shortcut: 'Mod+Z',
    when: (nav) => !showing(nav) && !nav.search,
    leaveFields: true,
    run: (c) => c.undo(),
  },
  {
    name: 'Close other Tabs',
    when: (nav) => showing(nav) && nav.tabs.length > 1,
    run: (c) => c.dispatch({ type: 'closeOthers' }),
  },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Command => ({
    name: `Go to Tab ${n}`,
    shortcut: `Mod+${n}` as RegisterableHotkeyChord,
    when: (nav) => nav.tabs.length >= n,
    run: (c) => c.dispatch({ type: 'switchTo', n }),
  })),
  {
    name: 'Next Tab',
    shortcut: 'Control+Tab',
    when: (nav) => nav.tabs.length > 0,
    run: (c) => c.dispatch({ type: 'step', by: 1 }),
  },
  {
    name: 'Previous Tab',
    shortcut: 'Control+Shift+Tab',
    when: (nav) => nav.tabs.length > 0,
    run: (c) => c.dispatch({ type: 'step', by: -1 }),
  },
];

/** Esc, the arrows and Enter on their own keep their meaning: no Shortcut override may take them. */
export const isFixed = (hotkey: string) =>
  /^(Escape|Enter|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(hotkey);
