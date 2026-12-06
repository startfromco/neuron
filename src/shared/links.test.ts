import { expect, test } from 'vitest';
import { brokenPath, linkText, linksTo, parseLink, resolve, resolveFile, targetsIn } from './links';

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

test('targetsIn lists every Link target in a Note, without heading or shown text', () => {
  expect(targetsIn('[[Roadmap|r]] then [[Plan#Top]] and ![[img.png]]', 'Inbox.md')).toEqual([
    'Roadmap',
    'Plan',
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
  expect(linksTo(index, 'Roadmap.md', notes)).toEqual(['Inbox.md']);
  expect(linksTo(index, 'Ideas/Roadmap.md', notes)).toEqual(['Ideas/Other.md']);
  expect(linksTo(index, 'Inbox.md', notes)).toEqual(['Work/Plan.md']);
});

test("an Embed's file is found by filename anywhere, the linking Note's Folder first, ignoring case", () => {
  const files = ['.attachment/photo.png', 'Work/photo.png', 'Work/deep/chart.PNG', 'notes.pdf'];
  expect(resolveFile('photo.png', 'Work/Plan.md', files)).toBe('Work/photo.png');
  expect(resolveFile('photo.png', 'Plan.md', files)).toBe('Work/photo.png');
  expect(resolveFile('chart.png', 'Plan.md', files)).toBe('Work/deep/chart.PNG');
  expect(resolveFile('deep/chart.png', 'Plan.md', files)).toBe('Work/deep/chart.PNG');
  expect(resolveFile('missing.png', 'Plan.md', files)).toBeNull();
});
