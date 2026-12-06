import { expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import { jump, press, reveal, visibleRows, type Selection } from './explorer';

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
  const start = performance.now();
  const next = press(visibleRows(big, s.unfolded), s, 'ArrowRight');
  const rows = visibleRows(big, next.unfolded);
  const took = performance.now() - start;
  expect(rows.length).toBe(10_100);
  expect(took).toBeLessThan(16);
});
