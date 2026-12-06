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
  /** Favourite or unfavourite the Note that shows, else the Note selected in the base View. */
  toggleFavourite: () => void;
  /** Lists the Theme Setting's choices in the palette, each previewed while arrowing. */
  choose: (what: 'appearance' | 'theme') => void;
};

/** What a Command's `when` can read of the Notebook besides the navigation model. */
export type Notebook = {
  /** The Notebook's Theme files by name, the stock Theme left out. */
  themes: string[];
};

export type Command = {
  /** Fixed: `.neuron/settings.json` maps these names to keys. */
  name: string;
  /** The default Shortcut, in TanStack Hotkeys form (`Mod` is Command on a Mac). */
  shortcut?: RegisterableHotkeyChord;
  /** Where the Command applies; it runs anywhere when left out. */
  when?: (nav: Navigation, notebook: Notebook) => boolean;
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
    name: 'Favourites',
    shortcut: 'Mod+Shift+D',
    run: (c) => c.dispatch({ type: 'icon', view: 'favourites' }),
  },
  { name: 'Settings', shortcut: 'Mod+,', run: (c) => c.dispatch({ type: 'settings' }) },
  {
    name: 'Put away Note',
    shortcut: 'Escape',
    // Esc closes Settings, then Search, Note or not.
    when: (nav) => showing(nav) || nav.search || nav.settings,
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
    // Rows are renamed in place in the Explorer only.
    when: (nav) => !nav.search && !nav.settings && (showing(nav) || nav.base === 'explorer'),
    run: (c) => c.rename(),
  },
  {
    name: 'Favourite / unfavourite',
    shortcut: 'Mod+D',
    when: (nav) => !nav.search && !nav.settings,
    run: (c) => c.toggleFavourite(),
  },
  {
    name: 'Undo',
    shortcut: 'Mod+Z',
    when: (nav) => !showing(nav) && !nav.search && !nav.settings,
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
  { name: 'Switch appearance', run: (c) => c.choose('appearance') },
  {
    name: 'Switch theme',
    when: (_nav, notebook) => notebook.themes.length > 0,
    run: (c) => c.choose('theme'),
  },
];

/** Esc, the arrows and Enter on their own keep their meaning: no Shortcut override may take them. */
export const isFixed = (hotkey: string) =>
  /^(Escape|Enter|ArrowUp|ArrowDown|ArrowLeft|ArrowRight)$/.test(hotkey);

/**
 * The Commands with a Notebook's `shortcuts` overrides applied. An override onto a fixed key, an
 * unknown Command or a malformed key is ignored. If two Commands land on one key, the override
 * wins and the other loses its key.
 */
export function rebind(list: Command[], overrides: Record<string, string>): Command[] {
  const names = new Set(list.map((c) => c.name));
  const taken = new Map<string, string>(); // key → the Command whose override took it
  for (const [name, key] of Object.entries(overrides)) {
    if (!names.has(name) || isFixed(key) || !validateHotkey(key).valid) continue;
    const hotkey = normalizeHotkey(key as RegisterableHotkeyChord, 'mac');
    if (hasNonModifierKey(hotkey, 'mac')) taken.set(hotkey, name);
  }
  const owner = new Map([...taken].map(([key, name]) => [name, key]));
  return list.map((c) => {
    const key = owner.get(c.name) ?? (c.shortcut && normalizeHotkey(c.shortcut, 'mac'));
    const shortcut =
      key && taken.get(key) !== undefined && taken.get(key) !== c.name ? undefined : key;
    return { ...c, shortcut: shortcut as RegisterableHotkeyChord | undefined };
  });
}
