import { expect, test } from 'vitest';
import { resolverOf } from './resolver';

const notes = [
  'Roadmap.md',
  'Ideas/Roadmap.md',
  'Work/Projects/Roadmap.md',
  'Work/Plan.md',
  'Daily/Plan.md',
  'Inbox.md',
  'Work/Inbox (Dev’s conflicted copy 2026-12-06).md',
];
const notebook = resolverOf(notes);

test('[[Title]] resolves to the Note with that Title anywhere, ignoring case', () => {
  expect(notebook.link('inbox', 'Work/Plan.md')).toBe('Inbox.md');
  expect(resolverOf(['Work/Plan.md']).link('PLAN', 'Inbox.md')).toBe('Work/Plan.md');
});

test('[[Folder/Title]] resolves to that exact Note', () => {
  expect(notebook.link('Ideas/Roadmap', 'Inbox.md')).toBe('Ideas/Roadmap.md');
  expect(notebook.link('work/projects/roadmap', 'Inbox.md')).toBe('Work/Projects/Roadmap.md');
  expect(notebook.link('Nowhere/Roadmap', 'Inbox.md')).toBeNull();
});

test('a shared Title: the Note in the linking Note’s Folder wins, then the shortest path', () => {
  expect(notebook.link('Roadmap', 'Ideas/Other.md')).toBe('Ideas/Roadmap.md');
  expect(notebook.link('Roadmap', 'Work/Projects/Other.md')).toBe('Work/Projects/Roadmap.md');
  expect(notebook.link('Roadmap', 'Work/Plan.md')).toBe('Roadmap.md');
  expect(notebook.link('Plan', 'Inbox.md')).toBe('Work/Plan.md');
});

test('a Link with no Note is broken; Links never resolve to a Conflicted copy', () => {
  expect(notebook.link('Sync conflicts', 'Inbox.md')).toBeNull();
  expect(notebook.link('Inbox (Dev’s conflicted copy 2026-12-06)', 'Inbox.md')).toBeNull();
});

test("an Embed's file is found by filename anywhere, the linking Note's Folder first, ignoring case", () => {
  const files = resolverOf([], {
    files: ['.attachment/photo.png', 'Work/photo.png', 'Work/deep/chart.PNG', 'notes.pdf'],
  });
  expect(files.file('photo.png', 'Work/Plan.md')).toBe('Work/photo.png');
  expect(files.file('photo.png', 'Plan.md')).toBe('Work/photo.png');
  expect(files.file('chart.png', 'Plan.md')).toBe('Work/deep/chart.PNG');
  expect(files.file('deep/chart.png', 'Plan.md')).toBe('Work/deep/chart.PNG');
  expect(files.file('missing.png', 'Plan.md')).toBeNull();
});

test('an Embed of a Note looks in the Notebook and an Embed of a file among the files, never the other', () => {
  const both = resolverOf(['Work/photo.png.md', 'Plan.md'], { files: ['Work/photo.png'] });
  expect(both.file('Plan.md', 'Inbox.md')).toBeNull();
  expect(both.inNotebook('photo.png', 'Inbox.md')).toBe('Work/photo.png.md');
  expect(both.file('photo.png', 'Inbox.md')).toBe('Work/photo.png');
});

// Links to Drawings (spec section 26): they carry the extension.
const drawings = resolverOf([
  ...notes,
  'Plan.excalidraw',
  'Work/Plan.excalidraw',
  'Daily/Sketch.excalidraw',
]);

test('a target ending .excalidraw resolves only among Drawings, any other only among Notes', () => {
  expect(drawings.link('Sketch.excalidraw', 'Inbox.md')).toBe('Daily/Sketch.excalidraw');
  expect(drawings.link('Sketch', 'Inbox.md')).toBeNull();
  expect(drawings.link('Plan', 'Work/Plan.md')).toBe('Work/Plan.md');
  expect(drawings.link('plan.EXCALIDRAW', 'Inbox.md')).toBe('Plan.excalidraw');
});

test('a shared Drawing Title resolves as for Notes; a path names one exactly', () => {
  expect(drawings.link('Plan.excalidraw', 'Work/Inbox.md')).toBe('Work/Plan.excalidraw');
  expect(drawings.link('Plan.excalidraw', 'Daily/Plan.md')).toBe('Plan.excalidraw');
  expect(drawings.link('Work/Plan.excalidraw', 'Inbox.md')).toBe('Work/Plan.excalidraw');
});

const archived = [
  'Archive/Old.md',
  'Archive/Ideas/Roadmap.md',
  'Archive/Work/Plan.md',
  'Archive/Sketch.excalidraw',
  'Archive/Gone (Dev’s conflicted copy 2026-12-06).md',
];

test('a Link to a Note in the Archive resolves to it; the Notebook’s Note wins a shared Title', () => {
  const both = resolverOf(notes, { archived });
  expect(both.link('Old', 'Inbox.md')).toBe('Archive/Old.md');
  expect(both.link('Sketch.excalidraw', 'Inbox.md')).toBe('Archive/Sketch.excalidraw');
  // Archive/Ideas/Roadmap.md is in the linking Note’s Folder by its path, but the Notebook comes first.
  expect(both.link('Roadmap', 'Archive/Ideas/Other.md')).toBe('Roadmap.md');
  expect(both.link('Gone (Dev’s conflicted copy 2026-12-06)', 'Inbox.md')).toBeNull();
  expect(both.inNotebook('Old', 'Inbox.md')).toBeNull();
  expect(both.paths).toEqual(notes);
});

test('one resolver over the Notebook and the Archive answers as the Notebook, then the Archive, asked apart', () => {
  const both = resolverOf(notes, { archived });
  const inNotebook = resolverOf(notes);
  const inArchive = resolverOf(archived);
  const froms = ['Inbox.md', 'Ideas/Other.md', 'Work/Projects/Other.md', 'Archive/Work/Other.md'];
  const targets = [
    'inbox',
    'Roadmap',
    'Ideas/Roadmap',
    'Archive/Ideas/Roadmap',
    'PLAN',
    'Old',
    'Sketch.excalidraw',
    'Nowhere/Roadmap',
    'Sync conflicts',
  ];
  for (const from of froms)
    for (const target of targets)
      expect(both.link(target, from)).toBe(
        inNotebook.link(target, from) ?? inArchive.link(target, from),
      );
});

test('a resolver is immutable: changing the list it was made from changes nothing', () => {
  const paths = ['Plan.md'];
  const resolver = resolverOf(paths);
  expect(resolver.link('Plan', 'Inbox.md')).toBe('Plan.md');
  paths.push('Inbox/Plan.md', 'Roadmap.md');
  paths[0] = 'Elsewhere.md';
  expect(resolver.link('Plan', 'Inbox/Other.md')).toBe('Plan.md');
  expect(resolver.link('Roadmap', 'Inbox.md')).toBeNull();
  expect(resolver.paths).toEqual(['Plan.md']);
  expect(Object.isFrozen(resolver) && Object.isFrozen(resolver.paths)).toBe(true);
});

test('a target ending .todo resolves only among Todos, and a Note or Drawing may share its Title', () => {
  const todos = resolverOf(['Plan.md', 'Plan.excalidraw', 'Plan.todo', 'Work/Errands.todo']);
  expect(todos.link('Plan.todo', 'Inbox.md')).toBe('Plan.todo');
  expect(todos.link('plan.TODO', 'Inbox.md')).toBe('Plan.todo');
  expect(todos.link('Plan', 'Inbox.md')).toBe('Plan.md');
  expect(todos.link('Plan.excalidraw', 'Inbox.md')).toBe('Plan.excalidraw');
  expect(todos.link('Errands', 'Inbox.md')).toBeNull();
  expect(todos.link('Work/Errands.todo', 'Inbox.md')).toBe('Work/Errands.todo');
});

test('a name is found however its accents are spelled, as the Mac takes both for one name', () => {
  const composed = 'Caf\u00e9';
  const files = resolverOf([`${composed}.md`], { files: [`${composed}.png`.normalize('NFD')] });
  expect(files.file(`${composed}.png`, 'Inbox.md')).toBe(`${composed}.png`.normalize('NFD'));
  expect(files.link(composed.normalize('NFD'), 'Inbox.md')).toBe(`${composed}.md`);
});
