import type { RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import { expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import {
  afterLeaving,
  allFolders,
  cleanName,
  click,
  dropOn,
  bookmarkRows,
  itemCount,
  jump,
  latestOnly,
  menuKey,
  movedTree,
  neighbour,
  placeOf,
  positions,
  press,
  movedFolds,
  reveal,
  rightClick,
  rowMenu,
  selectionNotes,
  untitled,
  visibleRows,
  withDraft,
  draftPath,
  type Selection,
} from './explorer';
import { commands } from './commands';
import { restore, type Navigation } from './navigation';

const note = (path: string): Item => ({
  kind: 'note',
  name: path.split('/').at(-1)!,
  path: `${path}.md`,
  modified: 0,
});
const folder = (path: string, ...children: Item[]): Folder => ({
  kind: 'folder',
  name: path.split('/').at(-1)!,
  path,
  children,
});

// Already in Explorer order, as readTree gives it.
const tree = folder(
  '',
  folder('Areas'),
  folder(
    'Projects',
    folder('Projects/Neuron', note('Projects/Neuron/Spec')),
    note('Projects/Plan'),
  ),
  note('Inbox'),
  note('Ideas'),
);

const shown = (unfolded: string[]) =>
  visibleRows(tree, new Set(unfolded)).map((row) => `${'  '.repeat(row.depth)}${row.item.name}`);

const at = (selected: string, ...unfolded: string[]): Selection => ({
  selected,
  unfolded: new Set(unfolded),
});

const after = (s: Selection, ...keys: string[]) => {
  for (const key of keys) s = press(visibleRows(tree, s.unfolded), s, key);
  return { selected: s.selected, unfolded: [...s.unfolded].sort() };
};

test('shows only the top level until Folders are unfolded, then their children indented beneath', () => {
  expect(shown([])).toEqual(['Areas', 'Projects', 'Inbox', 'Ideas']);
  expect(shown(['Projects', 'Projects/Neuron'])).toEqual([
    'Areas',
    'Projects',
    '  Neuron',
    '    Spec',
    '  Plan',
    'Inbox',
    'Ideas',
  ]);
});

test('keeps the children of a folded Folder hidden even when they were unfolded', () => {
  expect(shown(['Projects/Neuron'])).toEqual(['Areas', 'Projects', 'Inbox', 'Ideas']);
});

test('Up and Down move between visible rows and stop at the ends', () => {
  expect(after(at('Areas'), 'ArrowDown', 'ArrowDown').selected).toBe('Inbox.md');
  expect(after(at('Areas'), 'ArrowUp').selected).toBe('Areas');
  expect(after(at('Ideas.md'), 'ArrowDown').selected).toBe('Ideas.md');
  expect(after(at('Projects', 'Projects'), 'ArrowDown').selected).toBe('Projects/Neuron');
});

test('Right unfolds a Folder, then steps to its first child', () => {
  expect(after(at('Projects'), 'ArrowRight')).toEqual({
    selected: 'Projects',
    unfolded: ['Projects'],
  });
  expect(after(at('Projects'), 'ArrowRight', 'ArrowRight')).toEqual({
    selected: 'Projects/Neuron',
    unfolded: ['Projects'],
  });
});

test('Right on an unfolded empty Folder or on a Note does nothing', () => {
  expect(after(at('Areas', 'Areas'), 'ArrowRight')).toEqual({
    selected: 'Areas',
    unfolded: ['Areas'],
  });
  expect(after(at('Inbox.md'), 'ArrowRight')).toEqual({ selected: 'Inbox.md', unfolded: [] });
});

test('Left folds an unfolded Folder, otherwise jumps to the parent Folder', () => {
  expect(after(at('Projects/Neuron', 'Projects', 'Projects/Neuron'), 'ArrowLeft')).toEqual({
    selected: 'Projects/Neuron',
    unfolded: ['Projects'],
  });
  expect(after(at('Projects/Neuron/Spec.md', 'Projects', 'Projects/Neuron'), 'ArrowLeft')).toEqual({
    selected: 'Projects/Neuron',
    unfolded: ['Projects', 'Projects/Neuron'],
  });
  expect(after(at('Projects/Plan.md', 'Projects'), 'ArrowLeft')).toEqual({
    selected: 'Projects',
    unfolded: ['Projects'],
  });
  expect(after(at('Inbox.md'), 'ArrowLeft').selected).toBe('Inbox.md');
});

test('Enter toggles a Folder', () => {
  expect(after(at('Projects'), 'Enter').unfolded).toEqual(['Projects']);
  expect(after(at('Projects'), 'Enter', 'Enter').unfolded).toEqual([]);
});

test('typing jumps to the next visible row whose Title starts with the letters, wrapping, without filtering', () => {
  const rows = visibleRows(tree, new Set(['Projects']));
  expect(jump(rows, 'Areas', 'i')).toBe('Inbox.md');
  expect(jump(rows, 'Inbox.md', 'i')).toBe('Ideas.md');
  expect(jump(rows, 'Ideas.md', 'i')).toBe('Inbox.md');
  expect(jump(rows, 'Inbox.md', 'in')).toBe('Inbox.md');
  expect(jump(rows, 'Areas', 'p')).toBe('Projects');
  expect(jump(rows, 'Projects', 'P')).toBe('Projects/Plan.md');
  expect(jump(rows, 'Areas', 'Spec')).toBe('Areas');
  expect(jump([], 'Areas', 'ab')).toBe('Areas');
});

test('revealing a row unfolds the Folders above it, and changes nothing when they are unfolded', () => {
  expect([...reveal(new Set(['Areas']), 'Projects/Neuron/Spec.md')].sort()).toEqual([
    'Areas',
    'Projects',
    'Projects/Neuron',
  ]);
  const unfolded = new Set(['Projects']);
  expect(reveal(unfolded, 'Projects/Plan.md')).toBe(unfolded);
  expect(reveal(unfolded, 'Inbox.md')).toBe(unfolded);
});

test('a selection that is no longer visible counts as the first row', () => {
  expect(after(at('Gone.md'), 'ArrowDown').selected).toBe('Projects');
});

test('unfolding a Folder in a 10,000-Note Notebook takes well under 16 ms', () => {
  // The model's share of the unfold budget; the virtualised list draws only the rows on screen.
  const big = folder(
    '',
    ...Array.from({ length: 100 }, (_, f) =>
      folder(`F${f}`, ...Array.from({ length: 100 }, (_, n) => note(`F${f}/N${n}`))),
    ),
  );
  const unfolded = new Set(Array.from({ length: 99 }, (_, f) => `F${f}`));
  const s: Selection = { selected: 'F99', unfolded };
  visibleRows(big, unfolded); // warm up
  // Best of up to 10 runs: the rest of the suite in parallel slows a run but never speeds one.
  let took = Infinity;
  let rows: ReturnType<typeof visibleRows> = [];
  for (let run = 0; run < 10 && took >= 16; run++) {
    const start = performance.now();
    const next = press(visibleRows(big, s.unfolded), s, 'ArrowRight');
    rows = visibleRows(big, next.unfolded);
    took = Math.min(took, performance.now() - start);
  }
  expect(rows.length).toBe(10_100);
  expect(took).toBeLessThan(16);
});

test('New Note and New Folder land in the selected Folder, beside the selected Note, in the Folder of the Note showing, or at the root', () => {
  expect(placeOf(tree, 'Projects/Neuron', null)).toBe('Projects/Neuron');
  expect(placeOf(tree, 'Projects/Plan.md', null)).toBe('Projects');
  expect(placeOf(tree, 'Inbox.md', 'Projects/Neuron/Spec.md')).toBe('Projects/Neuron');
  // Nothing selected: the Explorer highlights its first row, so that is where new things go.
  expect(placeOf(tree, null, null)).toBe('Areas');
  expect(placeOf(folder(''), null, null)).toBe('');
  expect(placeOf(tree, 'Gone.md', null)).toBe('');
});

test('new Notes are named Untitled, then Untitled 2, inside their Folder', () => {
  const t = folder('', note('Untitled'), note('untitled 2'), folder('P', note('P/Plan')));
  expect(untitled(t, '')).toBe('Untitled 3.md');
  expect(untitled(t, 'P')).toBe('P/Untitled.md');
});

test('a new Folder row shows first in its Folder, one level in', () => {
  const draft = { parent: 'Projects', kind: 'folder', name: '' } as const;
  const rows = withDraft(visibleRows(tree, new Set(['Projects'])), draft);
  expect(rows.map((r) => `${'  '.repeat(r.depth)}${r.item.path}`)).toEqual([
    'Areas',
    'Projects',
    '  Projects/',
    '  Projects/Neuron',
    '  Projects/Plan.md',
    'Inbox.md',
    'Ideas.md',
  ]);
  expect(withDraft(visibleRows(tree, new Set()), { ...draft, parent: '' })[0]!.item.path).toBe('/');
});

test('a new Note or Drawing row from the Row menu shows first in its Folder, as its kind', () => {
  const unfolded = new Set(['Projects']);
  const note = withDraft(visibleRows(tree, unfolded), {
    parent: 'Projects',
    kind: 'note',
    name: 'Untitled',
  })[2]!;
  expect(note).toEqual({
    item: { kind: 'note', name: 'Untitled', path: 'Projects/.md', modified: 0 },
    depth: 1,
  });
  const drawing = withDraft(visibleRows(tree, unfolded), {
    parent: '',
    kind: 'drawing',
    name: 'Untitled',
  })[0]!;
  expect(drawing.item).toMatchObject({ kind: 'drawing', path: '/.excalidraw' });
  expect(draftPath({ parent: 'Projects', kind: 'note', name: '' })).toBe('Projects/.md');
  expect(draftPath({ parent: 'Projects', kind: 'folder', name: '' })).toBe('Projects/');
});

test('/ : # ^ [ ] | cannot be typed in a name', () => {
  expect(cleanName('a/b:c#d^e[f]g|h')).toBe('abcdefgh');
});

test('a name pasted across lines keeps its words on one line', () => {
  expect(cleanName('Two\nlines\r\nand\rhere')).toBe('Two lines and here');
});

test('a renamed Note takes its new name and place among its siblings', () => {
  const t = folder('', folder('Work', note('Work/a'), note('Work/c')), note('b'));
  expect(movedTree(t, 'Work/a.md', 'Work/d.md')).toEqual(
    folder('', folder('Work', note('Work/c'), note('Work/d')), note('b')),
  );
});

test('a renamed Folder moves everything under it', () => {
  const t = folder('', folder('A'), folder('Work', folder('Work/Old', note('Work/Old/x'))));
  expect(movedTree(t, 'Work', 'B')).toEqual(
    folder('', folder('A'), folder('B', folder('B/Old', note('B/Old/x')))),
  );
});

test('Bookmarks lists the bookmarked Notes flat and A to Z, with no Folders', () => {
  const rows = bookmarkRows(
    tree,
    new Set(['Projects/Neuron/Spec.md', 'Inbox.md', 'Projects/Plan.md', 'Gone.md']),
  );
  expect(rows).toEqual([
    { item: note('Inbox'), depth: 0 },
    { item: note('Projects/Plan'), depth: 0 },
    { item: note('Projects/Neuron/Spec'), depth: 0 },
  ]);
  expect(bookmarkRows(tree, new Set())).toEqual([]);
});

test('a moved Note or Folder leaves its Folder and takes its place in the new one', () => {
  const t = folder('', folder('Home', note('Home/z')), folder('Work', note('Work/a')), note('b'));
  expect(movedTree(t, 'Work/a.md', 'Home/a.md')).toEqual(
    folder('', folder('Home', note('Home/a'), note('Home/z')), folder('Work'), note('b')),
  );
  expect(movedTree(t, 'Work', 'Home/Work')).toEqual(
    folder('', folder('Home', folder('Home/Work', note('Home/Work/a')), note('Home/z')), note('b')),
  );
  expect(movedTree(t, 'Home/z.md', 'z.md')).toEqual(
    folder('', folder('Home'), folder('Work', note('Work/a')), note('b'), note('z')),
  );
});

test('a row that left selects the next row still there, or the previous one when it was last', () => {
  const before = visibleRows(tree, new Set(['Projects']));
  const without = (...paths: string[]) => before.filter((row) => !paths.includes(row.item.path));
  expect(neighbour(before, without('Projects/Plan.md'), 'Projects/Plan.md')).toBe('Inbox.md');
  expect(neighbour(before, without('Ideas.md'), 'Ideas.md')).toBe('Inbox.md');
  expect(
    neighbour(before, without('Projects', 'Projects/Neuron', 'Projects/Plan.md'), 'Projects'),
  ).toBe('Inbox.md');
  expect(neighbour(before, [], 'Inbox.md')).toBeNull();
});

test('a tree read overtaken by a later one is dropped, so a rename is not undone on screen', async () => {
  const pending: ((tree: string) => void)[] = [];
  const read = latestOnly(() => new Promise<string>((done) => pending.push(done)));
  const first = read(); // after the first rename
  const second = read(); // after the second rename
  pending[1]!('renamed twice');
  pending[0]!('renamed once');
  expect(await second).toBe('renamed twice');
  expect(await first).toBeUndefined();
});

test('a tree that changed outside the app overtakes a read started before it', async () => {
  let done!: (tree: string) => void;
  const tree = latestOnly((pushed?: string) =>
    pushed ? Promise.resolve(pushed) : new Promise<string>((d) => (done = d)),
  );
  const read = tree(); // a rescan after a rename
  const outside = tree('changed outside');
  done('read before the change');
  expect(await outside).toBe('changed outside');
  expect(await read).toBeUndefined();
});

test('an unfolded Folder, and the Folders inside it, stay unfolded once it is renamed or moved', () => {
  const unfolded = new Set(['Projects', 'Projects/Neuron', 'Areas']);
  expect([...movedFolds(unfolded, 'Projects', 'Work')].sort()).toEqual([
    'Areas',
    'Work',
    'Work/Neuron',
  ]);
  expect(movedFolds(unfolded, 'Inbox.md', 'Done.md')).toBe(unfolded);
});

test('every Folder in the Notebook, at every depth, and no Notes', () => {
  const tree = folder('', folder('A', folder('A/B', note('A/B/x'))), note('y'), folder('C'));
  expect([...allFolders(tree)].sort()).toEqual(['A', 'A/B', 'C']);
});

test('positions counts each row among its siblings, past unfolded Folders', () => {
  const tree = folder('', folder('A', note('A/x'), note('A/y')), note('b'), note('c'));
  const rows = visibleRows(tree, new Set(['A']));
  expect(rows.map((r) => r.item.path)).toEqual(['A', 'A/x.md', 'A/y.md', 'b.md', 'c.md']);
  expect(positions(rows)).toEqual({ pos: [1, 1, 2, 2, 3], size: [3, 2, 2, 3, 3] });
});

test('a Folder counts its items in words', () => {
  expect([0, 1, 2, 108].map(itemCount)).toEqual(['empty', '1 item', '2 items', '108 items']);
});

// Projects and Projects/Neuron unfolded: Areas, Projects, Neuron, Spec, Plan, Inbox, Ideas.
const open = new Set(['Projects', 'Projects/Neuron']);
const openRows = visibleRows(tree, open);
const many = (selected: string, paths: string[], anchor = selected): Selection => ({
  selected,
  unfolded: open,
  paths,
  anchor,
});
const picked = (s: Selection) => ({ selected: s.selected, paths: s.paths, anchor: s.anchor });

test('a plain click selects only the clicked row and makes it the anchor', () => {
  const s = click(openRows, many('Inbox.md', ['Inbox.md', 'Ideas.md']), 'Projects/Plan.md');
  expect(picked(s)).toEqual({
    selected: 'Projects/Plan.md',
    paths: ['Projects/Plan.md'],
    anchor: 'Projects/Plan.md',
  });
});

test('⌘-click adds a row to the Selection, or takes it out', () => {
  const added = click(openRows, many('Areas', ['Areas']), 'Inbox.md', { meta: true });
  expect(picked(added)).toEqual({
    selected: 'Inbox.md',
    paths: ['Areas', 'Inbox.md'],
    anchor: 'Inbox.md',
  });
  // Taking out the current row hands it to the next selected row, else the one before.
  const out = click(openRows, many('Inbox.md', ['Areas', 'Inbox.md', 'Ideas.md']), 'Inbox.md', {
    meta: true,
  });
  expect(picked(out)).toEqual({
    selected: 'Ideas.md',
    paths: ['Areas', 'Ideas.md'],
    anchor: 'Ideas.md',
  });
  // The last selected row stays: the Selection is never empty.
  const last = click(openRows, many('Inbox.md', ['Inbox.md']), 'Inbox.md', { meta: true });
  expect(last.paths).toEqual(['Inbox.md']);
});

test('⇧-click selects every visible row from the anchor to the clicked one, keeping the anchor', () => {
  const s = click(openRows, many('Projects/Plan.md', ['Projects/Plan.md']), 'Projects', {
    shift: true,
  });
  expect(picked(s)).toEqual({
    selected: 'Projects',
    paths: ['Projects', 'Projects/Neuron', 'Projects/Neuron/Spec.md', 'Projects/Plan.md'],
    anchor: 'Projects/Plan.md',
  });
  // A second ⇧-click replaces the range, from the same anchor.
  expect(click(openRows, s, 'Inbox.md', { shift: true }).paths).toEqual([
    'Projects/Plan.md',
    'Inbox.md',
  ]);
});

test('⌘⇧-click adds the range to the rows already selected', () => {
  const s = click(openRows, many('Projects/Plan.md', ['Areas', 'Projects/Plan.md']), 'Ideas.md', {
    meta: true,
    shift: true,
  });
  expect(s.paths).toEqual(['Areas', 'Projects/Plan.md', 'Inbox.md', 'Ideas.md']);
});

test('a ⇧ range takes the rows that show: a folded Folder counts as its one row', () => {
  const rows = visibleRows(tree, new Set(['Projects']));
  const s = click(rows, { selected: 'Areas', unfolded: new Set(['Projects']) }, 'Inbox.md', {
    shift: true,
  });
  expect(s.paths).toEqual(['Areas', 'Projects', 'Projects/Neuron', 'Projects/Plan.md', 'Inbox.md']);
});

test('⇧ with Up or Down grows and shrinks the Selection from the anchor', () => {
  const down = press(openRows, many('Projects/Plan.md', ['Projects/Plan.md']), 'ArrowDown', {
    shift: true,
  });
  expect(picked(down)).toEqual({
    selected: 'Inbox.md',
    paths: ['Projects/Plan.md', 'Inbox.md'],
    anchor: 'Projects/Plan.md',
  });
  const back = press(openRows, down, 'ArrowUp', { shift: true });
  expect(picked(back).paths).toEqual(['Projects/Plan.md']);
  const up = press(openRows, back, 'ArrowUp', { shift: true });
  expect(picked(up)).toEqual({
    selected: 'Projects/Neuron/Spec.md',
    paths: ['Projects/Neuron/Spec.md', 'Projects/Plan.md'],
    anchor: 'Projects/Plan.md',
  });
});

test('a plain arrow key returns to a Selection of one', () => {
  const s = press(openRows, many('Inbox.md', ['Areas', 'Inbox.md'], 'Areas'), 'ArrowDown');
  expect(picked(s)).toEqual({ selected: 'Ideas.md', paths: ['Ideas.md'], anchor: 'Ideas.md' });
  const left = press(
    openRows,
    many('Projects/Plan.md', ['Inbox.md', 'Projects/Plan.md']),
    'ArrowLeft',
  );
  expect(picked(left)).toEqual({ selected: 'Projects', paths: ['Projects'], anchor: 'Projects' });
});

test('⌘A selects every visible row, keeping the current row', () => {
  const s = press(openRows, many('Inbox.md', ['Inbox.md']), 'a', { meta: true });
  expect(s.selected).toBe('Inbox.md');
  expect(s.paths).toEqual(openRows.map((row) => row.item.path));
});

test('when selected rows leave, the rest stay selected; when the current row leaves, its neighbour is the Selection', () => {
  const without = (...paths: string[]) => openRows.filter((row) => !paths.includes(row.item.path));
  expect(afterLeaving(openRows, without('Areas'), 'Inbox.md', ['Areas', 'Inbox.md'])).toEqual({
    selected: 'Inbox.md',
    paths: ['Inbox.md'],
  });
  expect(
    afterLeaving(openRows, without('Inbox.md', 'Projects/Plan.md'), 'Inbox.md', [
      'Projects/Plan.md',
      'Inbox.md',
    ]),
  ).toEqual({ selected: 'Ideas.md', paths: ['Ideas.md'] });
  // Nothing selected left: nothing changes.
  expect(afterLeaving(openRows, without('Areas'), 'Inbox.md', ['Inbox.md'])).toBeNull();
});

test('the Notes a Selection holds: selected Notes, and every Note under a selected Folder; Drawings are not Notes', () => {
  const tree = folder('', folder('F', note('F/C'), folder('F/G', note('F/G/D'))), note('A'), {
    kind: 'drawing',
    name: 'Plan',
    path: 'Plan.excalidraw',
    modified: 0,
  });
  expect(selectionNotes(tree, ['F', 'A.md', 'F/C.md', 'Plan.excalidraw'])).toEqual([
    'A.md',
    'F/C.md',
    'F/G/D.md',
  ]);
  expect(selectionNotes(tree, ['Plan.excalidraw'])).toEqual([]);
  // A Note outside the tree, as in the Archive View, still counts.
  expect(selectionNotes(tree, ['.archive/B.md'])).toEqual(['.archive/B.md']);
});

/** Whether each Command applies with `nav`, as the window asks the Command table. */
const table = (nav: Navigation) => (name: string) => {
  const c = commands.find((c) => c.name === name)!;
  const notes = nav.paths.filter((p) => p.endsWith('.md'));
  return !c.when || c.when(nav, { themes: [], note: null, split: false, putAway: false, notes });
};
const inView = (base: Navigation['base'], selected: string, paths: string[] = []): Navigation => ({
  ...restore([], selected),
  base,
  selected,
  selectedBookmark: selected,
  paths,
});
const labels = (...args: Parameters<typeof rowMenu>) => rowMenu(...args).map((e) => e.label);

test('the Row menu of a Note, a Drawing and a Folder in the Explorer', () => {
  const drawing: Item = { kind: 'drawing', name: 'Plan', path: 'Plan.excalidraw', modified: 0 };
  expect(labels(note('A'), 'explorer', table(inView('explorer', 'A.md')))).toEqual([
    'Open',
    'Open in other Pane',
    'Rename',
    'Move',
    'Bookmark',
    'Archive',
    'Trash',
    'Reveal in Finder',
  ]);
  expect(labels(note('A'), 'explorer', table(inView('explorer', 'A.md')), true)).toContain(
    'Remove Bookmark',
  );
  // Open in other Pane and Bookmark are for Notes; the Command table leaves them out for a Drawing.
  expect(labels(drawing, 'explorer', table(inView('explorer', drawing.path)))).toEqual([
    'Open',
    'Rename',
    'Move',
    'Archive',
    'Trash',
    'Reveal in Finder',
  ]);
  expect(labels(folder('F'), 'explorer', table(inView('explorer', 'F')))).toEqual([
    'New Note',
    'New Drawing',
    'New Folder',
    'Rename',
    'Move',
    'Archive',
    'Trash',
    'Reveal in Finder',
  ]);
});

test('the Row menu of the empty space below the rows holds the list-wide Commands, in the Explorer only', () => {
  expect(labels(null, 'explorer', table(inView('explorer', 'A.md')))).toEqual([
    'New Note',
    'New Drawing',
    'New Folder',
    'Expand all Folders',
    'Collapse all Folders',
  ]);
  for (const view of ['bookmarks', 'archive', 'trash', 'attachments'] as const)
    expect(labels(null, view, table(inView(view, 'A.md')))).toEqual([]);
});

test('the Row menu in the Archive, Trash, Attachments and Bookmarks Views', () => {
  expect(labels(note('.archive/A'), 'archive', table(inView('archive', '.archive/A.md')))).toEqual([
    'Open',
    'Unarchive',
    'Reveal in Finder',
  ]);
  expect(labels(note('.trash/A'), 'trash', table(inView('trash', '.trash/A.md')))).toEqual([
    'Open',
    'Restore',
    'Reveal in Finder',
  ]);
  const image: Item = { kind: 'note', name: 'cat.png', path: 'attachments/cat.png', modified: 0 };
  expect(labels(image, 'attachments', table(inView('attachments', image.path)))).toEqual([
    'Open',
    'Reveal in Finder',
  ]);
  expect(labels(note('A'), 'bookmarks', table(inView('bookmarks', 'A.md')), true)).toEqual([
    'Open',
    'Open in other Pane',
    'Remove Bookmark',
    'Reveal in Finder',
  ]);
  // A Folder is unfolded, not opened.
  expect(labels(folder('.archive/F'), 'archive', table(inView('archive', '.archive/F')))).toEqual([
    'Unarchive',
    'Reveal in Finder',
  ]);
});

test('with several rows selected the Row menu keeps the batch Commands and leaves out what acts on one row', () => {
  const several = inView('explorer', 'A.md', ['A.md', 'B.md']);
  expect(labels(note('A'), 'explorer', table(several))).toEqual([
    'Move',
    'Bookmark',
    'Archive',
    'Trash',
    'Reveal in Finder',
  ]);
  expect(
    labels(folder('F'), 'explorer', table({ ...several, selected: 'F', paths: ['F', 'A.md'] })),
  ).toEqual([
    'New Note',
    'New Drawing',
    'New Folder',
    'Move',
    'Archive',
    'Trash',
    'Reveal in Finder',
  ]);
  const trash = inView('trash', '.trash/A.md', ['.trash/A.md', '.trash/B.md']);
  expect(labels(note('.trash/A'), 'trash', table(trash))).toEqual(['Restore', 'Reveal in Finder']);
  // Each entry runs the Command of that name from the table.
  expect(rowMenu(note('.archive/A'), 'archive', () => true).map((e) => e.command)).toEqual([
    'Open',
    'Archive',
    'Reveal in Finder',
  ]);
});

test('a right-click outside the Selection selects that row; inside a Selection of several it keeps it, the clicked row current', () => {
  const rows = visibleRows(folder('', folder('F', note('F/C')), note('A'), note('B')), new Set());
  const s: Selection = {
    selected: 'A.md',
    unfolded: new Set(),
    paths: ['A.md', 'B.md'],
    anchor: 'A.md',
  };
  expect(rightClick(rows, s, 'B.md')).toMatchObject({
    selected: 'B.md',
    paths: ['A.md', 'B.md'],
    anchor: 'A.md',
  });
  expect(rightClick(rows, s, 'F')).toMatchObject({ selected: 'F', paths: ['F'] });
});

test('a drop on a Folder moves into it; on a Note or Drawing into its Folder; on empty space to the Notebook root', () => {
  const plan = note('Projects/Plan');
  const sketch: Item = {
    kind: 'drawing',
    name: 'Sketch',
    path: 'Projects/Sketch.excalidraw',
    modified: 0,
  };
  expect(dropOn(['Inbox.md'], folder('Projects'))).toEqual({
    folder: 'Projects',
    paths: ['Inbox.md'],
  });
  expect(dropOn(['Inbox.md'], plan)).toEqual({ folder: 'Projects', paths: ['Inbox.md'] });
  expect(dropOn(['Inbox.md'], sketch)).toEqual({ folder: 'Projects', paths: ['Inbox.md'] });
  expect(dropOn(['Projects/Plan.md', 'Projects/Neuron'], null)).toEqual({
    folder: '',
    paths: ['Projects/Plan.md', 'Projects/Neuron'],
  });
});

test('a drop into the dragged Folder itself or anything under it is refused', () => {
  expect(dropOn(['Projects'], folder('Projects'))).toBeNull();
  expect(dropOn(['Projects'], folder('Projects/Neuron'))).toBeNull();
  expect(dropOn(['Inbox.md', 'Projects'], note('Projects/Neuron/Spec'))).toBeNull();
  // A name that only starts the same is not under it.
  expect(dropOn(['Pro'], folder('Projects'))).toEqual({ folder: 'Projects', paths: ['Pro'] });
});

test('a drop on the Folder the items are already in does nothing; only the items elsewhere move', () => {
  expect(dropOn(['Projects/Plan.md'], folder('Projects'))).toBeNull();
  expect(dropOn(['Projects/Plan.md'], note('Projects/Plan'))).toBeNull();
  expect(dropOn(['Inbox.md', 'Areas'], null)).toBeNull();
  expect(dropOn(['Projects/Plan.md', 'Inbox.md'], folder('Projects'))).toEqual({
    folder: 'Projects',
    paths: ['Inbox.md'],
  });
});

test('a drop moves a selected Folder with what is in it: an item inside it does not move out', () => {
  expect(dropOn(['A', 'A/x.md'], null)).toBeNull();
  expect(dropOn(['A', 'A/x.md', 'Projects/Plan.md'], null)).toEqual({
    folder: '',
    paths: ['Projects/Plan.md'],
  });
  expect(dropOn(['A', 'A/x.md'], folder('Projects'))).toEqual({ folder: 'Projects', paths: ['A'] });
});

/** A keydown as macOS reports it. */
const keydown = (key: string, mods: { meta?: true; ctrl?: true; shift?: true; alt?: true } = {}) =>
  ({
    type: 'keydown',
    key,
    code: '',
    metaKey: !!mods.meta,
    ctrlKey: !!mods.ctrl,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
  }) as KeyboardEvent;

/** A Row menu entry as menuKey sees it. */
type Entry = { label: string; hotkey?: RegisterableHotkeyChord };

test("in the Row menu an entry's Shortcut picks it, as rebound", () => {
  const entries: Entry[] = [
    { label: 'Open in other Pane', hotkey: 'Mod+Enter' },
    { label: 'Rename', hotkey: 'Mod+E' },
    { label: 'Reveal in Finder' },
  ];
  expect(menuKey(keydown('Enter', { meta: true }), entries)).toBe(entries[0]);
  expect(menuKey(keydown('e', { meta: true }), entries)).toBe(entries[1]);
});

test('in the Row menu any other key with a modifier does nothing, so ⌘Enter never picks the highlighted entry', () => {
  const entries: Entry[] = [
    { label: 'Trash', hotkey: 'Mod+Backspace' },
    { label: 'Reveal in Finder' },
  ];
  for (const e of [
    keydown('Enter', { meta: true }),
    keydown('p', { meta: true }),
    keydown('Tab', { ctrl: true }),
    keydown('Enter', { alt: true }),
  ])
    expect(menuKey(e, entries)).toBeNull();
});

test("in the Row menu plain keys are the menu's own", () => {
  const entries: Entry[] = [{ label: 'Open' }, { label: 'Rename', hotkey: 'Mod+Shift+R' }];
  for (const e of [
    keydown('ArrowDown'),
    keydown('Enter'),
    keydown('Escape'),
    keydown('r'),
    keydown('R', { shift: true }),
  ])
    expect(menuKey(e, entries)).toBeUndefined();
});
