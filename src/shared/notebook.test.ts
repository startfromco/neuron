import { describe, expect, it } from 'vitest';
import {
  byName,
  conflicted,
  isIn,
  kindOf,
  nameOf,
  parentOf,
  titleOf,
  type Drawing,
  type Note,
} from './notebook';

describe('conflicted', () => {
  it("recognises Dropbox's form and Neuron's own", () => {
    expect(conflicted("Plan (Dev's conflicted copy 2026-12-06).md")).toBe(true);
    expect(conflicted('Work/Plan (conflicted copy 2026-12-06 2).md')).toBe(true);
    expect(conflicted('Plan (Conflicted Copy 2026-12-06).md')).toBe(true);
  });

  it('recognises a Drawing’s', () => {
    expect(conflicted('Plan (conflicted copy 2026-12-11).excalidraw')).toBe(true);
    expect(conflicted("Plan (Dev's conflicted copy 2026-12-11).excalidraw")).toBe(true);
    expect(conflicted('Plan (conflicted copy 2026-12-11).png')).toBe(false);
  });

  it('needs the words in the trailing brackets', () => {
    expect(conflicted('Plan.md')).toBe(false);
    expect(conflicted('conflicted copy of Plan.md')).toBe(false);
    expect(conflicted('Plan (conflicted copy) draft.md')).toBe(false);
    expect(conflicted('Plan (draft).md')).toBe(false);
  });
});

describe('byName', () => {
  it('sorts Drawings among Notes by name, after Folders', () => {
    const drawing: Drawing = { kind: 'drawing', name: 'B', path: 'B.excalidraw', modified: 0 };
    const items = [note('C'), drawing, note('A')];
    expect(items.sort(byName).map((i) => i.name)).toEqual(['A', 'B', 'C']);
  });

  const note = (name: string): Note => ({ kind: 'note', name, path: `${name}.md`, modified: 0 });

  it('puts a Conflicted copy right after its original', () => {
    const names = ['Plan B', "Plan (Dev's conflicted copy 2026-12-06)", 'Plan', 'Plan 2'];
    expect(
      names
        .map(note)
        .sort(byName)
        .map((n) => n.name),
    ).toEqual(['Plan', "Plan (Dev's conflicted copy 2026-12-06)", 'Plan 2', 'Plan B']);
  });
});

describe('paths', () => {
  it('names a Note by its Title, its filename without the extension, and a Folder by its name', () => {
    expect(titleOf('Projects/Neuron/Walking skeleton.md')).toBe('Walking skeleton');
    expect(titleOf('Inbox.md')).toBe('Inbox');
    expect(nameOf('Projects/Neuron')).toBe('Neuron');
    expect(nameOf('Projects/Plan.md')).toBe('Plan');
    expect(titleOf('Projects/Plan.excalidraw')).toBe('Plan');
  });

  it('tells a Note from a Drawing by its extension, and neither from any other file', () => {
    expect(kindOf('Plan.md')).toBe('note');
    expect(kindOf('Work/Plan.excalidraw')).toBe('drawing');
    expect(kindOf('Plan.excalidraw.md')).toBe('note');
    expect(kindOf('photo.png')).toBe(null);
    expect(kindOf('Plan.draw')).toBe(null);
  });

  it('gives the Folder holding a path, and whether a path is inside a Folder', () => {
    expect(parentOf('Projects/Neuron/Plan.md')).toBe('Projects/Neuron');
    expect(parentOf('Inbox.md')).toBe('');
    expect(isIn('.trash', '.trash/Plan.md')).toBe(true);
    expect(isIn('.trash', '.trashed/Plan.md')).toBe(false);
    expect(isIn('.trash', '.trash')).toBe(false);
    expect(isIn('.trash', null)).toBe(false);
  });
});
