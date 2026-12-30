import { EditorView } from '@codemirror/view';
import { expect, test } from 'vitest';
import { resolverOf } from '../shared/resolver';
import { linkAt, linkContext } from './links';
import { readMode } from './livePreview';
import { peekState } from './peek';
import { findIn } from './searchInNote';

const context = {
  path: 'Projects/Plan.md',
  resolver: resolverOf(['Projects/Plan.md', 'Projects/Other.md']),
};

test('shows the Note in Read mode, not editable', () => {
  const s = peekState('Some text', 'text', context);
  expect(s.field(readMode)).toBe(true);
  expect(s.facet(EditorView.editable)).toBe(false);
});

test('finds every match of the query, the first current', () => {
  expect(findIn(peekState('Apple pear apple', 'apple', context))).toEqual({
    query: 'apple',
    matches: [
      { from: 0, to: 5 },
      { from: 11, to: 16 },
    ],
    current: 0,
  });
});

test('skips matches in the hidden Frontmatter and markdown marks', () => {
  const s = peekState('---\ntags: [tag]\n---\nA **tag** here', 'tag', context);
  expect(findIn(s)!.matches).toEqual([{ from: 24, to: 27 }]);
  expect(findIn(peekState('## a **b**', '*', context))!.matches).toEqual([]);
});

test('an empty query has no matches', () => {
  expect(findIn(peekState('abc', '', context))!.matches).toEqual([]);
});

test('Links resolve from the Note’s Folder', () => {
  const s = peekState('[[Other]]', '', {
    ...context,
    resolver: resolverOf(['Other.md', 'Projects/Other.md']),
  });
  const { path, resolver } = s.field(linkContext);
  expect(resolver.link(linkAt(s, 2)!.target, path)).toBe('Projects/Other.md');
});
