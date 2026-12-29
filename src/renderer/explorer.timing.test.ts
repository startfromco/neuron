import { expect, test } from 'vitest';
import { fastest } from '../shared/fastest';
import type { Folder, Item } from '../shared/notebook';
import { press, visibleRows, type Selection } from './explorer';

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
  let rows: ReturnType<typeof visibleRows> = [];
  const took = fastest(16, () => {
    const next = press(visibleRows(big, s.unfolded), s, 'ArrowRight');
    rows = visibleRows(big, next.unfolded);
  });
  expect(rows.length).toBe(10_100);
  expect(took).toBeLessThan(16);
});
