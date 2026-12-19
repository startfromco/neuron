import { expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import { listingOf, modifiedOf, reduceListing, type Listing } from './listing';

const note = (path: string, modified = 0, online?: true): Item => ({
  kind: 'note',
  name: path.split('/').at(-1)!,
  path: `${path}.md`,
  modified,
  ...(online && { online }),
});
const drawing = (path: string): Item => ({
  kind: 'drawing',
  name: path.split('/').at(-1)!,
  path: `${path}.excalidraw`,
  modified: 0,
});
const folder = (path: string, ...children: Item[]): Folder => ({
  kind: 'folder',
  name: path.split('/').at(-1)!,
  path,
  children,
});
// A fresh copy each call: the listing main sends again is equal, never the same object.
const notebook = () =>
  folder(
    '',
    folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6, true)),
    note('Inbox', 7),
    drawing('Map'),
  );
const archive = () => folder('Archive', note('Archive/Old'));

/** A listing with every source loaded, as the window has it after launch. */
function loaded(): Listing {
  let l = listingOf(notebook());
  l = reduceListing(l, { type: 'archive', tree: archive() });
  l = reduceListing(l, { type: 'trash', tree: folder('Trash', note('Trash/Gone')) });
  l = reduceListing(l, { type: 'attachments', tree: folder('Attachments') });
  l = reduceListing(l, { type: 'files', files: { root: '/nb', files: ['photo.png'] } });
  return reduceListing(l, { type: 'bookmarks', paths: ['Inbox.md'] });
}

const DERIVED = ['entries', 'paths', 'online', 'bookmarks', 'links'] as const;

test('a listing equal to the last one leaves every derived value identical', () => {
  let l = loaded();
  const before = l;
  l = reduceListing(l, { type: 'notebook', tree: notebook() });
  l = reduceListing(l, { type: 'archive', tree: archive() });
  l = reduceListing(l, { type: 'trash', tree: folder('Trash', note('Trash/Gone')) });
  l = reduceListing(l, { type: 'attachments', tree: folder('Attachments') });
  l = reduceListing(l, { type: 'files', files: { root: '/nb', files: ['photo.png'] } });
  l = reduceListing(l, { type: 'bookmarks', paths: ['Inbox.md'] });
  expect(l).toBe(before);
  for (const key of DERIVED) expect(l[key]).toBe(before[key]);
  expect(l.links.resolver).toBe(before.links.resolver);
});

test("a change to one Note's Bookmark Property changes only the Bookmarks rows", () => {
  const before = loaded();
  const after = reduceListing(before, { type: 'bookmarks', paths: ['Inbox.md', 'Work/Plan.md'] });
  expect(after.bookmarks.map((r) => r.item.path)).toEqual(['Inbox.md', 'Work/Plan.md']);
  for (const key of ['entries', 'paths', 'online', 'links'] as const)
    expect(after[key]).toBe(before[key]);
  expect(after.tree).toBe(before.tree);
});

test('Neuron bookmarking a Note, or removing its Bookmark, shows in the rows at once', () => {
  let l = loaded();
  l = reduceListing(l, { type: 'bookmarked', paths: ['Work/Plan.md'], on: true });
  expect(l.bookmarks.map((r) => r.item.path)).toEqual(['Inbox.md', 'Work/Plan.md']);
  l = reduceListing(l, { type: 'bookmarked', paths: ['Inbox.md'], on: false });
  expect(l.bookmarks.map((r) => r.item.path)).toEqual(['Work/Plan.md']);
  expect(reduceListing(l, { type: 'bookmarked', paths: ['Inbox.md'], on: false })).toBe(l);
});

test('an added, removed or moved path changes the resolver', () => {
  const before = loaded();
  const added = reduceListing(before, {
    type: 'notebook',
    tree: folder('', ...notebook().children, note('Later')),
  });
  expect(added.links.resolver).not.toBe(before.links.resolver);
  expect(added.links.resolver.link('Later', 'Inbox.md')).toBe('Later.md');
  expect(before.links.resolver.link('Later', 'Inbox.md')).toBeNull();

  const removed = reduceListing(before, {
    type: 'notebook',
    tree: folder(
      '',
      folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6, true)),
      drawing('Map'),
    ),
  });
  expect(removed.links.resolver).not.toBe(before.links.resolver);
  expect(removed.links.resolver.link('Inbox', 'Map.excalidraw')).toBeNull();
  expect(removed.entries.map((e) => e.path)).toEqual([
    'Work/Plan.md',
    'Work/Ideas.md',
    'Map.excalidraw',
  ]);

  const moved = reduceListing(before, {
    type: 'notebook',
    tree: folder(
      '',
      folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6, true), note('Work/Inbox', 7)),
      drawing('Map'),
    ),
  });
  expect(moved.links.resolver).not.toBe(before.links.resolver);
  expect(moved.links.resolver.link('Inbox', 'Map.excalidraw')).toBe('Work/Inbox.md');
  expect(moved.paths).toEqual(['Work/Plan.md', 'Work/Ideas.md', 'Work/Inbox.md', 'Map.excalidraw']);
});

test("a Note's new text keeps the resolver, the paths and the entries, and only its own row changes", () => {
  const before = loaded();
  const after = reduceListing(before, {
    type: 'notebook',
    tree: folder(
      '',
      folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6, true)),
      note('Inbox', 8),
      drawing('Map'),
    ),
  });
  expect(after.tree).not.toBe(before.tree);
  expect(after.tree!.children[0]).toBe(before.tree!.children[0]); // the Work Folder, untouched
  expect(after.tree!.children[1]).not.toBe(before.tree!.children[1]);
  for (const key of ['entries', 'paths', 'online', 'links'] as const)
    expect(after[key]).toBe(before[key]);
  // Inbox is bookmarked, and its row shows its new modified time.
  expect(after.bookmarks).not.toBe(before.bookmarks);
});

test('a Note becoming online-only changes only the online set', () => {
  const before = loaded();
  const after = reduceListing(before, {
    type: 'notebook',
    tree: folder(
      '',
      folder('Work', note('Work/Plan', 5, true), note('Work/Ideas', 6, true)),
      note('Inbox', 7),
      drawing('Map'),
    ),
  });
  expect([...after.online].sort()).toEqual(['Work/Ideas.md', 'Work/Plan.md']);
  for (const key of ['entries', 'paths', 'links', 'bookmarks'] as const)
    expect(after[key]).toBe(before[key]);
});

test('a Note archived or unarchived changes the resolver, and a Link to it still opens it', () => {
  const before = loaded();
  const after = reduceListing(before, {
    type: 'archive',
    tree: folder('Archive', note('Archive/Old'), note('Archive/Older')),
  });
  expect(after.links.resolver).not.toBe(before.links.resolver);
  expect(after.links.resolver.link('Older', 'Inbox.md')).toBe('Archive/Older.md');
  expect(after.paths).toBe(before.paths);
});

test('the Trash and the Attachments change no derived value', () => {
  const before = loaded();
  let after = reduceListing(before, { type: 'trash', tree: folder('Trash') });
  after = reduceListing(after, { type: 'attachments', tree: folder('Attachments', note('x')) });
  expect(after.trash!.children).toEqual([]);
  for (const key of DERIVED) expect(after[key]).toBe(before[key]);
});

test("a new Attachment changes the resolver; the Notebook's root alone changes the links", () => {
  const before = loaded();
  const added = reduceListing(before, {
    type: 'files',
    files: { root: '/nb', files: ['photo.png', 'scan.pdf'] },
  });
  expect(added.links.resolver.file('scan.pdf', 'Inbox.md')).toBe('scan.pdf');
  const moved = reduceListing(before, {
    type: 'files',
    files: { root: '/elsewhere', files: ['photo.png'] },
  });
  expect(moved.links).not.toBe(before.links);
  expect(moved.links.root).toBe('/elsewhere');
});

test("Neuron's own rename or batch Move shows before the next read, Bookmarks following", () => {
  const before = loaded();
  const after = reduceListing(before, {
    type: 'moved',
    moves: [
      { from: 'Inbox.md', to: 'Work/Inbox.md' },
      { from: 'Map.excalidraw', to: 'Work/Map.excalidraw' },
    ],
  });
  expect(after.paths).toEqual([
    'Work/Ideas.md',
    'Work/Inbox.md',
    'Work/Map.excalidraw',
    'Work/Plan.md',
  ]);
  expect([...after.bookmarked]).toEqual(['Work/Inbox.md']);
  expect(after.bookmarks.map((r) => r.item.path)).toEqual(['Work/Inbox.md']);
  expect(after.links.resolver.link('Inbox', 'Work/Plan.md')).toBe('Work/Inbox.md');
  // The next read finds what the move already shows: nothing changes again.
  const read = reduceListing(after, {
    type: 'notebook',
    tree: folder(
      '',
      folder(
        'Work',
        note('Work/Ideas', 6, true),
        note('Work/Inbox', 7),
        drawing('Work/Map'),
        note('Work/Plan', 5),
      ),
    ),
  });
  expect(read).toBe(after);
});

test("a Note's modified time is found by its path, so the Peek can tell when its Note changed", () => {
  const l = loaded();
  expect(modifiedOf(l, 'Work/Plan.md')).toBe(5);
  expect(modifiedOf(l, 'Inbox.md')).toBe(7);
  expect(modifiedOf(l, 'Work')).toBeUndefined();
  expect(modifiedOf(l, 'Work/Gone.md')).toBeUndefined();
  expect(modifiedOf(listingOf(null), 'Inbox.md')).toBeUndefined();
});
