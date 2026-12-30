import { expect, test } from 'vitest';
import { linkIndex } from './links';

test('Notes removed one by one cost themselves, not the Notebook: far less than taking it in again', async () => {
  const paths = Array.from({ length: 50_000 }, (_, i) => `F${i % 100}/Note ${i}.md`);
  // Again when the removing came out slower: a pause in it is enough for that.
  let quicker = false;
  for (let run = 0; run < 5 && !quicker; run++) {
    const links = linkIndex();
    let started = performance.now();
    await links.build(paths, async () => new Map([['F1/Note 1.md', ['Note 2']]]));
    const building = performance.now() - started;

    started = performance.now();
    for (let i = 0; i < 1000; i++) links.gone(`F${i % 100}/Note ${i}.md`);
    quicker = performance.now() - started < building;

    expect(links.linkables()).toEqual(paths.slice(1000));
    expect(links.linksTo(['F2/Note 2.md'])).toEqual([]); // the Note that linked to it is gone
    links.gone('F50'); // a Folder: everything under it
    expect(links.linkables()).toHaveLength(49_000 - 490);
  }
  expect(quicker).toBe(true);
});

test('Notes that lose all Links stay linkable while disappearing from linksTo and changedBy', async () => {
  const links = linkIndex();
  await links.build(
    ['A.md', 'B.md', 'Plain.md'],
    async () =>
      new Map([
        ['A.md', ['B']],
        ['Plain.md', []],
      ]),
  );

  expect(links.linksTo(['B.md'])).toEqual(['A.md']);
  expect(links.changedBy((p) => (p === 'A.md' ? 'Sub/A.md' : p))).toEqual(['A.md']);
  expect(links.changedBy((p) => (p === 'Plain.md' ? 'Sub/Plain.md' : p))).toEqual([]);

  // Removing every Link from A.md keeps A.md resolvable while dropping it as a linker.
  links.saved('A.md', 'No links anymore.');
  expect(links.linksTo(['B.md'])).toEqual([]);
  expect(links.changedBy((p) => (p === 'A.md' ? 'Sub/A.md' : p))).toEqual([]);
  expect(links.linkables().sort()).toEqual(['A.md', 'B.md', 'Plain.md']);
  expect(links.resolver().link('A', 'B.md')).toBe('A.md');

  // A build from an earlier walk must not restore Links that a newer save removed.
  const walkedAt = links.mark();
  links.saved('B.md', 'See [[Plain]].');
  links.saved('B.md', 'Links removed after walk started.');
  await links.build(
    ['A.md', 'B.md', 'Plain.md'],
    async () => new Map([['B.md', ['Plain']]]),
    walkedAt,
  );
  expect(links.linksTo(['Plain.md'])).toEqual([]);
});

test('build clears stale Links for Notes omitted from a sparse stored map or stored as empty', async () => {
  const links = linkIndex();
  links.saved('B.md', 'Target');
  links.saved('A.md', 'See [[B]].');
  links.saved('C.md', 'See [[B]].');
  expect(links.linksTo(['B.md']).sort()).toEqual(['A.md', 'C.md']);

  // A fresh build where A.md was omitted (sparse) and C.md had [] clears both.
  await links.build(['A.md', 'B.md', 'C.md'], async () => new Map([['C.md', []]]));
  expect(links.linksTo(['B.md'])).toEqual([]);
  expect(links.linkables().sort()).toEqual(['A.md', 'B.md', 'C.md']);
});

test('moving, renaming and removing linkless Notes and mixed Folders keeps resolution and Links accurate', async () => {
  const links = linkIndex();
  await links.build(
    ['Work/Linker.md', 'Work/Plain.md', 'Target.md'],
    async () => new Map([['Work/Linker.md', ['Target', 'Plain']]]),
  );

  // Move a linkless Note: its linkers notice the rename, and it stays resolvable at its new path.
  expect(links.changedBy((p) => (p === 'Work/Plain.md' ? 'Work/Quiet.md' : p))).toEqual([
    'Work/Linker.md',
  ]);
  links.moved([['Work/Plain.md', 'Work/Quiet.md']]);
  expect(links.linkables().sort()).toEqual(['Target.md', 'Work/Linker.md', 'Work/Quiet.md']);
  expect(links.resolver().link('Quiet', 'Target.md')).toBe('Work/Quiet.md');
  expect(links.linksTo(['Target.md'])).toEqual(['Work/Linker.md']);

  // Move a Folder containing both linking and linkless Notes.
  links.moved([['Work', 'Projects']]);
  expect(links.linkables().sort()).toEqual([
    'Projects/Linker.md',
    'Projects/Quiet.md',
    'Target.md',
  ]);
  expect(links.linksTo(['Target.md'])).toEqual(['Projects/Linker.md']);

  // Swap a linking Note and a linkless Note.
  links.moved([
    ['Projects/Linker.md', 'Projects/Quiet.md'],
    ['Projects/Quiet.md', 'Projects/Linker.md'],
  ]);
  expect(links.linksTo(['Target.md'])).toEqual(['Projects/Quiet.md']);

  // Removing a linkless Note or a mixed Folder removes them cleanly.
  links.gone('Projects/Linker.md');
  expect(links.linkables().sort()).toEqual(['Projects/Quiet.md', 'Target.md']);
  expect(links.linksTo(['Target.md'])).toEqual(['Projects/Quiet.md']);

  links.gone('Projects');
  expect(links.linkables()).toEqual(['Target.md']);
  expect(links.linksTo(['Target.md'])).toEqual([]);
});

test('moved ignores no-op pairs and clears overwritten destination Links', async () => {
  const links = linkIndex();
  await links.build(
    ['A.md', 'B.md', 'Plain.md', 'Target.md', 'Dir/In.md', 'Other/Empty.md'],
    async () =>
      new Map([
        ['A.md', ['Target']],
        ['B.md', ['Target']],
        ['Dir/In.md', ['Target']],
      ]),
  );

  // No-op file or Folder pair must not drop existing Links.
  links.moved([['A.md', 'A.md']]);
  links.moved([['Dir', 'Dir']]);
  expect(links.linksTo(['Target.md']).sort()).toEqual(['A.md', 'B.md', 'Dir/In.md']);

  // Overwriting a linking Note with a linkless Note drops the overwritten Note's Links.
  links.moved([['Plain.md', 'B.md']]);
  expect(links.linksTo(['Target.md']).sort()).toEqual(['A.md', 'Dir/In.md']);

  // Overwriting a Folder containing linking Notes clears the overwritten Folder's Links.
  links.moved([['Other', 'Dir']]);
  expect(links.linksTo(['Target.md'])).toEqual(['A.md']);
});
