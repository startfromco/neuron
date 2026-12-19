import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes';
import type { Folder, Item } from './notebook';

const note = (path: string, modified = 1): Item => ({
  kind: 'note',
  name: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''),
  path,
  modified,
});
const folder = (path: string, ...children: Item[]): Folder => ({
  kind: 'folder',
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  children,
});

describe('applyChanges', () => {
  const start = folder('', folder('Work', note('Work/Plan.md')), note('Ideas.md'));

  it('puts an added Note in its Folder, in Explorer order', () => {
    expect(applyChanges(start, { removed: [], put: [note('Work/Agenda.md')] })).toEqual(
      folder('', folder('Work', note('Work/Agenda.md'), note('Work/Plan.md')), note('Ideas.md')),
    );
  });

  it('takes a removed Note out, and a removed Folder with everything in it', () => {
    expect(applyChanges(start, { removed: ['Ideas.md'], put: [] })).toEqual(
      folder('', folder('Work', note('Work/Plan.md'))),
    );
    expect(applyChanges(start, { removed: ['Work'], put: [] })).toEqual(
      folder('', note('Ideas.md')),
    );
  });

  it('makes the Folders a put item needs that are not listed yet', () => {
    expect(applyChanges(start, { removed: [], put: [note('New/Deep/Thing.md')] })).toEqual(
      folder(
        '',
        folder('New', folder('New/Deep', note('New/Deep/Thing.md'))),
        folder('Work', note('Work/Plan.md')),
        note('Ideas.md'),
      ),
    );
  });

  it('replaces a changed Note where it is', () => {
    expect(applyChanges(start, { removed: [], put: [note('Ideas.md', 2)] })).toEqual(
      folder('', folder('Work', note('Work/Plan.md')), note('Ideas.md', 2)),
    );
  });

  it('moves a Note as a removal from where it was and a put where it is', () => {
    expect(applyChanges(start, { removed: ['Work/Plan.md'], put: [note('Plan.md')] })).toEqual(
      folder('', folder('Work'), note('Ideas.md'), note('Plan.md')),
    );
  });

  it('puts a Folder whole, replacing what was listed under its path', () => {
    const renamed = folder('Done', note('Done/Plan.md'), note('Done/Review.md'));
    expect(applyChanges(start, { removed: ['Work'], put: [renamed] })).toEqual(
      folder('', renamed, note('Ideas.md')),
    );
  });

  it('shares every Folder the changes leave alone, and the whole tree when they change nothing', () => {
    const tree = folder('', folder('A', note('A/1.md')), folder('B', note('B/1.md')));
    const next = applyChanges(tree, { removed: [], put: [note('B/2.md')] });
    expect(next.children[0]).toBe(tree.children[0]);
    expect(next.children[1]).not.toBe(tree.children[1]);
    expect(applyChanges(tree, { removed: [], put: [] })).toBe(tree);
    expect(applyChanges(tree, { removed: ['C/gone.md'], put: [] })).toBe(tree);
  });
});
