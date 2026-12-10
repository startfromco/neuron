import { EditorView } from '@codemirror/view';
import { expect, test } from 'vitest';
import { linkContext } from './links';
import { readMode } from './livePreview';
import { previewState } from './preview';
import { findIn } from './searchInNote';

const context = {
  path: 'Projects/Plan.md',
  notes: ['Projects/Plan.md', 'Projects/Other.md'],
  archived: [],
};

test('shows the Note in Read mode, not editable', () => {
  const s = previewState('Some text', 'text', context);
  expect(s.field(readMode)).toBe(true);
  expect(s.facet(EditorView.editable)).toBe(false);
});

test('finds every match of the query, the first current', () => {
  expect(findIn(previewState('Apple pear apple', 'apple', context))).toEqual({
    query: 'apple',
    matches: [
      { from: 0, to: 5 },
      { from: 11, to: 16 },
    ],
    current: 0,
  });
});

test('skips matches in the hidden Frontmatter and markdown marks', () => {
  const s = previewState('---\ntags: [tag]\n---\nA **tag** here', 'tag', context);
  expect(findIn(s)!.matches).toEqual([{ from: 24, to: 27 }]);
  expect(findIn(previewState('## a **b**', '*', context))!.matches).toEqual([]);
});

test('an empty query has no matches', () => {
  expect(findIn(previewState('abc', '', context))!.matches).toEqual([]);
});

test('Links resolve from the Note’s Folder', () => {
  expect(previewState('[[Other]]', '', context).field(linkContext)).toEqual(context);
});
