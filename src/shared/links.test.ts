import { expect, test } from 'vitest';
import {
  brokenPath,
  linkablesIn,
  linkText,
  linksChangedBy,
  linksTo,
  movedPath,
  namesOf,
  parseLink,
  resolve,
  resolveFile,
  rewriteLinks,
  webAddress,
  targetsIn,
  undoRewrites,
} from './links';
import type { Folder } from './notebook';

const notes = [
  'Roadmap.md',
  'Ideas/Roadmap.md',
  'Work/Projects/Roadmap.md',
  'Work/Plan.md',
  'Daily/Plan.md',
  'Inbox.md',
  'Work/Inbox (Dev’s conflicted copy 2026-12-06).md',
];

test('[[Title]] resolves to the Note with that Title anywhere, ignoring case', () => {
  expect(resolve('inbox', 'Work/Plan.md', notes)).toBe('Inbox.md');
  expect(resolve('PLAN', 'Inbox.md', ['Work/Plan.md'])).toBe('Work/Plan.md');
});

test('[[Folder/Title]] resolves to that exact Note', () => {
  expect(resolve('Ideas/Roadmap', 'Inbox.md', notes)).toBe('Ideas/Roadmap.md');
  expect(resolve('work/projects/roadmap', 'Inbox.md', notes)).toBe('Work/Projects/Roadmap.md');
  expect(resolve('Nowhere/Roadmap', 'Inbox.md', notes)).toBeNull();
});

test('a shared Title: the Note in the linking Note’s Folder wins, then the shortest path', () => {
  expect(resolve('Roadmap', 'Ideas/Other.md', notes)).toBe('Ideas/Roadmap.md');
  expect(resolve('Roadmap', 'Work/Projects/Other.md', notes)).toBe('Work/Projects/Roadmap.md');
  expect(resolve('Roadmap', 'Work/Plan.md', notes)).toBe('Roadmap.md');
  expect(resolve('Plan', 'Inbox.md', notes)).toBe('Work/Plan.md');
});

test('resolves the same from the paths by name as from the list, for a batch of thousands', () => {
  const names = namesOf(notes);
  const from = ['Inbox.md', 'Ideas/Other.md', 'Work/Projects/Other.md', 'Work/Plan.md'];
  const targets = [
    'inbox',
    'Roadmap',
    'Ideas/Roadmap',
    'PLAN',
    'Nowhere/Roadmap',
    'Sync conflicts',
  ];
  for (const at of from)
    for (const target of targets)
      expect(resolve(target, at, names)).toBe(resolve(target, at, notes));
  expect(resolveFile('Plan.md', 'Inbox.md', names)).toBe('Work/Plan.md');
});

test('a Link with no Note is broken; Links never resolve to a Conflicted copy', () => {
  expect(resolve('Sync conflicts', 'Inbox.md', notes)).toBeNull();
  expect(resolve('Inbox (Dev’s conflicted copy 2026-12-06)', 'Inbox.md', notes)).toBeNull();
});

test('[[Title|shown text]], [[Title#Heading]] and [[Title#^id]] split into their parts', () => {
  expect(parseLink('Roadmap|the plan')).toEqual({
    target: 'Roadmap',
    heading: null,
    shown: 'the plan',
  });
  expect(parseLink('Roadmap#Next steps')).toEqual({
    target: 'Roadmap',
    heading: 'Next steps',
    shown: null,
  });
  expect(parseLink('Roadmap#^a1b2')).toEqual({ target: 'Roadmap', heading: null, shown: null });
  expect(parseLink('Ideas/Roadmap#Q1|Q1 ideas')).toEqual({
    target: 'Ideas/Roadmap',
    heading: 'Q1',
    shown: 'Q1 ideas',
  });
});

test('[text](note.md) is read as a Link, relative to the linking Note', () => {
  expect(
    targetsIn('See [the plan](Plan.md) and [web](https://x.org/a.md).', 'Work/Inbox.md'),
  ).toEqual(['Work/Plan']);
  expect(targetsIn('[up](../Roadmap.md) [sp](My%20Note.md)', 'Work/Inbox.md')).toEqual([
    'Roadmap',
    'Work/My Note',
  ]);
  expect(resolve('Work/Plan', 'Work/Inbox.md', notes)).toBe('Work/Plan.md');
});

test('targetsIn lists every Link and Embed target in a Note, without heading or shown text', () => {
  expect(targetsIn('[[Roadmap|r]] then [[Plan#Top]] and ![[img.png]]', 'Inbox.md')).toEqual([
    'Roadmap',
    'Plan',
    'img.png',
  ]);
});

test('Neuron writes [[Title]], and [[Folder/Title|Title]] only when the Title is shared', () => {
  expect(linkText('Inbox.md', notes)).toBe('[[Inbox]]');
  expect(linkText('Ideas/Roadmap.md', notes)).toBe('[[Ideas/Roadmap|Roadmap]]');
});

test('a Broken link creates its Note in the current Note’s Folder, or at the path it names', () => {
  expect(brokenPath('Sync conflicts', 'Work/Plan.md')).toBe('Work/Sync conflicts.md');
  expect(brokenPath('Sync conflicts', 'Inbox.md')).toBe('Sync conflicts.md');
  expect(brokenPath('Ideas/New', 'Work/Plan.md')).toBe('Ideas/New.md');
});

test('linksTo lists the Notes whose Links resolve to a Note', () => {
  const index = new Map([
    ['Inbox.md', ['Roadmap', 'Plan']],
    ['Ideas/Other.md', ['Roadmap']],
    ['Work/Plan.md', ['Inbox']],
  ]);
  expect(linksTo(index, ['Roadmap.md'], notes)).toEqual(['Inbox.md']);
  expect(linksTo(index, ['Ideas/Roadmap.md'], notes)).toEqual(['Ideas/Other.md']);
  expect(linksTo(index, ['Inbox.md'], notes)).toEqual(['Work/Plan.md']);
  expect(linksTo(index, ['Ideas/Roadmap.md', 'Inbox.md'], notes)).toEqual([
    'Ideas/Other.md',
    'Work/Plan.md',
  ]);
});

test('movedPath follows a renamed Note or anything under a renamed Folder', () => {
  expect(movedPath('Work/Plan.md', 'Work/Plan.md', 'Work/Goals.md')).toBe('Work/Goals.md');
  expect(movedPath('Work/Plan.md', 'Work', 'Jobs')).toBe('Jobs/Plan.md');
  expect(movedPath('Workshop/Plan.md', 'Work', 'Jobs')).toBe('Workshop/Plan.md');
  expect(movedPath('Work', 'Work', 'Jobs')).toBe('Jobs');
});

/** Renames `from` to `to` among `before` and rewrites `text`, written by the Note at `at`. */
function renamed(text: string, at: string, from: string, to: string, before = notes) {
  const after = before.map((n) => movedPath(n, from, to));
  return rewriteLinks(
    text,
    at,
    movedPath(at, from, to),
    (n) => movedPath(n, from, to),
    before,
    after,
  );
}

test('a rename rewrites each Link to the Note, keeping its #Heading and |shown text', () => {
  const text = 'See [[Inbox]], [[inbox#Today|the inbox]], [[Inbox#^b1]] and [[Plan]].';
  expect(renamed(text, 'Work/Plan.md', 'Inbox.md', 'Triage.md').text).toBe(
    'See [[Triage]], [[Triage#Today|the inbox]], [[Triage#^b1]] and [[Plan]].',
  );
});

test('a rename leaves images, Broken links and Links to other Notes alone', () => {
  const text = '![[img.png]] [[Nowhere]] [[Roadmap]]';
  expect(renamed(text, 'Inbox.md', 'Inbox.md', 'Triage.md')).toEqual({ text, edits: [] });
});

test('a rename rewrites each Embed of the Note, keeping it an Embed', () => {
  expect(renamed('![[Inbox]]\n![[Inbox#Today]]', 'Plan.md', 'Inbox.md', 'Triage.md').text).toBe(
    '![[Triage]]\n![[Triage#Today]]',
  );
  // A shared Title is written as a path, with no shown text: an Embed shows its Title anyway.
  const before = ['Notes/Old.md', 'Work/Inbox.md', 'Work/Plan.md'];
  expect(renamed('![[Old]]', 'Work/Plan.md', 'Notes/Old.md', 'Notes/Inbox.md', before).text).toBe(
    '![[Notes/Inbox]]',
  );
});

test('a new Title that is shared is written as a path with the Title shown', () => {
  // Work/Inbox.md and Inbox.md: a bare [[Inbox]] from Work would open the one in Work.
  const before = ['Notes/Old.md', 'Work/Inbox.md', 'Work/Plan.md'];
  expect(
    renamed('[[Old]] [[Old|old one]]', 'Work/Plan.md', 'Notes/Old.md', 'Notes/Inbox.md', before)
      .text,
  ).toBe('[[Notes/Inbox|Inbox]] [[Notes/Inbox|old one]]');
});

test('a path Link stays a path Link', () => {
  expect(renamed('[[Work/Plan#Goals]]', 'Inbox.md', 'Work/Plan.md', 'Work/Goals.md').text).toBe(
    '[[Work/Goals#Goals]]',
  );
});

test('a Folder rename rewrites path Links to everything under it and leaves Title Links that still resolve', () => {
  const text = '[[Work/Plan]] [[Work/Projects/Roadmap|r]] [[Daily/Plan]] [[Inbox]]';
  expect(renamed(text, 'Inbox.md', 'Work', 'Jobs').text).toBe(
    '[[Jobs/Plan]] [[Jobs/Projects/Roadmap|r]] [[Daily/Plan]] [[Inbox]]',
  );
});

test('markdown links get the new relative address', () => {
  const text = '[a](../Inbox.md) [b](Plan.md) [c](https://x.org/Plan.md)';
  expect(renamed(text, 'Work/Plan.md', 'Inbox.md', 'Old inbox.md').text).toBe(
    '[a](../Old%20inbox.md) [b](Plan.md) [c](https://x.org/Plan.md)',
  );
  expect(renamed('[p](Work/Plan.md)', 'Inbox.md', 'Work', 'Jobs').text).toBe('[p](Jobs/Plan.md)');
});

test('undoing the rewrites puts every Link back exactly, even after other edits', () => {
  const text = 'A [[inbox|x]] then [[Inbox#H]] and [y](Inbox.md).';
  const done = renamed(text, 'Work/Plan.md', 'Inbox.md', 'Triage.md');
  expect(done.text).not.toBe(text);
  expect(undoRewrites(done.text, done.edits)).toBe(text);
  expect(undoRewrites(`Typed. ${done.text} More.`, done.edits)).toBe(`Typed. ${text} More.`);
});

test("an Embed's file is found by filename anywhere, the linking Note's Folder first, ignoring case", () => {
  const files = ['.attachment/photo.png', 'Work/photo.png', 'Work/deep/chart.PNG', 'notes.pdf'];
  expect(resolveFile('photo.png', 'Work/Plan.md', files)).toBe('Work/photo.png');
  expect(resolveFile('photo.png', 'Plan.md', files)).toBe('Work/photo.png');
  expect(resolveFile('chart.png', 'Plan.md', files)).toBe('Work/deep/chart.PNG');
  expect(resolveFile('deep/chart.png', 'Plan.md', files)).toBe('Work/deep/chart.PNG');
  expect(resolveFile('missing.png', 'Plan.md', files)).toBeNull();
});

// Links to Drawings (spec section 26): they carry the extension.
const both = [...notes, 'Plan.excalidraw', 'Work/Plan.excalidraw', 'Daily/Sketch.excalidraw'];

test('a target ending .excalidraw resolves only among Drawings, any other only among Notes', () => {
  expect(resolve('Sketch.excalidraw', 'Inbox.md', both)).toBe('Daily/Sketch.excalidraw');
  expect(resolve('Sketch', 'Inbox.md', both)).toBeNull();
  expect(resolve('Plan', 'Work/Plan.md', both)).toBe('Work/Plan.md');
  expect(resolve('plan.EXCALIDRAW', 'Inbox.md', both)).toBe('Plan.excalidraw');
});

test('a shared Drawing Title resolves as for Notes; a path names one exactly', () => {
  expect(resolve('Plan.excalidraw', 'Work/Inbox.md', both)).toBe('Work/Plan.excalidraw');
  expect(resolve('Plan.excalidraw', 'Daily/Plan.md', both)).toBe('Plan.excalidraw');
  expect(resolve('Work/Plan.excalidraw', 'Inbox.md', both)).toBe('Work/Plan.excalidraw');
});

test('Neuron writes a Link to a Drawing with the extension, a path only when its Title is shared among Drawings', () => {
  expect(linkText('Daily/Sketch.excalidraw', both)).toBe('[[Sketch.excalidraw]]');
  expect(linkText('Work/Plan.excalidraw', both)).toBe('[[Work/Plan.excalidraw|Plan]]');
  // A Note called Plan elsewhere does not share a Drawing's Title.
  expect(linkText('Inbox.md', [...both, 'Inbox.excalidraw'])).toBe('[[Inbox]]');
});

test('a Broken link to a Drawing creates it beside the linking Note, or at the path it names', () => {
  expect(brokenPath('Sketch.excalidraw', 'Work/Plan.md')).toBe('Work/Sketch.excalidraw');
  expect(brokenPath('Ideas/Sketch.excalidraw', 'Work/Plan.md')).toBe('Ideas/Sketch.excalidraw');
});

test('linksTo finds the Notes linking to a Drawing, not those linking to a Note of the same Title', () => {
  const index = new Map([
    ['Inbox.md', ['Sketch.excalidraw']],
    ['Work/Plan.md', ['Sketch']],
  ]);
  expect(linksTo(index, ['Daily/Sketch.excalidraw'], both)).toEqual(['Inbox.md']);
});

test('a Drawing rename rewrites each Link to it, keeping the extension, and undo puts them back', () => {
  const text = 'See [[Sketch.excalidraw]], [[Daily/Sketch.excalidraw|the sketch]] and [[Sketch]].';
  const done = renamed(text, 'Inbox.md', 'Daily/Sketch.excalidraw', 'Daily/Board.excalidraw', both);
  expect(done.text).toBe(
    'See [[Board.excalidraw]], [[Daily/Board.excalidraw|the sketch]] and [[Sketch]].',
  );
  expect(undoRewrites(done.text, done.edits)).toBe(text);
});

test('a Drawing moved beside a same-Title Drawing is written as a path with its Title shown', () => {
  expect(
    renamed(
      '[[Sketch.excalidraw]]',
      'Inbox.md',
      'Daily/Sketch.excalidraw',
      'Work/Plan 2.excalidraw',
      [...both, 'Plan 2.excalidraw'],
    ).text,
  ).toBe('[[Work/Plan 2.excalidraw|Plan 2]]');
});

test('linksChangedBy finds the Notes linking to a moved Drawing', () => {
  const index = new Map([
    ['Inbox.md', ['Sketch.excalidraw']],
    ['Work/Plan.md', ['Sketch']],
  ]);
  expect(
    linksChangedBy(index, both, (p) => movedPath(p, 'Daily/Sketch.excalidraw', 'Board.excalidraw')),
  ).toEqual(['Inbox.md']);
});

test('linkablesIn lists every Note and Drawing in a Folder', () => {
  const folder: Folder = {
    kind: 'folder',
    name: '',
    path: '',
    children: [
      { kind: 'note', name: 'A', path: 'A.md', modified: 0 },
      { kind: 'drawing', name: 'B', path: 'B.excalidraw', modified: 0 },
      {
        kind: 'folder',
        name: 'F',
        path: 'F',
        children: [{ kind: 'drawing', name: 'C', path: 'F/C.excalidraw', modified: 0 }],
      },
    ],
  };
  expect(linkablesIn(folder)).toEqual(['A.md', 'B.excalidraw', 'F/C.excalidraw']);
});

test('webAddress lets through only http, https and mailto', () => {
  expect(webAddress('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
  expect(webAddress('HTTP://example.com')).toBe('HTTP://example.com');
  expect(webAddress('mailto:me@example.com')).toBe('mailto:me@example.com');
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'Plan.md', 'neuron://x', ''])
    expect(webAddress(bad)).toBeNull();
});
