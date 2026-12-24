import { expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import { choiceRows, foldersOf, entriesOf, hintsFor, results, type Result } from './palette';

const note = (path: string): Item => ({
  kind: 'note',
  name: path.slice(path.lastIndexOf('/') + 1, -3),
  path,
  modified: 0,
});
const folder = (path: string, children: Item[]): Folder => ({
  kind: 'folder',
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  children,
});
const tree = folder('', [
  folder('Projects', [
    note('Projects/Roadmap.md'),
    folder('Projects/Work', [note('Projects/Work/Hiring plan.md')]),
  ]),
  note('Inbox.md'),
  note('Reading list.md'),
]);
const notes = entriesOf(tree);
const commands = [
  { name: 'Close other Tabs' },
  { name: 'Explorer', shortcut: 'Mod+Shift+E' },
  { name: 'Close', shortcut: 'Mod+W' },
];
const label = (r: Result<(typeof commands)[number]>) =>
  r.kind === 'note'
    ? `${r.note.title} · ${r.note.folder}`
    : r.kind === 'command'
      ? `> ${r.command.name}`
      : r.kind === 'create'
        ? `Create Note '${r.text}'`
        : r.text
          ? `Search Notes for '${r.text}'`
          : 'Search Notes';
const list = (query: string, recent: string[] = []) =>
  results(query, notes, commands, recent).map(label);

test('every Note in the Notebook is listed with its Folder path', () => {
  expect(notes.map((n) => [n.title, n.folder])).toEqual([
    ['Roadmap', 'Projects'],
    ['Hiring plan', 'Projects/Work'],
    ['Inbox', ''],
    ['Reading list', ''],
  ]);
});

test('with nothing typed: the recently opened Notes, then the Search row', () => {
  expect(list('', ['Inbox.md', 'Gone.md', 'Projects/Roadmap.md'])).toEqual([
    'Inbox · ',
    'Roadmap · Projects',
    'Search Notes',
  ]);
});

test('typing matches Note Titles and Commands fuzzily: Notes first, then Commands, then Search', () => {
  expect(list('rl')).toEqual([
    'Reading list · ',
    'Hiring plan · Projects/Work',
    "Search Notes for 'rl'",
  ]);
  expect(list('clo')).toEqual([
    '> Close',
    '> Close other Tabs',
    "Create Note 'clo'",
    "Search Notes for 'clo'",
  ]);
});

test('a closer match ranks first', () => {
  expect(list('plan')[0]).toBe('Hiring plan · Projects/Work');
  expect(list('exp')).toEqual(['> Explorer', "Create Note 'exp'", "Search Notes for 'exp'"]);
});

test('typing > first shows Commands only', () => {
  expect(list('>')).toEqual(['> Close other Tabs', '> Explorer', '> Close', 'Search Notes']);
  expect(list('> r')).toEqual(['> Explorer', '> Close other Tabs', "Search Notes for 'r'"]);
});

test('when no Note matches, a row offers to create it; Search is always last', () => {
  expect(list('Groceries')).toEqual(["Create Note 'Groceries'", "Search Notes for 'Groceries'"]);
});

test('case is ignored', () => {
  expect(list('INBOX')[0]).toBe('Inbox · ');
});

test('the Folder picker lists every Folder but the one moving and those inside it', () => {
  const t = folder('', [folder('A', [folder('A/B', []), note('A/x')]), folder('C', [])]);
  expect(foldersOf(t).map((o) => o.label)).toEqual(['A', 'A/B', 'C']);
  expect(foldersOf(t, ['A']).map((o) => o.label)).toEqual(['C']);
  expect(foldersOf(t, ['A/B', 'C']).map((o) => o.label)).toEqual(['A']);
});

test('a pick-one list narrows as you type, keeps its first row, and offers to create when nothing matches', () => {
  const root = { label: 'Notebook root', value: '' };
  const options = [
    { label: 'Work', value: 'Work' },
    { label: 'Home', value: 'Home' },
  ];
  const labels = (query: string) =>
    choiceRows(options, query, root, true).map((r) =>
      r.kind === 'create' ? `Create '${r.text}'` : r.label,
    );
  expect(labels('')).toEqual(['Notebook root', 'Work', 'Home']);
  expect(labels('wk')).toEqual(['Notebook root', 'Work']);
  expect(labels(' Ideas ')).toEqual(['Notebook root', "Create 'Ideas'"]);
  expect(choiceRows(options, 'zzz').map((r) => r.kind)).toEqual([]);
});

test('Drawings are listed by Title and rank among Notes', () => {
  const drawing = (path: string): Item => ({
    kind: 'drawing',
    name: path.slice(path.lastIndexOf('/') + 1, -'.excalidraw'.length),
    path,
    modified: 0,
  });
  const withDrawings = entriesOf(
    folder('', [
      folder('Projects', [drawing('Projects/Plan sketch.excalidraw')]),
      note('Planning.md'),
      drawing('Plan.excalidraw'),
    ]),
  );
  expect(withDrawings.map((n) => [n.title, n.path])).toEqual([
    ['Plan sketch', 'Projects/Plan sketch.excalidraw'],
    ['Planning', 'Planning.md'],
    ['Plan', 'Plan.excalidraw'],
  ]);
  const ranked = results('plan', withDrawings, [], []).map((r) =>
    r.kind === 'note' ? r.note.path : r.kind,
  );
  expect(ranked).toEqual([
    'Plan.excalidraw',
    'Planning.md',
    'Projects/Plan sketch.excalidraw',
    'search',
  ]);
});

test('the footer says what Enter does to the selected row', () => {
  const [plan] = entriesOf(tree);
  const says = (row?: Parameters<typeof hintsFor>[0]) =>
    hintsFor(row, true).map((h) => `${h.keys.join(' ')} ${h.does}`);
  expect(says({ kind: 'note', note: plan! })).toEqual([
    '↑ ↓ Navigate',
    'Enter Open',
    '⌘ Enter Open in other Pane',
    'Esc Close',
  ]);
  expect(says({ kind: 'command', command: {} })).toContain('Enter Run');
  expect(says({ kind: 'option' })).toContain('Enter Choose');
  expect(says({ kind: 'create', text: 'a' })).toContain('Enter Create');
  expect(says({ kind: 'search', text: 'a' })).toContain('Enter Search');
});

test('the footer offers no other Pane for a Drawing or while one shows, and no Enter without a row', () => {
  const [plan] = entriesOf(tree);
  const drawing = { title: 'Map', path: 'Map.excalidraw', folder: '', key: 'map' };
  const opens = ['Navigate', 'Open', 'Close'];
  expect(hintsFor({ kind: 'note', note: drawing }, true).map((h) => h.does)).toEqual(opens);
  expect(hintsFor({ kind: 'note', note: plan! }, false).map((h) => h.does)).toEqual(opens);
  expect(hintsFor(undefined, true).map((h) => h.does)).toEqual(['Navigate', 'Close']);
});
