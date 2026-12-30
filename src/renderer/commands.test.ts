import { matchesKeyboardEvent } from '@tanstack/react-hotkeys';
import { expect, test } from 'vitest';
import { history } from '@codemirror/commands';
import { EditorState, Transaction, type TransactionSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import {
  commands,
  isFixed,
  paletteName,
  rebind,
  withShortcut,
  type Command,
  type Context,
  type OpenNote,
  type OpenTaskList,
} from './commands';
import { livePreview, toggleReadMode } from './livePreview';
import { parsed } from './parsed';
import { panesOf, reducePanes, restore, type Navigation, type Panes } from './navigation';

/** A keydown as macOS reports it. */
const key = (
  key: string,
  mods: { meta?: true; ctrl?: true; shift?: true; alt?: true } = {},
  code = '',
) =>
  ({
    type: 'keydown',
    key,
    code,
    metaKey: !!mods.meta,
    ctrlKey: !!mods.ctrl,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
  }) as KeyboardEvent;

const named = (name: string) => {
  const command = commands.find((c) => c.name === name);
  if (!command) throw new Error(`no Command named ${name}`);
  return command;
};

/** Runs a Command against the navigation model, as the window does; null when it does not apply. */
function perform(
  name: string,
  nav: Navigation | Panes,
  note: OpenNote | null = null,
  putAway = false,
  code?: string,
  tasks: OpenTaskList | null = null,
  vibrant = false,
) {
  const command = named(name);
  let w = 'panes' in nav ? nav : panesOf(nav);
  let palette = false;
  let saved = false;
  let renamed = false;
  let undone = false;
  let bookmarked = false;
  const copied: [string, string][] = [];
  let moving = false;
  let choosing: string | undefined;
  let toggled = false;
  let adding = false;
  let archiving = false;
  let trashing = false;
  let restoring = false;
  let emptying = false;
  let checking = false;
  let revealing = false;
  let opening = false;
  let folding: boolean | undefined;
  let todo = false;
  let rightToggled = false;
  const context: Context = {
    nav: w.panes[w.focus]!,
    dispatch: (a) => (w = reducePanes(w, a)),
    togglePalette: () => (palette = !palette),
    save: () => (saved = true),
    newNote: () => {},
    newDrawing: () => {},
    newTodo: () => (todo = true),
    newFolder: () => {},
    open: () => (opening = true),
    foldAll: (open) => (folding = open),
    rename: () => (renamed = true),
    undo: () => (undone = true),
    toggleBookmark: () => (bookmarked = true),
    copyPath: () => {},
    copy: (text, what) => void copied.push([text, what]),
    reveal: () => (revealing = true),
    choose: (what) => (choosing = what),
    toggleVibrantColours: () => (toggled = true),
    move: () => (moving = true),
    note,
    tasks,
    addNotebook: () => (adding = true),
    archive: () => (archiving = true),
    trash: () => (trashing = true),
    restore: () => (restoring = true),
    emptyTrash: () => (emptying = true),
    zoom: () => {},
    toggleLeftSidebar: () => {},
    toggleRightSidebar: () => (rightToggled = true),
    resetLaunchbarOrder: () => {},
    checkForUpdates: () => (checking = true),
  };
  if (
    command.when &&
    !command.when(context.nav, {
      note,
      tasks,
      split: w.panes.length > 1,
      putAway,
      notes: context.nav.paths.filter((p) => p.endsWith('.md')),
      vibrant,
    })
  )
    return null;
  command.run(context, code);
  return {
    nav: w.panes[w.focus]!,
    panes: w,
    palette,
    saved,
    renamed,
    undone,
    choosing,
    toggled,
    adding,
    moving,
    bookmarked,
    rightToggled,
    copied,
    checking,
    revealing,
    opening,
    archiving,
    trashing,
    restoring,
    emptying,
    folding,
    todo,
  };
}

const threeTabs = restore(['A.md', 'B.md', 'C.md'], null);
const showingB = { ...threeTabs, active: 1 };

test('each existing Command has its section 12 Shortcut', () => {
  const expected: [string, KeyboardEvent][] = [
    ['Command palette', key('p', { meta: true })],
    ['Explorer', key('E', { meta: true, shift: true })],
    ['Bookmarks', key('D', { meta: true, shift: true })],
    ['Toggle Bookmark', key('d', { meta: true })],
    ['Settings', key(',', { meta: true })],
    ['Put away', key('Escape')],
    ['Close', key('w', { meta: true })],
    ['Save now', key('s', { meta: true })],
    ['New Note', key('n', { meta: true })],
    ['New Folder', key('N', { meta: true, shift: true })],
    ['New Drawing', key('˜', { meta: true, alt: true }, 'KeyN')],
    ['New Todo', key('n', { meta: true, ctrl: true })],
    ['Delete Task', key('Backspace', { meta: true, shift: true })],
    ['Move Task up', key('ArrowUp', { alt: true })],
    ['Move Task down', key('ArrowDown', { alt: true })],
    ['Archive', key('A', { meta: true, shift: true })],
    ['Trash', key('Backspace', { meta: true })],
    ...Array.from({ length: 9 }, (_, i): [string, KeyboardEvent] => [
      `Go to Tab ${i + 1}`,
      key(String(i + 1), { meta: true }),
    ]),
    ['Rename', key('R', { meta: true, shift: true })],
    ['Undo', key('z', { meta: true })],
    ['Next Tab', key('Tab', { ctrl: true })],
    ['Previous Tab', key('Tab', { ctrl: true, shift: true })],
    ['Switch Read mode and Edit mode', key('e', { meta: true })],
    ['Search in Note', key('f', { meta: true })],
    ['Copy Path', key('ç', { meta: true, alt: true }, 'KeyC')],
    ['Copy Markdown', key('Ç', { meta: true, alt: true, shift: true }, 'KeyC')],
    ['Format: Bold', key('b', { meta: true })],
    ['Format: Italic', key('i', { meta: true })],
    ['Format: Strikethrough', key('x', { meta: true, shift: true })],
    ['Format: Highlight', key('h', { meta: true, shift: true })],
    ['Format: Code', key('c', { meta: true, shift: true })],
    ...[1, 2, 3, 4, 5, 6].map((n): [string, KeyboardEvent] => [
      `Paragraph: Heading ${n}`,
      key('¡™£¢∞§'[n - 1], { meta: true, alt: true }, `Digit${n}`),
    ]),
    ['Paragraph: Body', key('º', { meta: true, alt: true }, 'Digit0')],
    ['Paragraph: Numbered list', key('&', { meta: true, shift: true }, 'Digit7')],
    ['Paragraph: Bullet list', key('*', { meta: true, shift: true }, 'Digit8')],
    ['Paragraph: Task list', key('(', { meta: true, shift: true }, 'Digit9')],
    ['Insert: Link', key('k', { meta: true })],
    ['Editing: Paste as plain text', key('v', { meta: true, shift: true })],
    ['Split', key('\\', { meta: true }, 'Backslash')],
    ['Switch Pane', key('|', { meta: true, shift: true }, 'Backslash')],
    ['Open in other Pane', key('Enter', { meta: true })],
  ];
  for (const [name, event] of expected) {
    const { shortcut } = named(name);
    expect([name, shortcut && matchesKeyboardEvent(event, shortcut, 'mac')]).toEqual([name, true]);
  }
  expect(named('Close other Tabs').shortcut).toBeUndefined();
});

test('names are unique and no two Commands share a Shortcut', () => {
  const names = commands.map((c) => c.name);
  const shortcuts = commands.flatMap((c) => c.shortcut ?? []);
  expect(new Set(names).size).toBe(names.length);
  expect(new Set(shortcuts).size).toBe(shortcuts.length);
});

test('Commands drive the navigation model', () => {
  // Listed C, B, A from the top: Tab 3 is A, the oldest; Next Tab goes down, Previous Tab up.
  const shown = (r: ReturnType<typeof perform>) => r && r.nav.tabs[r.nav.active!];
  expect(shown(perform('Go to Tab 3', threeTabs))).toBe('A.md');
  expect(shown(perform('Next Tab', showingB))).toBe('A.md');
  expect(shown(perform('Previous Tab', showingB))).toBe('C.md');
  expect(perform('Close', showingB)?.nav.tabs).toEqual(['A.md', 'C.md']);
  expect(perform('Close other Tabs', showingB)?.nav.tabs).toEqual(['B.md']);
  expect(perform('Put away', showingB)?.nav).toMatchObject({ active: null, selected: 'B.md' });
  expect(perform('Explorer', showingB)?.nav.active).toBe(null);
  expect(perform('Command palette', threeTabs)?.palette).toBe(true);
  expect(perform('Save now', showingB)?.saved).toBe(true);
  const settings = perform('Settings', showingB)!.nav;
  expect(settings.settings).toBe('settings');
  expect(perform('Put away', settings)?.nav).toEqual(showingB);
  expect(perform('Put away', perform('Settings', threeTabs)!.nav)?.nav).toEqual(threeTabs);
});

test('a Command applies only where it can act', () => {
  const none = restore([], null);
  expect(perform('Close', threeTabs)).toBeNull();
  expect(perform('Put away', threeTabs)).toBeNull();
  expect(perform('Close other Tabs', threeTabs)).toBeNull();
  expect(perform('Go to Tab 4', threeTabs)).toBeNull();
  expect(perform('Next Tab', none)).toBeNull();
  expect(perform('Explorer', none)).not.toBeNull();
});

/** A Note open in the Editor, showing `doc` with `doc` selected (the parts of a view Commands use). */
function open(doc: string): OpenNote {
  let state = parsed(
    EditorState.create({
      doc,
      selection: { anchor: 0, head: doc.length },
      extensions: [livePreview, history()],
    }),
    5000,
  );
  const view = {
    get state() {
      return state;
    },
    dispatch: (tr: TransactionSpec | Transaction) =>
      (state = tr instanceof Transaction ? tr.state : state.update(tr).state),
    focus: () => {},
  };
  return { view: view as unknown as EditorView, find: () => {} };
}

test('Formatting Commands carry their group and apply only to a Note open in Edit mode', () => {
  const formatting = commands.filter((c) => /^(Format|Paragraph|Insert|Editing): /.test(c.name));
  expect(formatting.map((c) => c.name.split(':')[0])).toEqual(
    expect.arrayContaining(['Format', 'Paragraph', 'Insert', 'Editing']),
  );
  const note = open('word');
  for (const c of formatting) {
    expect([
      c.name,
      c.when?.(showingB, {
        note: null,
        tasks: null,
        split: false,
        putAway: false,
        notes: [],
        vibrant: false,
      }),
    ]).toEqual([c.name, false]);
    expect([
      c.name,
      c.when?.(showingB, {
        note,
        tasks: null,
        split: false,
        putAway: false,
        notes: [],
        vibrant: false,
      }),
    ]).toEqual([c.name, true]);
  }
  perform('Format: Bold', showingB, note);
  expect(note.view.state.doc.toString()).toBe('**word**');
  perform('Editing: Undo', showingB, note);
  expect(note.view.state.doc.toString()).toBe('word');
  note.view.dispatch({ effects: toggleReadMode.of(null) });
  expect(perform('Format: Bold', showingB, note)).toBeNull();
  expect(perform('Switch Read mode and Edit mode', showingB, note)).not.toBeNull();
});

test('Copy Markdown copies the body without the Frontmatter, and names what it copied', () => {
  expect(
    perform('Copy Markdown', showingB, open('---\ntags: [a]\n---\n\n# Body\n'))?.copied,
  ).toEqual([['# Body\n', 'Markdown']]);
  expect(perform('Copy Markdown', showingB, open('No frontmatter'))?.copied).toEqual([
    ['No frontmatter', 'Markdown'],
  ]);
  expect(perform('Copy Markdown', showingB)).toBeNull();
});

test('Copy Code block copies the code of the block the cursor is in, and applies only there', () => {
  const doc = 'Text\n\n```js\nconst a = 1;\n```\n\n- item\n  ```\n  b\n  ```\n';
  const note = open(doc);
  note.view.dispatch({ selection: { anchor: doc.indexOf('const') } });
  expect(perform('Copy Code block', showingB, note)?.copied).toEqual([['const a = 1;', 'code']]);
  note.view.dispatch({ selection: { anchor: doc.indexOf('  b') } });
  expect(perform('Copy Code block', showingB, note)?.copied).toEqual([['b', 'code']]);
  note.view.dispatch({ selection: { anchor: 1 } });
  expect(perform('Copy Code block', showingB, note)).toBeNull();
  expect(perform('Copy Code block', showingB)).toBeNull();
});

test('Copy Code block works in Read mode, as on an archived or trashed Note', () => {
  const note = { ...open('```\na\n```'), readOnly: true };
  note.view.dispatch({ effects: toggleReadMode.of(null), selection: { anchor: 5 } });
  expect(perform('Copy Code block', showingB, note, true)?.copied).toEqual([['a', 'code']]);
});

test("Copy Code block run from a block's icon copies that block and leaves the cursor where it is", () => {
  const note = open('```\na\n```\n\nText\n\n```\nb\n```');
  note.view.dispatch({ selection: { anchor: 5 } });
  const { selection } = note.view.state;
  expect(perform('Copy Code block', showingB, note, false, 'b')?.copied).toEqual([['b', 'code']]);
  expect(note.view.state.selection.eq(selection)).toBe(true);
});

test('Expand and Collapse all Folders act on the Explorer only, with no Shortcut', () => {
  expect(perform('Expand all Folders', threeTabs)?.folding).toBe(true);
  expect(perform('Collapse all Folders', threeTabs)?.folding).toBe(false);
  expect(perform('Expand all Folders', showingB)).toBeNull();
  expect(perform('Collapse all Folders', { ...threeTabs, search: true })).toBeNull();
  expect(perform('Collapse all Folders', { ...threeTabs, base: 'bookmarks' as const })).toBeNull();
  expect(named('Expand all Folders').shortcut).toBeUndefined();
  expect(named('Collapse all Folders').shortcut).toBeUndefined();
});

test('Rename works in the Explorer and the Editor; Undo only in the Explorer', () => {
  const searching = { ...threeTabs, search: true };
  expect(perform('Rename', threeTabs)?.renamed).toBe(true);
  expect(perform('Rename', showingB)?.renamed).toBe(true);
  expect(perform('Rename', searching)).toBeNull();
  expect(perform('Undo', threeTabs)?.undone).toBe(true);
  // The Editor and Search keep Command+Z for their own text.
  expect(perform('Undo', showingB)).toBeNull();
  expect(perform('Undo', searching)).toBeNull();
  const inSettings = { ...threeTabs, settings: 'settings' as const };
  expect(perform('Rename', inSettings)).toBeNull();
  expect(perform('Undo', inSettings)).toBeNull();
  expect(named('Undo').leaveFields).toBe(true);
});

test('Reveal in Finder is palette-only, acts on the selected row in every list View, and can be given a Shortcut', () => {
  expect(named('Reveal in Finder').shortcut).toBeUndefined();
  for (const base of ['explorer', 'archive', 'trash', 'attachments'] as const)
    expect(perform('Reveal in Finder', { ...threeTabs, base, selected: 'a/B.md' })?.revealing).toBe(
      true,
    );
  expect(
    perform('Reveal in Finder', { ...threeTabs, base: 'bookmarks', selectedBookmark: 'B.md' })
      ?.revealing,
  ).toBe(true);
  // Nothing selected, or the row covered by a Note, Search or Settings.
  expect(perform('Reveal in Finder', threeTabs)).toBeNull();
  expect(perform('Reveal in Finder', { ...showingB, selected: 'B.md' })).toBeNull();
  expect(perform('Reveal in Finder', { ...threeTabs, selected: 'B.md', search: true })).toBeNull();
  expect(
    shortcutOf(rebind(commands, { 'Reveal in Finder': 'Mod+Shift+O' }), 'Reveal in Finder'),
  ).toBe('Mod+Shift+O');
});

test('Move is palette-only and acts on the selected row or the Note that shows', () => {
  expect(named('Move').shortcut).toBeUndefined();
  expect(perform('Move', { ...threeTabs, selected: 'A.md' })?.moving).toBe(true);
  expect(perform('Move', showingB)?.moving).toBe(true);
  expect(perform('Move', threeTabs)).toBeNull(); // nothing selected, no Note showing
  expect(perform('Move', { ...showingB, search: true })).toBeNull();
});

test('Switch theme always applies, Theme files or none; Appearance is no Command', () => {
  expect(perform('Switch theme', threeTabs)?.choosing).toBe('theme');
  expect(commands.some((c) => c.name === 'Switch appearance')).toBe(false);
});

test('Toggle vibrant colours is palette-only and applies while the Theme has some to show', () => {
  const name = 'Toggle vibrant colours';
  const run = (vibrant: boolean) => perform(name, threeTabs, null, false, undefined, null, vibrant);
  expect(named(name).shortcut).toBeUndefined();
  expect(run(true)?.toggled).toBe(true);
  expect(run(false)).toBeNull();
});

test('Themes is palette-only and shows the Themes screen from anywhere', () => {
  expect(named('Themes').shortcut).toBeUndefined();
  for (const nav of [threeTabs, showingB, { ...showingB, search: true }])
    expect(perform('Themes', nav)?.nav).toMatchObject({ settings: 'themes' });
});

test('Show conflicted copies lists them in the palette, from anywhere', () => {
  expect(perform('Show conflicted copies', threeTabs)?.choosing).toBe('conflicted');
  expect(perform('Show conflicted copies', showingB)?.choosing).toBe('conflicted');
});

test('Esc, the arrows and Enter are fixed; other keys may be rebound', () => {
  for (const k of ['Escape', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
    expect([k, isFixed(k)]).toEqual([k, true]);
  for (const k of ['Mod+Enter', 'Mod+P', 'Control+Tab'])
    expect([k, isFixed(k)]).toEqual([k, false]);
});

const shortcutOf = (list: Command[], name: string) => list.find((c) => c.name === name)?.shortcut;

test('a shortcuts entry overrides the default; on a clash the override wins and the other loses its key', () => {
  const list = rebind(commands, { 'Save now': 'Mod+J', Explorer: 'meta+p' });
  expect(shortcutOf(list, 'Save now')).toBe('Mod+J');
  expect(shortcutOf(list, 'Explorer')).toBe('Mod+P');
  expect(shortcutOf(list, 'Command palette')).toBeUndefined();
  expect(shortcutOf(list, 'Close')).toBe('Mod+W');
  expect(list.map((c) => c.name)).toEqual(commands.map((c) => c.name));
});

test('an override onto a fixed key, an unknown Command or a malformed key is ignored', () => {
  const list = rebind(commands, {
    'Save now': 'Escape',
    Nowhere: 'Mod+J',
    Close: 'Mod+Ctl+',
  });
  expect(shortcutOf(list, 'Save now')).toBe('Mod+S');
  expect(shortcutOf(list, 'Close')).toBe('Mod+W');
  expect(list.some((c) => c.shortcut === 'Mod+J')).toBe(false);
});

test('every Command named in spec section 12 is there by that name', () => {
  const names = new Set(commands.map((c) => c.name));
  for (const name of [
    'Command palette',
    'Search',
    'Explorer',
    'Bookmarks',
    'Settings',
    'Switch Notebook',
    'New Note',
    'New Folder',
    'Put away',
    'Close',
    'Go to Tab 1',
    'Go to Tab 9',
    'Next Tab',
    'Previous Tab',
    'Switch Read mode and Edit mode',
    'Toggle Bookmark',
    'Rename',
    'Archive',
    'Trash',
    'Undo',
    'Search in Note',
    'Copy Path',
    'Copy Markdown',
    'Save now',
    'Split',
    'Switch Pane',
    'Open in other Pane',
    'Move',
    'Restore',
    'Close other Tabs',
    'Show Archive',
    'Show Trash',
    'Empty Trash',
    'Open Notebook',
    'Remove Notebook',
    'Open Notebook in new window',
    'Switch theme',
    'Toggle vibrant colours',
    'Themes',
    'Check for updates',
  ])
    expect([name, names.has(name)]).toEqual([name, true]);
});

test('a shortcuts entry under a name the build used before still applies', () => {
  expect(shortcutOf(rebind(commands, { Save: 'Mod+J' }), 'Save now')).toBe('Mod+J');
  const list = rebind(commands, { 'Put away Note': 'Mod+J', 'Close Note': 'Mod+Q' });
  expect(shortcutOf(list, 'Put away')).toBe('Mod+J');
  expect(shortcutOf(list, 'Close')).toBe('Mod+Q');
});

test('a shortcuts entry saved before Favourites became Bookmarks still applies', () => {
  const list = rebind(commands, { Favourites: 'Mod+Shift+J', 'Favourite / unfavourite': 'Mod+J' });
  expect(shortcutOf(list, 'Bookmarks')).toBe('Mod+Shift+J');
  expect(shortcutOf(list, 'Toggle Bookmark')).toBe('Mod+J');
});

test('Show / hide Left sidebar has ⌥⌘← and keeps an entry saved as Pin / unpin Tab list', () => {
  const name = 'Show / hide Left sidebar';
  expect(shortcutOf(rebind(commands, {}), name)).toBe('Mod+Alt+ArrowLeft');
  expect(shortcutOf(rebind(commands, { 'Pin / unpin Tab list': 'Mod+J' }), name)).toBe('Mod+J');
  expect(commands.some((c) => c.name === 'Pin / unpin Tab list')).toBe(false);
});

test('Show / hide Right sidebar has ⌥⌘→, works on the Drawing board, and can be rebound', () => {
  const name = 'Show / hide Right sidebar';
  expect(shortcutOf(rebind(commands, {}), name)).toBe('Mod+Alt+ArrowRight');
  expect(shortcutOf(rebind(commands, { [name]: 'Mod+J' }), name)).toBe('Mod+J');
  expect(commands.find((c) => c.name === name)?.board).toBe('neuron');
  expect(perform(name, threeTabs)?.rightToggled).toBe(true);
});

test('editing a Shortcut in Settings drops the entries saved under its old names', () => {
  const saved = { 'Favourite / unfavourite': 'Mod+J', Save: 'Mod+S', Split: 'Mod+L' };
  // Cleared: the old entry no longer keeps the Shortcut alive.
  expect(withShortcut(saved, 'Toggle Bookmark', '')).toEqual({ Save: 'Mod+S', Split: 'Mod+L' });
  expect(
    shortcutOf(rebind(commands, withShortcut(saved, 'Toggle Bookmark', '')), 'Toggle Bookmark'),
  ).toBe('Mod+D');
  // Set: written under the new name only. Other Commands' entries are left as they are.
  expect(withShortcut(saved, 'Toggle Bookmark', 'Mod+K')).toEqual({
    Save: 'Mod+S',
    Split: 'Mod+L',
    'Toggle Bookmark': 'Mod+K',
  });
  expect(saved).toEqual({ 'Favourite / unfavourite': 'Mod+J', Save: 'Mod+S', Split: 'Mod+L' });
});

test('an entry under the new name wins over one under the old, in either order', () => {
  for (const overrides of [
    { 'Favourite / unfavourite': 'Mod+J', 'Toggle Bookmark': 'Mod+K' },
    { 'Toggle Bookmark': 'Mod+K', 'Favourite / unfavourite': 'Mod+J' },
  ]) {
    const list = rebind(commands, overrides);
    expect(shortcutOf(list, 'Toggle Bookmark')).toBe('Mod+K');
    // The old entry's key is not taken from whatever Command holds it by default.
    expect(list.filter((c) => c.shortcut === 'Mod+J')).toEqual([]);
  }
});

test('an old-name entry applies when the entry under the new name cannot be used', () => {
  for (const unusable of ['Mod+', 'Escape', 'Mod+Shift']) {
    const list = rebind(commands, {
      'Toggle Bookmark': unusable,
      'Favourite / unfavourite': 'Mod+J',
    });
    expect(shortcutOf(list, 'Toggle Bookmark')).toBe('Mod+J');
  }
});

test('Split adds and closes a Pane; Switch Pane applies only to a split window', () => {
  const split = perform('Split', showingB)!.panes;
  expect([split.panes.length, split.focus]).toEqual([2, 1]);
  expect(perform('Switch Pane', showingB)).toBeNull();
  expect(perform('Switch Pane', split)?.panes.focus).toBe(0);
  expect(perform('Split', split)?.panes.panes).toHaveLength(1);
});

test('Open in other Pane opens the Note selected in the Explorer beside it', () => {
  const onB = restore(['A.md'], 'B.md');
  const beside = perform('Open in other Pane', onB)!.panes;
  expect(beside.focus).toBe(1);
  expect(beside.panes.map((p) => (p.active === null ? null : p.tabs[p.active]))).toEqual([
    null,
    'B.md',
  ]);
  expect(perform('Open in other Pane', restore([], 'Projects'))).toBeNull();
  expect(perform('Open in other Pane', showingB)).toBeNull();
  const onBookmark = {
    ...restore(['A.md'], 'A.md'),
    base: 'bookmarks' as const,
    selectedBookmark: 'C.md',
  };
  expect(perform('Open in other Pane', onBookmark)?.panes.panes[1]?.tabs).toContain('C.md');
});

test('Command+Shift+D shows Bookmarks; Command+D bookmarks the Note that shows or the selected row', () => {
  expect(perform('Bookmarks', threeTabs)?.nav.base).toBe('bookmarks');
  expect(perform('Bookmarks', showingB)?.nav).toMatchObject({
    active: null,
    selectedBookmark: 'B.md',
  });
  expect(perform('Toggle Bookmark', showingB)?.bookmarked).toBe(true);
  expect(perform('Toggle Bookmark', threeTabs)?.bookmarked).toBe(true);
  expect(perform('Toggle Bookmark', { ...threeTabs, search: true })).toBeNull();
  expect(perform('Toggle Bookmark', { ...threeTabs, settings: 'settings' as const })).toBeNull();
});

test('Rename on Bookmarks waits for a Note to show: its rows cannot be renamed in place', () => {
  const bookmarks = { ...threeTabs, base: 'bookmarks' as const };
  expect(perform('Rename', bookmarks)).toBeNull();
  expect(perform('Rename', { ...bookmarks, active: 1 })?.renamed).toBe(true);
});

test('Open Notebook starts Onboarding from the palette, wherever the window is', () => {
  expect(perform('Open Notebook', showingB)?.adding).toBe(true);
});

test('Open Notebook keeps an entry saved while it was Add Notebook', () => {
  expect(shortcutOf(rebind(commands, { 'Add Notebook': 'Mod+J' }), 'Open Notebook')).toBe('Mod+J');
  expect(commands.some((c) => c.name === 'Add Notebook')).toBe(false);
});

test('Archive acts on the selected row or the Note that shows, and Show Archive opens the Archive View', () => {
  expect(perform('Archive', { ...threeTabs, selected: 'A.md' })?.archiving).toBe(true);
  expect(perform('Archive', showingB)?.archiving).toBe(true);
  expect(perform('Archive', threeTabs)).toBeNull(); // nothing selected, no Note showing
  expect(perform('Archive', { ...showingB, search: true })).toBeNull();
  expect(perform('Show Archive', showingB)?.nav).toMatchObject({ base: 'archive', active: null });
  expect(named('Show Archive').shortcut).toBeUndefined();
});

test('Check for updates runs from the palette, wherever the window is', () => {
  expect(perform('Check for updates', showingB)?.checking).toBe(true);
});

test('Trash acts on the selected row or the Note that shows, its Shortcut in the Explorer only', () => {
  const trash = named('Trash');
  expect(perform('Trash', { ...threeTabs, selected: 'A.md' })?.trashing).toBe(true);
  expect(perform('Trash', showingB)?.trashing).toBe(true); // from the palette
  expect(trash.keyWhen?.({ ...threeTabs, selected: 'A.md' })).toBe(true);
  expect(trash.keyWhen?.(showingB)).toBe(false); // Command+Backspace stays with the Editor
  expect(perform('Trash', threeTabs)).toBeNull();
  // A single Note cannot be deleted from the Trash.
  expect(perform('Trash', { ...threeTabs, base: 'trash', selected: '.trash/A.md' })).toBeNull();
  expect(perform('Archive', { ...threeTabs, base: 'trash', selected: '.trash/A.md' })).toBeNull();
});

test('Restore works in the Trash View; Show Trash and Empty Trash run from the palette', () => {
  const inTrash = { ...threeTabs, base: 'trash' as const, selected: '.trash/A.md' };
  expect(perform('Restore', inTrash)?.restoring).toBe(true);
  expect(perform('Restore', { ...threeTabs, selected: 'A.md' })).toBeNull();
  expect(perform('Show Trash', showingB)?.nav).toMatchObject({ base: 'trash', active: null });
  expect(perform('Empty Trash', showingB)?.emptying).toBe(true);
  for (const name of ['Restore', 'Show Trash', 'Empty Trash'])
    expect(named(name).shortcut).toBeUndefined();
});

test('Search is on Command+Shift+P, beside the Command palette on Command+P', () => {
  const { shortcut } = named('Search');
  expect(
    shortcut && matchesKeyboardEvent(key('P', { meta: true, shift: true }), shortcut, 'mac'),
  ).toBe(true);
  expect(shortcut && matchesKeyboardEvent(key('p', { meta: true }), shortcut, 'mac')).toBe(false);
});

test("no Command claims Command+Shift+F, Search's old Shortcut", () => {
  const claiming = commands.filter(
    (c) =>
      c.shortcut && matchesKeyboardEvent(key('F', { meta: true, shift: true }), c.shortcut, 'mac'),
  );
  expect(claiming.map((c) => c.name)).toEqual([]);
});

test('a shortcuts override of Search still applies', () => {
  const list = rebind(commands, { Search: 'Mod+Shift+F' });
  expect(shortcutOf(list, 'Search')).toBe('Mod+Shift+F');
  expect(shortcutOf(list, 'Command palette')).toBe('Mod+P');
});

const board = restore(['A.md', 'Plan.excalidraw'], null);
const onBoard = { ...board, active: 1 };

test('while a Drawing shows, the Commands that make sense for it apply', () => {
  for (const name of [
    'Put away',
    'Close',
    'Save now',
    'Rename',
    'Move',
    'Archive',
    'Trash',
    'Copy Path',
    'Close other Tabs',
    'Go to Tab 1',
    'Go to Tab 2',
    'Next Tab',
    'Previous Tab',
  ])
    expect([name, perform(name, onBoard) !== null]).toEqual([name, true]);
  expect(perform('Put away', onBoard)?.nav).toMatchObject({
    active: null,
    selected: 'Plan.excalidraw',
  });
  expect(perform('Close', onBoard)?.nav.tabs).toEqual(['A.md']);
});

test('while a Drawing shows, Note-only Commands are hidden', () => {
  const hidden = commands.filter(
    (c) =>
      /^(Format|Paragraph|Insert|Editing): /.test(c.name) ||
      [
        'Toggle Bookmark',
        'Split',
        'Switch Pane',
        'Open in other Pane',
        'Switch Read mode and Edit mode',
        'Search in Note',
        'Copy Markdown',
        'Copy Code block',
      ].includes(c.name),
  );
  expect(hidden.length).toBeGreaterThan(20);
  for (const { name } of hidden) expect([name, perform(name, onBoard)]).toEqual([name, null]);
});

test('Archive and Trash are palette rows on the Drawing board, left out for an archived or trashed Drawing', () => {
  expect(named('Archive').keyWhen?.(onBoard)).toBe(false);
  expect(named('Archive').keyWhen?.(showingB)).toBe(true);
  expect(named('Trash').keyWhen?.(onBoard)).toBe(false);
  for (const name of ['Archive', 'Trash'])
    expect([name, perform(name, onBoard, null, true)]).toEqual([name, null]);
  expect(perform('Rename', onBoard, null, true)?.renamed).toBe(true);
});

test('a Drawing is never bookmarked', () => {
  expect(perform('Toggle Bookmark', { ...board, selected: 'Plan.excalidraw' })).toBeNull();
  expect(perform('Toggle Bookmark', { ...board, selected: 'A.md' })?.bookmarked).toBe(true);
});

test('a Selection of several rows leaves out every Command that acts on one row; the batch Commands stay', () => {
  const one = { ...threeTabs, selected: 'A.md', paths: ['A.md'] };
  const several = { ...threeTabs, selected: 'A.md', paths: ['A.md', 'B.md'] };
  const inTrash = { base: 'trash' as const, selected: '.trash/A.md' };
  for (const name of ['Rename', 'Open in other Pane', 'Open']) {
    expect(perform(name, one)).not.toBeNull();
    expect(perform(name, several)).toBeNull();
  }
  // Move, Archive, Trash, Restore and Bookmark take the whole Selection.
  for (const name of ['Move', 'Archive', 'Trash', 'Toggle Bookmark'])
    expect([name, perform(name, several)]).not.toEqual([name, null]);
  expect(perform('Restore', { ...one, ...inTrash, paths: ['.trash/A.md'] })).not.toBeNull();
  expect(perform('Restore', { ...several, ...inTrash })).not.toBeNull();
  // A Selection of several is not stopped by a Drawing among it: Bookmark skips it.
  expect(perform('Toggle Bookmark', { ...several, selected: 'Plan.excalidraw' })).not.toBeNull();
  // With no Note in the Selection there is nothing to bookmark.
  expect(
    perform('Toggle Bookmark', {
      ...several,
      selected: 'Plan.excalidraw',
      paths: ['Plan.excalidraw', 'Sketch.excalidraw'],
    }),
  ).toBeNull();
  // A Note that shows is what these act on, whatever the Explorer has selected.
  expect(perform('Rename', { ...several, active: 1 })?.renamed).toBe(true);
  // Commands that do not act on the Selection stay.
  expect(perform('New Note', several)).not.toBeNull();
  expect(perform('Undo', several)?.undone).toBe(true);
});

test('Open opens the selected Note, Drawing or Attachment from the palette or the Row menu, never a Folder', () => {
  expect(perform('Open', { ...threeTabs, selected: 'A.md' })?.opening).toBe(true);
  expect(perform('Open', { ...threeTabs, selected: 'Plan.excalidraw' })?.opening).toBe(true);
  expect(
    perform('Open', { ...threeTabs, base: 'attachments', selected: 'files/cat.png' })?.opening,
  ).toBe(true);
  expect(perform('Open', { ...threeTabs, selected: 'Folder' })).toBeNull();
  expect(perform('Open', { ...threeTabs, selected: null })).toBeNull();
  expect(
    perform('Open', { ...threeTabs, base: 'bookmarks', selectedBookmark: 'A.md' })?.opening,
  ).toBe(true);
  expect(perform('Open', { ...showingB, selected: 'A.md' })).toBeNull();
  expect(named('Open').shortcut).toBeUndefined();
});

test('a Command that turns the palette into a choice list is marked to run with it open', () => {
  for (const command of commands) {
    let chooses = false;
    const context = new Proxy({} as Context, {
      get: (_, key) =>
        key === 'note' ? null : () => void (chooses ||= key === 'choose' || key === 'move'),
    });
    try {
      command.run(context);
    } catch {
      // Commands on the Note's Editor need a real one; none of them opens a choice list.
    }
    expect([command.name, !!command.inPalette]).toEqual([command.name, chooses]);
  }
});

const plans = restore(['A.md', 'Plan.todo'], null);
const onTodo = { ...plans, active: 1 };
/** The Task list of the Todo that shows, with `task` its current Task, and what was done to it. */
const taskList = (task: ReturnType<OpenTaskList['task']>, readOnly = false, read = readOnly) => {
  const did: string[] = [];
  const tasks: OpenTaskList = {
    task: () => task,
    path: 'Plan.todo',
    readOnly,
    read,
    unwritten: false,
    toggleRead: () => void did.push('toggleRead'),
    keep: () => void did.push('keep'),
    take: () => void did.push('take'),
    letGo: () => void did.push('let go'),
    complete: () => void did.push('complete'),
    remove: () => void did.push('delete'),
    move: (by) => void did.push(`move ${by}`),
    setDue: () => void did.push('due'),
    addSubtask: () => void did.push('subtask'),
    addAttachment: () => void did.push('attachment'),
    removeAttachment: () => void did.push('no attachment'),
  };
  return { tasks, did };
};

test('New Todo runs from anywhere', () => {
  expect(perform('New Todo', threeTabs)?.todo).toBe(true);
  expect(perform('New Todo', onBoard)?.todo).toBe(true);
});

test('while a Todo shows, the Commands a Note has for its file apply', () => {
  for (const name of [
    'Put away',
    'Close',
    'Save now',
    'Rename',
    'Move',
    'Archive',
    'Trash',
    'Copy Path',
    'Toggle Bookmark',
    'Split',
    'Close other Tabs',
    'Go to Tab 2',
    'Next Tab',
  ])
    expect([name, perform(name, onTodo) !== null]).toEqual([name, true]);
  // Its Shortcuts work as over a Note: the Task list is no Drawing board.
  expect(named('Archive').keyWhen?.(onTodo)).toBe(true);
});

test("while a Todo shows, the Commands for a Note's text are hidden", () => {
  const hidden = commands.filter(
    (c) =>
      /^(Format|Paragraph|Insert|Editing): /.test(c.name) ||
      ['Search in Note', 'Copy Markdown', 'Copy Code block'].includes(c.name),
  );
  const { tasks } = taskList({ id: 'a', open: true });
  for (const { name } of hidden)
    expect([name, perform(name, onTodo, null, false, undefined, tasks)]).toEqual([name, null]);
});

test('Switch Read mode and Edit mode works on an editable Todo and is disabled on a readOnly one', () => {
  const editable = taskList({ id: 'a', open: true }, false, true);
  expect(
    perform('Switch Read mode and Edit mode', onTodo, null, false, undefined, editable.tasks),
  ).not.toBeNull();
  expect(editable.did).toEqual(['toggleRead']);

  const locked = taskList({ id: 'a', open: true }, true, true);
  expect(
    perform('Switch Read mode and Edit mode', onTodo, null, false, undefined, locked.tasks),
  ).toBeNull();

  // A New Todo with no file yet stays in Edit mode.
  const blank = { ...taskList(null).tasks, unwritten: true };
  expect(
    perform('Switch Read mode and Edit mode', onTodo, null, false, undefined, blank),
  ).toBeNull();
});

test('in Todo Read mode, Rename and Task editing Commands are disabled while file Commands stay available', () => {
  const { tasks } = taskList({ id: 'a', open: true, attachment: 'lease.pdf' }, false, true);
  for (const name of ['Rename', ...ON_TASK, 'Remove Attachment'])
    expect([name, perform(name, onTodo, null, false, undefined, tasks)]).toEqual([name, null]);
  for (const name of [
    'Switch Read mode and Edit mode',
    'Toggle Bookmark',
    'Put away',
    'Close',
    'Save now',
    'Move',
    'Archive',
    'Trash',
    'Copy Path',
    'Split',
  ])
    expect([name, perform(name, onTodo, null, false, undefined, tasks) !== null]).toEqual([
      name,
      true,
    ]);
  // In Edit mode, Rename is enabled again.
  const editMode = taskList({ id: 'a', open: true }, false, false);
  expect(perform('Rename', onTodo, null, false, undefined, editMode.tasks)?.renamed).toBe(true);
});

/** The Commands that act on the current Task when it is an Open one. */
const ON_OPEN = [
  'Complete Task',
  'Set Due date',
  'Add Subtask',
  'Add Attachment',
  'Move Task up',
  'Move Task down',
];
const ON_TASK = [...ON_OPEN, 'Delete Task'];

test('the Task Commands act on the current Task of the Task list that shows', () => {
  const { tasks, did } = taskList({ id: 'a', open: true });
  for (const name of ON_TASK)
    expect([name, perform(name, onTodo, null, false, undefined, tasks) !== null]).toEqual([
      name,
      true,
    ]);
  expect(did).toEqual(['complete', 'due', 'subtask', 'attachment', 'move -1', 'move 1', 'delete']);
  // No Task list, or no current Task: nothing to act on.
  for (const name of ON_TASK) {
    expect([name, perform(name, showingB)]).toEqual([name, null]);
    expect([name, perform(name, onTodo, null, false, undefined, taskList(null).tasks)]).toEqual([
      name,
      null,
    ]);
  }
});

test('Remove Attachment is offered on an Attachment, and nowhere else', () => {
  const name = 'Remove Attachment';
  const on = taskList({ id: 'a', open: true, attachment: 'lease.pdf' });
  expect(perform(name, onTodo, null, false, undefined, on.tasks)).not.toBeNull();
  expect(on.did).toEqual(['no attachment']);
  const off = taskList({ id: 'a', open: true });
  expect(perform(name, onTodo, null, false, undefined, off.tasks)).toBeNull();
  const locked = taskList({ id: 'a', open: true, attachment: 'lease.pdf' }, true);
  expect(perform(name, onTodo, null, false, undefined, locked.tasks)).toBeNull();
});

test('a Completed task can be deleted, but not changed, completed again or moved', () => {
  const { tasks, did } = taskList({ id: 'a', open: false });
  for (const name of ON_OPEN)
    expect([name, perform(name, onTodo, null, false, undefined, tasks)]).toEqual([name, null]);
  expect(perform('Delete Task', onTodo, null, false, undefined, tasks)).not.toBeNull();
  expect(did).toEqual(['delete']);
});

test('no Task Command applies to a Todo that cannot change', () => {
  const { tasks } = taskList({ id: 'a', open: true }, true);
  for (const name of ON_TASK)
    expect([name, perform(name, onTodo, null, false, undefined, tasks)]).toEqual([name, null]);
});

test('with the cursor in a Subtask, the palette says what the Task Commands do to it', () => {
  const said = (task: ReturnType<OpenTaskList['task']>) =>
    ON_TASK.map((name) =>
      paletteName(named(name), {
        note: null,
        tasks: taskList(task).tasks,
        split: false,
        putAway: false,
        notes: [],
        vibrant: false,
      }),
    );
  expect(said({ id: 'a', open: true })).toEqual(ON_TASK);
  expect(said({ id: 'a', open: true, subtask: { open: true } })).toEqual([
    'Complete Subtask',
    'Set Due date',
    'Add Subtask',
    'Add Attachment',
    'Move Subtask up',
    'Move Subtask down',
    'Delete Subtask',
  ]);
  expect(said({ id: 'a', open: true, subtask: { open: false } })[0]).toBe('Reopen Subtask');
});

test('Move Task up and down keep their keys in a text field, where a Task is edited', () => {
  expect(named('Move Task up').inFields).toBe(true);
  expect(named('Move Task down').inFields).toBe(true);
});

test('Open in other Pane opens a Todo selected in the Explorer, as a Note', () => {
  const picked = { ...plans, selected: 'Plan.todo' };
  expect(perform('Open in other Pane', picked)?.panes.panes).toHaveLength(2);
});
