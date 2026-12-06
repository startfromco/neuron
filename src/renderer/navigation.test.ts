import { expect, test } from 'vitest';
import { reduce, restore, titleOf, type Action, type Navigation } from './navigation';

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
    settings: false,
    search: false,
    query: '',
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
  const s = run(restore(['A.md', 'B.md'], 'A.md'), { type: 'switchTo', n: 2 }, { type: 'esc' });
  expect(showing(s)).toBe(null);
  expect(s.base).toBe('explorer');
  expect(s.selected).toBe('B.md');
});

test('Command+number shows that Tab, the ninth for 9, and ignores numbers past the last Tab', () => {
  const nine = run(start, ...Array.from({ length: 10 }, (_, i) => open(`${i + 1}.md`)));
  expect(showing(reduce(nine, { type: 'switchTo', n: 9 }))).toBe('9.md');
  expect(showing(reduce(nine, { type: 'switchTo', n: 1 }))).toBe('1.md');
  const two = run(start, open('A.md'), open('B.md'));
  expect(reduce(two, { type: 'switchTo', n: 3 })).toBe(two);
});

test('Control+Tab and Control+Shift+Tab step through the Tabs, wrapping round', () => {
  const s = run(start, open('A.md'), open('B.md'), open('C.md'));
  expect(showing(reduce(s, { type: 'step', by: 1 }))).toBe('A.md');
  expect(showing(reduce(s, { type: 'step', by: -1 }))).toBe('B.md');
  const away = reduce(s, { type: 'esc' });
  expect(showing(reduce(away, { type: 'step', by: 1 }))).toBe('A.md');
  expect(showing(reduce(away, { type: 'step', by: -1 }))).toBe('C.md');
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

test("a Tab shows the Note's Title, its filename without the extension", () => {
  expect(titleOf('Projects/Neuron/Walking skeleton.md')).toBe('Walking skeleton');
  expect(titleOf('Inbox.md')).toBe('Inbox');
});

test('Settings opens over whatever shows; Esc returns to exactly where you were', () => {
  const onNote = run(start, open('A.md'));
  const s = run(onNote, { type: 'settings' });
  expect(s.settings).toBe(true);
  expect(run(s, { type: 'esc' })).toEqual(onNote);
  expect(run(start, { type: 'settings' }, { type: 'esc' })).toEqual(start);
});

test('opening a Note or a top-bar icon leaves Settings', () => {
  const s = run(start, { type: 'settings' });
  expect(run(s, open('A.md'))).toMatchObject({ settings: false, active: 0 });
  expect(run(s, { type: 'icon', view: 'explorer' }).settings).toBe(false);
});

test('Settings opened over Search returns to Search with its query', () => {
  const onSearch = run(start, { type: 'search' }, { type: 'query', text: 'plan' });
  expect(run(onSearch, { type: 'settings' }, { type: 'esc' })).toEqual(onSearch);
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

test('opening a result shows the Note in a Tab', () => {
  const s = run(start, search, typed('plan'), open('Projects/Plan.md'));
  expect(s.search).toBe(false);
  expect(s.tabs).toEqual(['Projects/Plan.md']);
  expect(showing(s)).toBe('Projects/Plan.md');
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
