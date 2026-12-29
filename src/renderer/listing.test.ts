import { expect, test } from 'vitest';
import { fastest } from '../shared/fastest';
import type { Folder, Item } from '../shared/notebook';
import { applyChanges, applySpecial, type ListingChanges } from '../shared/changes';
import { listingOf, modifiedOf, reduceListing, wholeReads, type Listing } from './listing';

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

test('an Attachment Neuron added or deleted shows at once, and resolves', () => {
  const before = loaded();
  const scan: Item = { kind: 'note', name: 'scan.pdf', path: 'Attachments/scan.pdf', modified: 3 };
  const added = reduceListing(before, {
    type: 'attached',
    changes: { folder: 'Attachments', removed: [], put: [scan] },
  });
  expect(added.links.resolver.file('scan.pdf', 'Inbox.md')).toBe('Attachments/scan.pdf');
  expect(added.attachments!.children).toEqual([scan]);
  expect(added.tree).toBe(before.tree);
  const again = { folder: 'Attachments', removed: [], put: [{ ...scan }] };
  expect(reduceListing(added, { type: 'attached', changes: again })).toBe(added);
  const gone = reduceListing(added, {
    type: 'attached',
    changes: { folder: 'Attachments', removed: [scan.path], put: [] },
  });
  expect(gone.links.resolver.file('scan.pdf', 'Inbox.md')).toBeNull();
  expect(gone.attachments!.children).toEqual([]);
});

test('an Attachment added before the files were read leaves them unread', () => {
  const changes = { folder: 'Attachments', removed: [], put: [note('Attachments/x')] };
  expect(reduceListing(listingOf(null), { type: 'attached', changes }).files).toBeNull();
});

test("Neuron's own action shows at once from what it changed, Bookmarks following its moves", () => {
  const before = loaded();
  const after = reduceListing(before, {
    type: 'listings',
    listings: {
      notebook: {
        removed: ['Inbox.md', 'Map.excalidraw', 'Work/Ideas.md'],
        put: [note('Work/Inbox', 7), drawing('Work/Map')],
      },
      archive: { folder: 'Archive', removed: [], put: [note('Archive/Work/Ideas', 6)] },
      trash: { folder: 'Trash', removed: ['Trash/Gone.md'], put: [] },
    },
    moves: [
      { from: 'Inbox.md', to: 'Work/Inbox.md' },
      { from: 'Map.excalidraw', to: 'Work/Map.excalidraw' },
      { from: 'Work/Ideas.md', to: 'Archive/Work/Ideas.md' },
    ],
  });
  expect(after.paths).toEqual(['Work/Inbox.md', 'Work/Map.excalidraw', 'Work/Plan.md']);
  expect(after.archived).toEqual(['Archive/Work/Ideas.md', 'Archive/Old.md']);
  expect(after.trash).toEqual(folder('Trash'));
  expect([...after.bookmarked]).toEqual(['Work/Inbox.md']);
  expect(after.bookmarks.map((r) => r.item.path)).toEqual(['Work/Inbox.md']);
  expect(after.links.resolver.link('Inbox', 'Work/Plan.md')).toBe('Work/Inbox.md');
  expect(after.attachments).toBe(before.attachments);
  // The next read finds what the action already shows: nothing changes again.
  let read = reduceListing(after, {
    type: 'notebook',
    tree: folder(
      '',
      folder('Work', note('Work/Inbox', 7), drawing('Work/Map'), note('Work/Plan', 5)),
    ),
  });
  read = reduceListing(read, {
    type: 'archive',
    tree: folder(
      'Archive',
      folder('Archive/Work', note('Archive/Work/Ideas', 6)),
      note('Archive/Old'),
    ),
  });
  read = reduceListing(read, { type: 'trash', tree: folder('Trash') });
  expect(read).toBe(after);
});

test('an action that changed nothing leaves the listing as it was', () => {
  const before = loaded();
  const none = { removed: [], put: [] };
  const after = reduceListing(before, {
    type: 'listings',
    listings: {
      notebook: none,
      archive: { folder: 'Archive', ...none },
      trash: { folder: 'Trash', ...none },
    },
    moves: [{ from: 'Inbox.md', to: 'Inbox.md' }], // a Bookmark written in place
  });
  expect(after).toBe(before);
});

test("a save shows the Note's new modified time in its row alone", () => {
  const before = loaded();
  const after = reduceListing(before, { type: 'saved', path: 'Work/Plan.md', modified: 9 });
  expect(modifiedOf(after, 'Work/Plan.md')).toBe(9);
  for (const key of DERIVED) expect(after[key]).toBe(before[key]);
  expect(after.tree!.children[1]).toBe(before.tree!.children[1]);
  expect(reduceListing(after, { type: 'saved', path: 'Work/Plan.md', modified: 9 })).toBe(after);
  // One not listed (not read yet, or in the Archive) waits for its listing.
  expect(reduceListing(after, { type: 'saved', path: 'Archive/Old.md', modified: 9 })).toBe(after);
});

test('a change in one Folder derives the flat lists without walking the other Folders', () => {
  let looked = 0;
  /** A Folder that counts each look at its children. */
  const watched = (path: string, ...children: Item[]): Folder => {
    const at = folder(path, ...children);
    return {
      ...at,
      get children() {
        looked++;
        return at.children;
      },
    };
  };
  const tree = folder(
    '',
    watched('Big', ...Array.from({ length: 100 }, (_, i) => note(`Big/N${i}`, i))),
    folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6, true)),
  );
  let l = reduceListing(listingOf(tree), { type: 'bookmarks', paths: ['Work/Plan.md'] });
  looked = 0;
  l = reduceListing(l, {
    type: 'changes',
    changes: { removed: ['Work/Ideas.md'], put: [note('Work/Agenda', 9, true)] },
  });
  expect(looked).toBe(0);
  expect(l.paths.slice(-2)).toEqual(['Work/Agenda.md', 'Work/Plan.md']);
  expect(l.entries.at(-2)).toEqual({
    title: 'Agenda',
    path: 'Work/Agenda.md',
    folder: 'Work',
    key: 'agenda',
  });
  expect([...l.online]).toEqual(['Work/Agenda.md']);
  expect(l.bookmarks.map((r) => r.item.path)).toEqual(['Work/Plan.md']);
});

test("a Note's modified time is found by its path, so the Peek can tell when its Note changed", () => {
  const l = loaded();
  expect(modifiedOf(l, 'Work/Plan.md')).toBe(5);
  expect(modifiedOf(l, 'Inbox.md')).toBe(7);
  expect(modifiedOf(l, 'Work')).toBeUndefined();
  expect(modifiedOf(l, 'Work/Gone.md')).toBeUndefined();
  expect(modifiedOf(listingOf(null), 'Inbox.md')).toBeUndefined();
});

// Each case: the changes main sends, and the whole Notebook as a walk after them lists it.
const CHANGES: [string, ListingChanges, Folder][] = [
  [
    'add',
    { removed: [], put: [note('Work/Agenda', 9)] },
    folder(
      '',
      folder('Work', note('Work/Agenda', 9), note('Work/Plan', 5), note('Work/Ideas', 6, true)),
      note('Inbox', 7),
      drawing('Map'),
    ),
  ],
  [
    'remove',
    { removed: ['Inbox.md'], put: [] },
    folder('', folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6, true)), drawing('Map')),
  ],
  [
    'move',
    { removed: ['Work/Plan.md'], put: [note('Later/Plan', 5)] },
    folder(
      '',
      folder('Later', note('Later/Plan', 5)),
      folder('Work', note('Work/Ideas', 6, true)),
      note('Inbox', 7),
      drawing('Map'),
    ),
  ],
  [
    'a batch',
    {
      removed: ['Work', 'Map.excalidraw'],
      put: [note('Inbox', 8), note('Zebra', 1), folder('Done', note('Done/Plan', 5))],
    },
    folder('', folder('Done', note('Done/Plan', 5)), note('Inbox', 8), note('Zebra', 1)),
  ],
  [
    'online-only',
    { removed: [], put: [note('Inbox', 7, true), note('Work/Ideas', 6)] },
    folder(
      '',
      folder('Work', note('Work/Plan', 5), note('Work/Ideas', 6)),
      note('Inbox', 7, true),
      drawing('Map'),
    ),
  ],
];

test.each(CHANGES)(
  'changes (%s) derive what the whole resulting listing derives',
  (_, changes, after) => {
    const changed = reduceListing(loaded(), { type: 'changes', changes });
    const whole = reduceListing(loaded(), { type: 'notebook', tree: after });
    expect(changed.tree).toEqual(whole.tree);
    for (const key of ['entries', 'paths', 'online', 'bookmarks'] as const)
      expect(changed[key]).toEqual(whole[key]);
    expect(changed.links.root).toBe(whole.links.root);
    for (const name of ['Plan', 'Agenda', 'Inbox', 'Ideas', 'Map', 'Old', 'Zebra'])
      expect(changed.links.resolver.link(name, '')).toBe(whole.links.resolver.link(name, ''));
    expect(changed.links.resolver.paths).toEqual(whole.links.resolver.paths);
  },
);

test("changes to one Note's text keep every derived value and every other Folder", () => {
  const before = loaded();
  const after = reduceListing(before, {
    type: 'changes',
    changes: { removed: [], put: [note('Work/Plan', 8)] },
  });
  expect(modifiedOf(after, 'Work/Plan.md')).toBe(8);
  for (const key of DERIVED) expect(after[key]).toBe(before[key]);
  expect(after.tree!.children[1]).toBe(before.tree!.children[1]);
  expect(reduceListing(after, { type: 'changes', changes: { removed: [], put: [] } })).toBe(after);
  expect(
    reduceListing(after, {
      type: 'changes',
      changes: { removed: [], put: [note('Work/Plan', 8)] },
    }),
  ).toBe(after);
});

test('changes heard while a whole read is out apply to the tree it brings; an overtaken read brings none', async () => {
  const pending: ((tree: Folder | null) => void)[] = [];
  const reads = wholeReads(
    () => new Promise<Folder | null>((done) => pending.push(done)),
    (tree, changes: ListingChanges) => tree && applyChanges(tree, changes),
  );
  reads.heard({ removed: [], put: [note('Early')] }); // no read out: the window applied it already

  const first = reads.read(); // a rescan, say after Settings changed
  reads.heard({ removed: ['Inbox.md'], put: [note('Work/Fresh', 9)] });
  const second = reads.read(); // a refresh
  reads.heard({ removed: ['Work/Plan.md'], put: [] });
  pending[0]!(notebook()); // walked before either change
  pending[1]!(folder('', folder('Work', note('Work/Fresh', 9), note('Work/Plan', 5)))); // walked after the first

  expect(await first).toBeUndefined();
  expect(await second).toEqual(folder('', folder('Work', note('Work/Fresh', 9))));

  // Once no read is out, nothing heard is kept for the next.
  reads.heard({ removed: ['Map.excalidraw'], put: [] });
  const third = reads.read();
  pending[2]!(notebook());
  expect(await third).toEqual(notebook());
  const none = reads.read();
  pending[3]!(null);
  expect(await none).toBeNull();
});

test('an Archive or Trash read out when an action lands brings what the action did: items, and the folder made or emptied', async () => {
  const pending: ((tree: Folder | null) => void)[] = [];
  const trash = wholeReads(
    () => new Promise<Folder | null>((done) => pending.push(done)),
    applySpecial,
  );

  const first = trash.read(); // at launch, say: no Trash yet
  trash.heard({ folder: '.trash', removed: [], put: [note('.trash/Plan', 4)] }); // trashed meanwhile
  pending[0]!(null); // walked before the Trash was made
  expect(await first).toEqual(folder('.trash', note('.trash/Plan', 4)));

  const second = trash.read();
  trash.heard({ folder: '.trash', removed: ['.trash'], put: [] }); // emptied meanwhile
  pending[1]!(folder('.trash', note('.trash/Plan', 4)));
  expect(await second).toBeNull();

  // An overtaken read brings nothing; the latest brings what it found.
  const third = trash.read();
  const fourth = trash.read();
  pending[2]!(folder('.trash', note('.trash/Old', 1)));
  pending[3]!(null);
  expect(await third).toBeUndefined();
  expect(await fourth).toBeNull();
});

test('a save, or an outside change to one Note, costs that Note, not the Notebook: far less than listing it again', () => {
  // 100,000 Notes, 100 to a Folder, ten Folders to a Folder, some online-only and bookmarked.
  const level = (path: string, depth: number): Folder =>
    depth === 0
      ? folder(
          path,
          ...Array.from({ length: 100 }, (_, i) =>
            note(`${path}/N${i}`, 1, i % 10 === 0 || undefined),
          ),
        )
      : folder(
          path,
          ...Array.from({ length: 10 }, (_, i) =>
            level(`${path ? `${path}/` : ''}F${i}`, depth - 1),
          ),
        );
  const tree = level('', 3);
  const started = performance.now();
  let listing = reduceListing(listingOf(tree), {
    type: 'bookmarks',
    paths: ['F0/F0/F0/N1.md', 'F9/F9/F9/N99.md'],
  });
  const relisting = performance.now() - started;
  const { paths, entries, online, links } = listing;

  const changes = fastest(relisting, () => {
    for (let i = 0; i < 100; i++) {
      listing = reduceListing(listing, { type: 'saved', path: 'F1/F2/F3/N4.md', modified: 2 + i });
      listing = reduceListing(listing, {
        type: 'changes',
        changes: { removed: [], put: [note(`F5/F6/F7/N${i}`, 3 + i, i % 10 === 0 || undefined)] },
      });
    }
  });

  expect(modifiedOf(listing, 'F1/F2/F3/N4.md')).toBe(101);
  expect(modifiedOf(listing, 'F5/F6/F7/N99.md')).toBe(102);
  expect([listing.paths, listing.entries, listing.online, listing.links]).toEqual([
    paths,
    entries,
    online,
    links,
  ]);
  expect(listing.paths).toBe(paths);
  expect(listing.online).toBe(online);
  expect(listing.links).toBe(links);
  expect(changes).toBeLessThan(relisting);
});
