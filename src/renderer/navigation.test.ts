import { expect, test } from 'vitest';
import {
  drawingOf,
  overCap,
  reduce,
  reducePanes,
  restore,
  panesOf,
  type Action,
  type Navigation,
  type PaneAction,
  type Panes,
} from './navigation';

const run = (s: Navigation, ...actions: Action[]) => actions.reduce(reduce, s);
const start = restore([], null);
const open = (path: string): Action => ({ type: 'open', path });
const showing = (s: Navigation) => (s.active === null ? null : s.tabs[s.active]);

test('launch restores the Tabs and the selected row, with the Explorer showing', () => {
  expect(restore(['A.md', 'B.md'], 'B.md')).toEqual({
    base: 'explorer',
    tabs: ['A.md', 'B.md'],
    active: null,
    selected: 'B.md',
    paths: [],
    anchor: null,
    selectedBookmark: null,
    settings: null,
    fresh: null,
    search: false,
    query: '',
    fromSearch: false,
  });
});

test('opening a Note shows it in the Editor and adds a Tab in opening order; reopening reuses the Tab', () => {
  const s = run(start, open('A.md'), open('Projects/B.md'), open('A.md'));
  expect(s.tabs).toEqual(['A.md', 'Projects/B.md']);
  expect(showing(s)).toBe('A.md');
});

test('Esc puts the Note away to the Explorer with its row selected; the Tab stays', () => {
  const s = run(start, { type: 'select', path: 'Inbox.md' }, open('Projects/B.md'), {
    type: 'esc',
  });
  expect(s).toEqual({ ...start, tabs: ['Projects/B.md'], selected: 'Projects/B.md' });
});

test('Esc on the Explorer does nothing', () => {
  const s = run(start, open('A.md'), { type: 'esc' });
  expect(reduce(s, { type: 'esc' })).toBe(s);
});

test('a Note shown from the Tab list is put away to the Explorer', () => {
  const s = run(restore(['A.md', 'B.md'], 'A.md'), { type: 'switchTo', n: 1 }, { type: 'esc' });
  expect(showing(s)).toBe(null);
  expect(s.base).toBe('explorer');
  expect(s.selected).toBe('B.md');
});

test('Command+number counts from the newest Tab at the top, and ignores numbers past the last Tab', () => {
  const ten = run(start, ...Array.from({ length: 10 }, (_, i) => open(`${i + 1}.md`)));
  expect(showing(reduce(ten, { type: 'switchTo', n: 1 }))).toBe('10.md');
  expect(showing(reduce(ten, { type: 'switchTo', n: 9 }))).toBe('2.md');
  const two = run(start, open('A.md'), open('B.md'));
  expect(reduce(two, { type: 'switchTo', n: 3 })).toBe(two);
});

test('Control+Tab steps down the list to older Tabs, Control+Shift+Tab up, wrapping round', () => {
  // Listed C, B, A from the top; C, the newest, shows.
  const s = run(start, open('A.md'), open('B.md'), open('C.md'));
  expect(showing(reduce(s, { type: 'step', by: 1 }))).toBe('B.md');
  expect(showing(reduce(s, { type: 'step', by: -1 }))).toBe('A.md');
  expect(showing(run(s, { type: 'switchTo', n: 3 }, { type: 'step', by: 1 }))).toBe('C.md');
  // From the Explorer, Control+Tab starts at the top and Control+Shift+Tab at the bottom.
  const away = reduce(s, { type: 'esc' });
  expect(showing(reduce(away, { type: 'step', by: 1 }))).toBe('C.md');
  expect(showing(reduce(away, { type: 'step', by: -1 }))).toBe('A.md');
  expect(reduce(start, { type: 'step', by: 1 })).toBe(start);
});

test('closing the Note that shows lands where Esc would, minus the Tab, and the Tabs close up', () => {
  const s = run(start, open('A.md'), open('B.md'), open('C.md'), { type: 'switchTo', n: 2 });
  const closed = reduce(s, { type: 'close' });
  expect(closed).toEqual({ ...start, tabs: ['A.md', 'C.md'], selected: 'B.md' });
  expect(reduce(closed, { type: 'close' })).toBe(closed);
});

test("a Tab's control closes that Tab, keeping the Note that shows", () => {
  const s = run(start, open('A.md'), open('B.md'), open('C.md'));
  const before = reduce(s, { type: 'closeTab', path: 'A.md' });
  expect(before.tabs).toEqual(['B.md', 'C.md']);
  expect(showing(before)).toBe('C.md');
  const after = reduce({ ...s, active: 0 }, { type: 'closeTab', path: 'C.md' });
  expect(showing(after)).toBe('A.md');
  expect(reduce(s, { type: 'closeTab', path: 'C.md' })).toEqual(reduce(s, { type: 'close' }));
  const away = reduce(s, { type: 'esc' });
  expect(reduce(away, { type: 'closeTab', path: 'B.md' })).toEqual({
    ...away,
    tabs: ['A.md', 'C.md'],
  });
});

test('Close other Tabs keeps only the Note that shows, as Tab 1', () => {
  const s = run(start, open('A.md'), open('B.md'), open('C.md'), { type: 'switchTo', n: 2 });
  const closed = reduce(s, { type: 'closeOthers' });
  expect(closed.tabs).toEqual(['B.md']);
  expect(showing(closed)).toBe('B.md');
  const away = reduce(s, { type: 'esc' });
  expect(reduce(away, { type: 'closeOthers' })).toBe(away);
});

test('the Explorer icon puts the Note away, or on the Explorer goes back to the Notebook root', () => {
  const s = run(start, open('Projects/B.md'), { type: 'icon', view: 'explorer' });
  expect(showing(s)).toBe(null);
  expect(s.selected).toBe('Projects/B.md');
  expect(reduce(s, { type: 'icon', view: 'explorer' }).selected).toBe(null);
});

test('Settings opens over whatever shows; Esc returns to exactly where you were', () => {
  const onNote = run(start, open('A.md'));
  const s = run(onNote, { type: 'settings' });
  expect(s.settings).toBe('settings');
  expect(run(s, { type: 'esc' })).toEqual(onNote);
  expect(run(start, { type: 'settings' }, { type: 'esc' })).toEqual(start);
});

test('opening a Note or a Launchbar icon leaves Settings', () => {
  const s = run(start, { type: 'settings' });
  expect(run(s, open('A.md'))).toMatchObject({ settings: null, active: 0 });
  expect(run(s, { type: 'icon', view: 'explorer' }).settings).toBe(null);
});

test('Settings opened over Search returns to Search with its query', () => {
  const onSearch = run(start, { type: 'search' }, { type: 'query', text: 'plan' });
  expect(run(onSearch, { type: 'settings' }, { type: 'esc' })).toEqual(onSearch);
});

test('a new Note opens in a Tab; leaving it untyped makes it vanish with its Tab', () => {
  const s = run(start, open('A.md'), { type: 'new', path: 'Untitled.md' });
  expect(showing(s)).toBe('Untitled.md');
  expect(s.fresh).toBe('Untitled.md');
  for (const leave of [{ type: 'esc' }, { type: 'switchTo', n: 2 }, open('A.md')] as Action[]) {
    const left = reduce(s, leave);
    expect(left.tabs).toEqual(['A.md']);
    expect(left.fresh).toBeNull();
    expect(left.selected).not.toBe('Untitled.md');
  }
  expect(reduce(s, { type: 'new', path: 'Untitled 2.md' }).tabs).toEqual(['A.md', 'Untitled 2.md']);
});

test('a typed new Note stays, takes its written path in its Tab, and its row is selected', () => {
  const s = run(
    start,
    { type: 'new', path: 'P/Untitled.md' },
    { type: 'keep', path: 'P/Untitled.md' },
    { type: 'esc' },
  );
  expect(s.tabs).toEqual(['P/Untitled.md']);
  expect(s.selected).toBe('P/Untitled.md');
  const written = reduce(s, { type: 'created', from: 'P/Untitled.md', to: 'P/Plan.md' });
  expect(written.tabs).toEqual(['P/Plan.md']);
  expect(written.selected).toBe('P/Plan.md');
  expect(
    run(
      start,
      { type: 'new', path: 'U.md' },
      { type: 'keep', path: 'U.md' },
      { type: 'created', from: 'U.md', to: 'Plan.md' },
    ),
  ).toMatchObject({ tabs: ['Plan.md'], active: 0, selected: 'Plan.md' });
});

test('a blank Drawing written for a rename or a copied path stays when left', () => {
  const s = run(
    start,
    { type: 'new', path: 'U.excalidraw' },
    { type: 'created', from: 'U.excalidraw', to: 'U.excalidraw' },
    { type: 'esc' },
  );
  expect(s).toMatchObject({ tabs: ['U.excalidraw'], active: null, fresh: null });
});

test('a retried write of an older new Note leaves the new Note showing fresh', () => {
  const s = run(
    start,
    { type: 'new', path: 'Untitled 2.md' },
    { type: 'keep', path: 'Untitled.md' },
  );
  expect(s.fresh).toBe('Untitled 2.md');
});

const search: Action = { type: 'search' };
const typed = (text: string): Action => ({ type: 'query', text });

test('Search opens on top of the Explorer or the Editor; Esc returns to what was under it and clears the query', () => {
  const onExplorer = run(start, { type: 'select', path: 'A.md' }, search, typed('plan'));
  expect(onExplorer.search).toBe(true);
  expect(run(onExplorer, { type: 'esc' })).toEqual({ ...start, selected: 'A.md' });

  const onEditor = run(start, open('A.md'), search, typed('plan'), { type: 'esc' });
  expect(onEditor.search).toBe(false);
  expect(onEditor.query).toBe('');
  expect(showing(onEditor)).toBe('A.md');
});

test('the Search icon opens Search and closes it again, keeping the query', () => {
  const s = run(start, open('A.md'), { type: 'icon', view: 'search' }, typed('plan'));
  expect(s.search).toBe(true);
  const closed = run(s, { type: 'icon', view: 'search' });
  expect(closed.search).toBe(false);
  expect(closed.query).toBe('plan');
  expect(showing(closed)).toBe('A.md');
});

const result = (path: string): Action => ({ type: 'openResult', path });

test('opening a result shows the Note in a Tab and keeps the query for Command+Shift+P', () => {
  const s = run(start, search, typed('plan'), result('Projects/Plan.md'));
  expect(s.search).toBe(false);
  expect(s.tabs).toEqual(['Projects/Plan.md']);
  expect(showing(s)).toBe('Projects/Plan.md');
  expect(run(s, search)).toMatchObject({ search: true, query: 'plan' });
});

test('Esc or Close on a Note opened from Search returns to the results; once', () => {
  const opened = run(
    start,
    { type: 'select', path: 'A.md' },
    search,
    typed('plan'),
    result('B.md'),
  );
  const back = run(opened, { type: 'esc' });
  expect(back).toMatchObject({ search: true, query: 'plan', active: null, selected: 'A.md' });
  expect(back.tabs).toEqual(['B.md']);
  expect(run(opened, { type: 'close' })).toMatchObject({ search: true, query: 'plan', tabs: [] });
  // Shown again from the Tab list, it returns to the Explorer.
  expect(
    run(back, { type: 'icon', view: 'search' }, { type: 'switchTo', n: 1 }, { type: 'esc' }),
  ).toMatchObject({ search: false, active: null, query: 'plan' });
});

test('the Explorer icon on a Note opened from Search goes to the Explorer', () => {
  const s = run(start, search, typed('plan'), result('B.md'), { type: 'icon', view: 'explorer' });
  expect(s).toMatchObject({ search: false, active: null, selected: 'B.md' });
});

test('Esc in Search over a Note opened from it clears the query; the next Esc goes to the Explorer', () => {
  const s = run(start, search, typed('plan'), result('B.md'), search, { type: 'esc' });
  expect(s).toMatchObject({ search: false, query: '', active: 0 });
  expect(run(s, { type: 'esc' })).toMatchObject({ search: false, active: null, selected: 'B.md' });
});

test('the Explorer icon closes Search, putting away a Note under it, and keeps the selection', () => {
  const overExplorer = run(start, { type: 'select', path: 'A.md' }, search, {
    type: 'icon',
    view: 'explorer',
  });
  expect(overExplorer).toEqual({ ...start, selected: 'A.md' });
  const overEditor = run(start, open('B.md'), search, { type: 'icon', view: 'explorer' });
  expect(overEditor).toEqual({ ...start, tabs: ['B.md'], selected: 'B.md' });
});

test('a rename moves the Tab, the selection and the new Note to the new path', () => {
  const s = run(start, open('Work/Plan.md'), open('a.md'), {
    type: 'select',
    path: 'Work/Plan.md',
  });
  const moved = run(s, { type: 'moved', from: 'Work/Plan.md', to: 'Work/Goals.md' });
  expect(moved.tabs).toEqual(['Work/Goals.md', 'a.md']);
  expect(moved.selected).toBe('Work/Goals.md');
  expect(showing(moved)).toBe('a.md');
});

test('a Folder rename moves every Tab under it', () => {
  const s = run(start, open('Work/Plan.md'), open('Work/Old/b.md'), open('Workshop.md'), {
    type: 'select',
    path: 'Work',
  });
  const moved = run(s, { type: 'moved', from: 'Work', to: 'Job' });
  expect(moved.tabs).toEqual(['Job/Plan.md', 'Job/Old/b.md', 'Workshop.md']);
  expect(moved.selected).toBe('Job');
});

test('a Note moved outside keeps its Tab, its place and the selection under its new path', () => {
  const s = run(start, open('A.md'), open('B.md'), { type: 'select', path: 'A.md' });
  const moved = reduce(s, { type: 'moved', from: 'A.md', to: 'Archive/A.md' });
  expect(moved).toEqual({ ...s, tabs: ['Archive/A.md', 'B.md'], selected: 'Archive/A.md' });
  expect(reduce(s, { type: 'moved', from: 'C.md', to: 'D.md' })).toEqual(s);
});

test('an archived Note that shows loses its Tab and the Pane lands on the Explorer with its row selected', () => {
  const s = run(start, open('A.md'), open('Projects/B.md'), {
    type: 'gone',
    path: 'Projects/B.md',
  });
  expect(s).toEqual({ ...start, tabs: ['A.md'], selected: 'Projects/B.md' });
});

test('an archived Folder closes the Tabs under it and leaves the Note that shows alone', () => {
  const s = run(start, open('Projects/B.md'), open('A.md'), { type: 'gone', path: 'Projects' });
  expect(s.tabs).toEqual(['A.md']);
  expect(showing(s)).toBe('A.md');
});

test('a Note opened from the Archive View is put away to it', () => {
  const s = run(start, { type: 'icon', view: 'archive' }, open('.archive/A.md'), { type: 'esc' });
  expect(s).toMatchObject({ base: 'archive', active: null, selected: '.archive/A.md' });
  expect(reduce(s, { type: 'icon', view: 'explorer' }).base).toBe('explorer');
});

// Split view (spec section 15): two Panes, each its own Navigation, one Tab list.
const shown = (w: Panes, pane: number) => showing(w.panes[pane]!);
const twoTabs = reduce(restore(['A.md', 'B.md'], 'A.md'), { type: 'switchTo', n: 2 });
const one = panesOf(twoTabs);
const split = reducePanes(one, { type: 'split' });

test('Split adds a second Pane on the Explorer, which takes focus; again closes the focused Pane', () => {
  expect(split.panes).toHaveLength(2);
  expect(split.focus).toBe(1);
  expect(split.panes[1]).toEqual(restore(['A.md', 'B.md'], 'A.md'));
  expect(shown(split, 0)).toBe('A.md');
  const closed = reducePanes(split, { type: 'split' });
  expect(closed).toEqual({ panes: [twoTabs], focus: 0 });
  const other = reducePanes(reducePanes(split, { type: 'switchPane' }), { type: 'split' });
  expect(other.panes).toEqual([split.panes[1]]);
});

test('keys act on the focused Pane only; Switch Pane moves focus', () => {
  const opened = reducePanes(split, { type: 'open', path: 'B.md' });
  expect([shown(opened, 0), shown(opened, 1)]).toEqual(['A.md', 'B.md']);
  const back = reducePanes(reducePanes(opened, { type: 'switchPane' }), { type: 'esc' });
  expect(back.focus).toBe(0);
  expect([shown(back, 0), shown(back, 1)]).toEqual([null, 'B.md']);
  expect(back.panes[0]!.selected).toBe('A.md');
  expect(reducePanes(one, { type: 'switchPane' })).toBe(one);
});

test('both Panes share one Tab list: opening, closing and renaming reach the other Pane', () => {
  const opened = reducePanes(split, { type: 'open', path: 'C.md' });
  expect(opened.panes[0]!.tabs).toEqual(['A.md', 'B.md', 'C.md']);
  // Closing a Tab before the other Pane's keeps it on its Note.
  const closedB = reducePanes(opened, { type: 'closeTab', path: 'B.md' });
  expect([shown(closedB, 0), shown(closedB, 1)]).toEqual(['A.md', 'C.md']);
  // Closing the Tab the other Pane shows puts that Pane away.
  const closedA = reducePanes(opened, { type: 'closeTab', path: 'A.md' });
  expect(shown(closedA, 0)).toBe(null);
  expect(closedA.panes[0]!.tabs).toEqual(['B.md', 'C.md']);
  const moved = reducePanes(opened, { type: 'moved', from: 'A.md', to: 'Z.md' });
  expect([shown(moved, 0), moved.panes[1]!.tabs[0]]).toEqual(['Z.md', 'Z.md']);
});

test('the same Note can show in both Panes, as one Tab', () => {
  const both = reducePanes(split, { type: 'switchTo', n: 2 });
  expect([shown(both, 0), shown(both, 1)]).toEqual(['A.md', 'A.md']);
  expect(both.panes[0]!.tabs).toEqual(['A.md', 'B.md']);
});

test('opening in the other Pane adds it if needed, shows the Note there and focuses it', () => {
  const beside = reducePanes(one, { type: 'beside', action: { type: 'open', path: 'B.md' } });
  expect(beside.focus).toBe(1);
  expect([shown(beside, 0), shown(beside, 1)]).toEqual(['A.md', 'B.md']);
  const back = reducePanes(beside, { type: 'beside', action: { type: 'open', path: 'C.md' } });
  expect(back.focus).toBe(0);
  expect(shown(back, 0)).toBe('C.md');
  expect(back.panes[1]!.tabs).toEqual(['A.md', 'B.md', 'C.md']);
});

test('an action in a Pane by click focuses that Pane', () => {
  const clicked = reducePanes(split, { type: 'in', pane: 0, action: { type: 'esc' } });
  expect(clicked.focus).toBe(0);
  expect(shown(clicked, 0)).toBe(null);
});

test('closing a Pane showing an untyped new Note makes it vanish from the Tab list', () => {
  const fresh = reducePanes(split, { type: 'new', path: 'Untitled.md' });
  expect(fresh.panes[0]!.tabs).toContain('Untitled.md');
  const closed = reducePanes(fresh, { type: 'split' });
  expect(closed.panes[0]!.tabs).toEqual(['A.md', 'B.md']);
});

test('a written new Note keeps its Tab in both Panes', () => {
  const fresh = reducePanes(split, { type: 'new', path: 'Untitled.md' });
  const kept = reducePanes(fresh, { type: 'keep', path: 'Untitled.md' });
  const written = reducePanes(kept, { type: 'created', from: 'Untitled.md', to: 'Idea.md' });
  expect(shown(written, 1)).toBe('Idea.md');
  expect(written.panes[1]!.selected).toBe('Idea.md');
  expect(written.panes[0]!.tabs).toEqual(['A.md', 'B.md', 'Idea.md']);
  expect(written.panes[0]!.selected).toBe('A.md');
});

test('the Bookmarks icon shows Bookmarks in place of the Explorer, each with its own selected row', () => {
  const s = run(
    start,
    { type: 'select', path: 'Work/Plan.md' },
    { type: 'icon', view: 'bookmarks' },
    { type: 'select', path: 'Ideas.md' },
  );
  expect(s.base).toBe('bookmarks');
  expect(s.selectedBookmark).toBe('Ideas.md');
  expect(s.selected).toBe('Work/Plan.md');
  const back = reduce(s, { type: 'icon', view: 'explorer' });
  expect(back.base).toBe('explorer');
  expect(back.selected).toBe('Work/Plan.md');
  expect(reduce(back, { type: 'icon', view: 'bookmarks' }).selectedBookmark).toBe('Ideas.md');
});

test('Esc from a Note opened from Bookmarks returns there with its row selected', () => {
  const s = run(start, { type: 'icon', view: 'bookmarks' }, open('Work/Plan.md'), { type: 'esc' });
  expect(showing(s)).toBe(null);
  expect(s.base).toBe('bookmarks');
  expect(s.selectedBookmark).toBe('Work/Plan.md');
  expect(s.selected).toBe(null);
});

test('a Note shown from the Tab list returns to whichever of Explorer and Bookmarks was last on', () => {
  const s = run(start, open('A.md'), { type: 'esc' }, { type: 'icon', view: 'bookmarks' });
  const back = run(s, { type: 'switchTo', n: 1 }, { type: 'close' });
  expect(back.base).toBe('bookmarks');
  expect(back.tabs).toEqual([]);
});

test('a Launchbar icon with a Note showing puts it away to that View, with its row selected', () => {
  const s = run(start, { type: 'icon', view: 'bookmarks' }, open('Work/Plan.md'));
  const explorer = reduce(s, { type: 'icon', view: 'explorer' });
  expect([explorer.base, explorer.selected, showing(explorer)]).toEqual([
    'explorer',
    'Work/Plan.md',
    null,
  ]);
  const bookmarks = run(start, open('Ideas.md'), { type: 'icon', view: 'bookmarks' });
  expect([bookmarks.base, bookmarks.selectedBookmark]).toEqual(['bookmarks', 'Ideas.md']);
});

test('a move carries the Bookmarks selection to the new path', () => {
  const s = run(
    start,
    { type: 'icon', view: 'bookmarks' },
    { type: 'select', path: 'Work/Plan.md' },
  );
  expect(reduce(s, { type: 'moved', from: 'Work', to: 'Job' }).selectedBookmark).toBe(
    'Job/Plan.md',
  );
});

test('Search splits the window for the Peek, and Esc takes that Split away', () => {
  const searched = reducePanes(one, { type: 'search' });
  expect(searched.panes).toHaveLength(2);
  expect(searched.focus).toBe(0);
  expect(searched.panes[0]!.search).toBe(true);
  expect(searched.panes[1]).toEqual(restore(['A.md', 'B.md'], 'A.md'));
  expect(reducePanes(searched, { type: 'esc' })).toEqual({
    panes: [{ ...twoTabs, query: '' }],
    focus: 0,
  });
  const toggled = reducePanes(searched, { type: 'icon', view: 'search' });
  expect(toggled.panes).toHaveLength(1);
});

test('Search in a Split replaces it with Search and its Peek; Esc puts the Split back', () => {
  const searched = reducePanes(split, { type: 'search' });
  expect(searched).toMatchObject({ focus: 0, panes: [{ search: true }, { search: false }] });
  // The focused Pane, on the Explorer, is the one that stayed.
  expect(searched.panes[0]).toMatchObject({ base: 'explorer', active: null });
  const closed = reducePanes(searched, { type: 'esc' });
  expect(closed.panes).toHaveLength(2);
  expect(closed.focus).toBe(1);
  expect(shown(closed, 0)).toBe('A.md');
  expect(closed.panes[1]).toMatchObject({ base: 'explorer', active: null, search: false });
});

// A on the left, B on the right and focused.
const aB = reducePanes(split, open('B.md'));
const esc: PaneAction = { type: 'esc' };

test('Esc from Search over a Split puts back the Split that was showing', () => {
  const back = [search, esc].reduce(reducePanes, aB);
  expect(back.panes).toHaveLength(2);
  expect([shown(back, 0), shown(back, 1), back.focus]).toEqual(['A.md', 'B.md', 1]);
  expect(back.panes.some((p) => p.search)).toBe(false);
});

test('a result opened from Search over a Split shows in the focused Pane when Search closes', () => {
  const opened = reducePanes(reducePanes(aB, search), { type: 'beside', action: open('C.md') });
  const back = reducePanes(opened, esc);
  expect([shown(back, 0), shown(back, 1), back.focus]).toEqual(['A.md', 'C.md', 1]);
});

test('a Tab closed while Search is open does not come back with the Split', () => {
  const left = reducePanes(aB, { type: 'switchPane' });
  const closed = [search, { type: 'closeTab', path: 'B.md' } as PaneAction, esc].reduce(
    reducePanes,
    left,
  );
  expect(closed.panes).toHaveLength(2);
  expect(closed.panes.map(showing)).toEqual(['A.md', null]);
  expect(closed.panes[1]!.tabs).toEqual(['A.md']);
});

test('a Note renamed while Search is open comes back in its Pane under its new name', () => {
  const moved: PaneAction = { type: 'moved', from: 'A.md', to: 'A2.md' };
  const back = [search, moved, esc].reduce(reducePanes, aB);
  expect([shown(back, 0), shown(back, 1), back.focus]).toEqual(['A2.md', 'B.md', 1]);
});

test('a Drawing shown as Search closes still ends the Split it puts back', () => {
  const drawn = [search, open('Plan.excalidraw')].reduce(reducePanes, aB);
  expect(drawn.panes).toHaveLength(1);
  expect(shown(drawn, 0)).toBe('Plan.excalidraw');
});

test('a Note opened beside a Drawing opens in the only Pane: a Drawing never shares the window', () => {
  const board = reducePanes(one, open('Plan.excalidraw'));
  const after = reducePanes(board, { type: 'beside', action: open('B.md') });
  expect(after.panes.map(showing)).toEqual(['B.md']);
  expect(after.focus).toBe(0);
});

test('a result opened beside Search keeps Search; Esc there closes Search on that Note', () => {
  const searched = reducePanes(one, { type: 'search' });
  const opened = reducePanes(searched, { type: 'beside', action: { type: 'open', path: 'B.md' } });
  expect(opened.panes[0]!.search).toBe(true);
  expect(shown(opened, 1)).toBe('B.md');
  const back = reducePanes(opened, { type: 'esc' });
  expect(back.panes).toHaveLength(1);
  expect(shown(back, 0)).toBe('B.md');
  expect(back.panes[0]!.search).toBe(false);
  const fromSearch = reducePanes(reducePanes(opened, { type: 'switchPane' }), { type: 'esc' });
  expect(shown(fromSearch, 0)).toBe('B.md');
});

test('Esc in Search with no Note open lands on the Explorer', () => {
  const bookmarks = panesOf(reduce(restore([], null), { type: 'icon', view: 'bookmarks' }));
  const searched = reducePanes(bookmarks, { type: 'search' });
  const back = reducePanes(searched, { type: 'esc' });
  expect(back.panes).toHaveLength(1);
  expect(back.panes[0]).toMatchObject({ base: 'explorer', active: null, search: false });
});

test('Bookmarks ends the Split on the focused Pane', () => {
  const left = reducePanes(split, { type: 'switchPane' });
  const bookmarks = reducePanes(left, { type: 'icon', view: 'bookmarks' });
  expect(bookmarks).toMatchObject({ focus: 0, panes: [{ base: 'bookmarks', active: null }] });
  expect(bookmarks.panes).toHaveLength(1);
  expect(bookmarks.panes[0]!.tabs).toEqual(['A.md', 'B.md']);
});

// The Drawing board (spec section 26): a Drawing is a Tab like a Note, but fills the window.
test('a Drawing opens as a Tab in the one Tab list, numbered with the Open notes', () => {
  const s = run(start, open('A.md'), open('Plan.excalidraw'));
  expect(s.tabs).toEqual(['A.md', 'Plan.excalidraw']);
  expect(showing(s)).toBe('Plan.excalidraw');
  expect(showing(reduce(s, { type: 'switchTo', n: 2 }))).toBe('A.md');
  expect(showing(reduce(s, { type: 'step', by: 1 }))).toBe('A.md');
});

test('Esc and Close put a Drawing away to the View it was opened from', () => {
  const shown = run(start, { type: 'icon', view: 'bookmarks' }, open('Plan.excalidraw'));
  expect(reduce(shown, { type: 'esc' })).toMatchObject({ base: 'bookmarks', active: null });
  const closed = run(start, open('Work/Plan.excalidraw'), { type: 'close' });
  expect(closed).toMatchObject({ base: 'explorer', active: null, tabs: [] });
  expect(closed.selected).toBe('Work/Plan.excalidraw');
});

test('opening a Drawing in a Split ends the Split; putting it away leaves a single Pane', () => {
  const drawn = reducePanes(split, { type: 'open', path: 'Plan.excalidraw' });
  expect(drawn.panes).toHaveLength(1);
  expect(drawn.focus).toBe(0);
  expect(shown(drawn, 0)).toBe('Plan.excalidraw');
  expect(drawingOf(drawn)).toBe('Plan.excalidraw');
  expect(drawingOf(split)).toBe(null);
  expect(drawn.panes[0]!.tabs).toEqual(['A.md', 'B.md', 'Plan.excalidraw']);
  const away = reducePanes(drawn, { type: 'esc' });
  expect(away.panes).toHaveLength(1);
  expect(shown(away, 0)).toBe(null);
  expect(drawingOf(away)).toBe(null);
  // Opened beside or from the Tab list in the other Pane: the same.
  const beside = reducePanes(split, { type: 'beside', action: open('Plan.excalidraw') });
  expect(beside.panes.map(showing)).toEqual(['Plan.excalidraw']);
  // Split while a Drawing shows does nothing.
  expect(reducePanes(drawn, { type: 'split' }).panes).toHaveLength(1);
});

test('Control+Tab and Control+Shift+Tab step through Notes and Drawings alike', () => {
  const s = run(start, open('A.md'), open('Plan.excalidraw'), open('B.md'));
  expect(showing(reduce(s, { type: 'step', by: 1 }))).toBe('Plan.excalidraw');
  const wrapped = run(s, { type: 'step', by: 1 }, { type: 'step', by: -1 });
  expect(showing(wrapped)).toBe('B.md');
  // From the Explorer, Control+Tab starts at the top Tab.
  expect(
    showing(
      run(start, open('A.md'), open('Plan.excalidraw'), { type: 'esc' }, { type: 'step', by: 1 }),
    ),
  ).toBe('Plan.excalidraw');
});

test('switching from one Drawing to another shows the other; leaving to a Note shows no Drawing', () => {
  const s = run(start, open('Plan.excalidraw'), open('Map.excalidraw'));
  const w = panesOf(reduce(s, { type: 'switchTo', n: 2 }));
  expect(drawingOf(w)).toBe('Plan.excalidraw');
  const note = reducePanes(panesOf(run(s, open('A.md'))), { type: 'switchTo', n: 2 });
  expect(drawingOf(note)).toBe('Map.excalidraw');
  expect(drawingOf(reducePanes(note, { type: 'switchTo', n: 1 }))).toBe(null);
});

test('launch restores Drawing Tabs without showing one: a Drawing is read only once it shows', () => {
  const w = panesOf(restore(['A.md', 'Plan.excalidraw'], null));
  expect(w.panes[0]!.tabs).toEqual(['A.md', 'Plan.excalidraw']);
  expect(drawingOf(w)).toBe(null);
  expect(drawingOf(reducePanes(w, { type: 'switchTo', n: 1 }))).toBe('Plan.excalidraw');
});

test('Command+number to a Drawing Tab in a Split ends the Split', () => {
  const w = reducePanes(reducePanes(split, open('Plan.excalidraw')), { type: 'esc' });
  const both = reducePanes(w, { type: 'split' });
  const drawn = reducePanes(both, { type: 'switchTo', n: 1 });
  expect(drawn.panes).toHaveLength(1);
  expect(drawingOf(drawn)).toBe('Plan.excalidraw');
  expect(drawingOf(reducePanes(both, { type: 'step', by: 1 }))).toBe('Plan.excalidraw');
});

test('an Open drawing that is archived or trashed loses its Tab and the window lands on the Explorer', () => {
  const board = reducePanes(one, { type: 'open', path: 'Plan.excalidraw' });
  const gone = reducePanes(board, { type: 'gone', path: 'Plan.excalidraw' });
  expect(drawingOf(gone)).toBeNull();
  expect(gone.panes[0]).toMatchObject({ tabs: ['A.md', 'B.md'], active: null, base: 'explorer' });
});

const notes = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1}.md`);

test('opening a 21st Tab with the cap at 20 closes the bottom Tab, the oldest opened', () => {
  const tabs = notes(21);
  const closed = overCap(tabs, ['21.md'], 20);
  expect(closed).toEqual(['1.md']);
  expect(tabs.filter((t) => !closed.includes(t))).toHaveLength(20);
});

test('the oldest opened closes however recently it was shown', () => {
  // 1.md was shown just before 21.md opened, and shows nowhere now.
  const s = run(start, ...notes(20).map(open), { type: 'switchTo', n: 20 }, open('21.md'));
  expect(overCap(s.tabs, [showing(s)!], 20)).toEqual(['1.md']);
});

test('the cap passes over a bottom Tab showing in the other Pane and closes the next one up', () => {
  expect(overCap(notes(21), ['21.md', '1.md'], 20)).toEqual(['2.md']);
});

test('the cap passes over a new Note not yet written', () => {
  expect(overCap(notes(21), ['21.md', '1.md', '2.md'], 20)).toEqual(['3.md']);
});

test('the cap lowered from 20 to 5 with 12 Tabs closes the bottom 7, passing over a kept one', () => {
  const tabs = notes(12);
  expect(overCap(tabs, [], 5)).toEqual(['1.md', '2.md', '3.md', '4.md', '5.md', '6.md', '7.md']);
  const closed = overCap(tabs, ['3.md'], 5);
  expect(closed).toEqual(['1.md', '2.md', '4.md', '5.md', '6.md', '7.md', '8.md']);
  expect(tabs.filter((t) => !closed.includes(t))).toEqual([
    '3.md',
    '9.md',
    '10.md',
    '11.md',
    '12.md',
  ]);
});

test('a Drawing counts as a Tab, and nothing closes at or under the cap', () => {
  expect(overCap(['A.md', 'B.excalidraw', 'C.md'], ['A.md'], 2)).toEqual(['B.excalidraw']);
  expect(overCap(notes(5), [], 5)).toEqual([]);
});

test('showing a Tab already in the list leaves the order unchanged', () => {
  const s = run(start, open('A.md'), open('B.md'), open('C.md'));
  expect(run(s, open('A.md'), { type: 'switchTo', n: 2 }).tabs).toEqual(['A.md', 'B.md', 'C.md']);
});

test('Tabs saved in opening order come back newest at the top, none closed', () => {
  const s = restore(notes(3), null);
  expect(s.tabs).toEqual(notes(3));
  expect(showing(reduce(s, { type: 'switchTo', n: 1 }))).toBe('3.md');
  expect(showing(reduce(s, { type: 'switchTo', n: 3 }))).toBe('1.md');
});

test('a Selection of several follows a move, and leaves with a plain select or another View', () => {
  const several = run(start, {
    type: 'select',
    path: 'B.md',
    paths: ['A.md', 'B.md'],
    anchor: 'A.md',
  });
  expect(several).toMatchObject({ selected: 'B.md', paths: ['A.md', 'B.md'], anchor: 'A.md' });
  expect(run(several, { type: 'moved', from: 'A.md', to: 'Z.md' })).toMatchObject({
    paths: ['Z.md', 'B.md'],
    anchor: 'Z.md',
  });
  expect(run(several, { type: 'select', path: 'C.md' })).toMatchObject({ paths: [], anchor: null });
  expect(run(several, { type: 'icon', view: 'archive' })).toMatchObject({
    selected: 'B.md',
    paths: [],
  });
});

test('the Themes screen shows over the Pane as Settings does: Esc returns, and Settings takes its place', () => {
  const s = run(start, open('A.md'), { type: 'settings', themes: true });
  expect(s).toMatchObject({ settings: 'themes', active: 0 });
  expect(run(s, { type: 'esc' })).toMatchObject({ settings: null, active: 0 });
  expect(run(s, { type: 'settings' })).toMatchObject({ settings: 'settings' });
  expect(run(s, open('B.md'))).toMatchObject({ settings: null, active: 1 });
});
