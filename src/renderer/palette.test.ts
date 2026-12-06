import { expect, test } from 'vitest';
import type { Folder, Item } from '../shared/notebook';
import { notesOf, results, type Result } from './palette';

const note = (path: string): Item => ({
  kind: 'note',
  name: path.slice(path.lastIndexOf('/') + 1, -3),
  path,
  modified: 0,
});
const folder = (path: string, children: Item[]): Folder => ({
  kind: 'folder',
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  children,
});
const tree = folder('', [
  folder('Projects', [
    note('Projects/Roadmap.md'),
    folder('Projects/Work', [note('Projects/Work/Hiring plan.md')]),
  ]),
  note('Inbox.md'),
  note('Reading list.md'),
]);
const notes = notesOf(tree);
const commands = [
  { name: 'Close other Tabs' },
  { name: 'Explorer', shortcut: 'Mod+Shift+E' },
  { name: 'Close Note', shortcut: 'Mod+W' },
];
const label = (r: Result<(typeof commands)[number]>) =>
  r.kind === 'note'
    ? `${r.note.title} · ${r.note.folder}`
    : r.kind === 'command'
      ? `> ${r.command.name}`
      : r.kind === 'create'
        ? `Create Note '${r.text}'`
        : `Search Notes for '${r.text}'`;
const list = (query: string, recent: string[] = []) =>
  results(query, notes, commands, recent).map(label);

test('every Note in the Notebook is listed with its Folder path', () => {
  expect(notes.map((n) => [n.title, n.folder])).toEqual([
    ['Roadmap', 'Projects'],
    ['Hiring plan', 'Projects/Work'],
    ['Inbox', ''],
    ['Reading list', ''],
  ]);
});

test('with nothing typed: the recently opened Notes, then the Search row', () => {
  expect(list('', ['Inbox.md', 'Gone.md', 'Projects/Roadmap.md'])).toEqual([
    'Inbox · ',
    'Roadmap · Projects',
    "Search Notes for ''",
  ]);
});

test('typing matches Note Titles and Commands fuzzily: Notes first, then Commands, then Search', () => {
  expect(list('rl')).toEqual([
    'Reading list · ',
    'Hiring plan · Projects/Work',
    "Search Notes for 'rl'",
  ]);
  expect(list('clo')).toEqual([
    '> Close Note',
    '> Close other Tabs',
    "Create Note 'clo'",
    "Search Notes for 'clo'",
  ]);
});

test('a closer match ranks first', () => {
  expect(list('plan')[0]).toBe('Hiring plan · Projects/Work');
  expect(list('exp')).toEqual(['> Explorer', "Create Note 'exp'", "Search Notes for 'exp'"]);
});

test('typing > first shows Commands only', () => {
  expect(list('>')).toEqual([
    '> Close other Tabs',
    '> Explorer',
    '> Close Note',
    "Search Notes for ''",
  ]);
  expect(list('> r')).toEqual(['> Explorer', '> Close other Tabs', "Search Notes for 'r'"]);
});

test('when no Note matches, a row offers to create it; Search is always last', () => {
  expect(list('Groceries')).toEqual(["Create Note 'Groceries'", "Search Notes for 'Groceries'"]);
});

test('case is ignored', () => {
  expect(list('INBOX')[0]).toBe('Inbox · ');
});
