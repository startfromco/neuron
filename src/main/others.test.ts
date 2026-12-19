import { expect, test } from 'vitest';
import type { Listings } from '../shared/changes';
import { toOthers, toOthersUnfollowed } from './others';

const listings: Listings = {
  notebook: { removed: ['Work'], put: [] },
  archive: { folder: '.archive', removed: [], put: [] },
  trash: { folder: '.trash', removed: [], put: [] },
};

test('a rename in one window moves the Tabs of the others', () => {
  const told = toOthers(listings, [
    { from: 'Plan.md', to: 'Goals.md', notes: ['Plan.md'], written: { 'Home.md': '[[Goals]]' } },
  ]);
  expect(told.moved).toEqual([{ from: 'Plan.md', to: 'Goals.md' }]);
  expect(told.changed).toEqual(['Home.md']);
  expect(told.removed).toEqual([]);
  expect(told.listing).toBe(listings.notebook);
});

test('a Note trashed in one window is gone from the others, never followed into the Trash', () => {
  const told = toOthers(listings, [
    {
      from: 'Plan.md',
      to: '.trash/Plan.md',
      notes: ['Plan.md'],
      written: { '.trash/Plan.md': '---\ntrashed: 2026-12-19\n---\n' },
      after: ['.trash/Plan.md'],
      drawings: [],
    },
  ]);
  expect(told.moved).toEqual([]);
  expect(told.removed).toEqual(['Plan.md']);
  expect(told.changed).toEqual([]);
});

test('a Folder archived in one window takes each of its Notes and Drawings from the others', () => {
  const told = toOthers(listings, [
    {
      from: 'Work',
      to: '.archive/Work',
      notes: ['Work/a.md', 'Work/Deep/b.md'],
      written: {},
      after: ['.archive/Work/a.md', '.archive/Work/Deep/b.md'],
      // A clash in the Folder it merged into renamed the Drawing.
      drawings: ['.archive/Work/Board 2.excalidraw'],
      drawingsBefore: ['Work/Board.excalidraw'],
    },
  ]);
  expect(told.moved).toEqual([]);
  expect(told.removed.toSorted()).toEqual(['Work/Board.excalidraw', 'Work/Deep/b.md', 'Work/a.md']);
});

test('a Drawing trashed alone is gone from the others', () => {
  const told = toOthers(listings, [
    {
      from: 'Board.excalidraw',
      to: '.trash/Board.excalidraw',
      notes: [],
      written: {},
      after: [],
      drawings: ['.trash/Board.excalidraw'],
      drawingsBefore: ['Board.excalidraw'],
    },
  ]);
  expect(told.removed).toEqual(['Board.excalidraw']);
});

test('a Folder restored in one window shows its Notes and Drawings to the others as added', () => {
  const told = toOthers(listings, [
    {
      from: '.trash/Work',
      to: 'Work',
      notes: ['.trash/Work/a.md'],
      written: { 'Work/a.md': 'a' },
      after: ['Work/a.md'],
      drawings: ['Work/Board.excalidraw'],
      drawingsBefore: ['.trash/Work/Board.excalidraw'],
    },
  ]);
  expect(told.moved).toEqual([]);
  expect(told.removed).toEqual([]);
  expect(told.changed.toSorted()).toEqual(['Work/Board.excalidraw', 'Work/a.md']);
});

test('a move from the Archive to the Trash is gone from the others', () => {
  const told = toOthers(listings, [
    {
      from: '.archive/Plan.md',
      to: '.trash/.archive/Plan.md',
      notes: ['.archive/Plan.md'],
      written: {},
      after: ['.trash/.archive/Plan.md'],
    },
  ]);
  expect(told.moved).toEqual([]);
  expect(told.changed).toEqual([]);
  expect(told.removed).toEqual(['.archive/Plan.md']);
});

test('the Archive and Trash changes go along only when the action reached them', () => {
  expect(toOthers(listings, []).specials).toBeUndefined();
  const trashed: Listings = {
    ...listings,
    trash: {
      folder: '.trash',
      removed: [],
      put: [{ kind: 'folder', name: '.trash', path: '.trash', children: [] }],
    },
  };
  expect(toOthers(trashed, []).specials).toEqual({
    archive: trashed.archive,
    trash: trashed.trash,
  });
});

test('an action main could not follow has the others read again, closing what moved away', () => {
  const told = toOthersUnfollowed([
    { from: 'Plan.md', to: 'Goals.md', notes: ['Plan.md'], written: { 'Home.md': '[[Goals]]' } },
    {
      from: 'Work',
      to: '.trash/Work',
      notes: ['Work/Ideas.md'],
      written: {},
      drawingsBefore: ['Work/Board.excalidraw'],
    },
    { from: 'Todo.md', to: 'Todo.md', notes: ['Todo.md'], written: { 'Todo.md': '#bookmark' } },
  ]);
  expect(told).toEqual({
    listing: { removed: [], put: [] },
    changed: ['Home.md', 'Todo.md'],
    removed: ['Plan.md', 'Work/Ideas.md', 'Work/Board.excalidraw'],
    moved: [],
    reread: true,
  });
});
