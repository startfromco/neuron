import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { livePreview } from './livePreview';
import { findIn, searchInNote, setSearch, stepSearch } from './searchInNote';

const note = (doc: string, anchor = 0) =>
  EditorState.create({ doc, selection: { anchor }, extensions: [livePreview, searchInNote] });

const search = (state: EditorState, query: string | null) =>
  state.update({ effects: setSearch.of(query) }).state;

test('finds every match, ignoring case', () => {
  const s = search(note('Apple apple APPLE pear'), 'apple');
  expect(findIn(s)).toEqual({
    query: 'apple',
    matches: [
      { from: 0, to: 5 },
      { from: 6, to: 11 },
      { from: 12, to: 17 },
    ],
    current: 0,
  });
});

test('skips the hidden Frontmatter', () => {
  const s = search(note('---\ntags: [tag]\n---\nA tag here', 20), 'tag');
  expect(findIn(s)!.matches).toEqual([{ from: 22, to: 25 }]);
});

test('skips markdown marks, which Read mode hides', () => {
  const s = search(note('## a **b** `c`\n- d', 0), '*');
  expect(findIn(s)!.matches).toEqual([]);
  expect(findIn(search(s, '#'))!.matches).toEqual([]);
  expect(findIn(search(s, '- '))!.matches).toEqual([]);
  expect(findIn(search(s, 'b'))!.matches).toEqual([{ from: 7, to: 8 }]);
});

test('starts at the first match at or after the cursor, steps both ways and wraps', () => {
  const s = search(note('x. x. x.', 3), 'X');
  expect(findIn(s)!.current).toBe(1);
  const step = (st: EditorState, by: 1 | -1) => st.update({ effects: stepSearch.of(by) }).state;
  expect(findIn(step(s, 1))!.current).toBe(2);
  expect(findIn(step(step(s, 1), 1))!.current).toBe(0);
  expect(findIn(step(step(s, -1), -1))!.current).toBe(2);
});

test('an empty query or no match has no matches; closing clears it', () => {
  expect(findIn(search(note('abc'), ''))!.matches).toEqual([]);
  expect(findIn(search(note('abc'), 'z'))!.matches).toEqual([]);
  expect(findIn(search(search(note('abc'), 'b'), null))).toBeNull();
});

test('editing the Note keeps the matches and the current one up to date', () => {
  const s = search(note('ab ab ab', 3), 'ab');
  const edited = s.update({ changes: { from: 0, insert: 'ab ' } }).state;
  expect(findIn(edited)!.matches).toHaveLength(4);
  expect(findIn(edited)!.current).toBe(2);
});
