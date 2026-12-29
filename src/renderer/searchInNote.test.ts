import { EditorState } from '@codemirror/state';
import { expect, test, vi } from 'vitest';
import { livePreview } from './livePreview';
import { findIn, searchInNote, setSearch, stepSearch, visible } from './searchInNote';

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

test('skips hidden text in a Note whose first parse was cut short', () => {
  // Each look at the clock is 30 ms on, more than the first parse gets.
  const now = Date.now();
  let asked = 0;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 30 * asked++);
  const doc = `${'Some text\n\n'.repeat(5)}a [label](https://hidden.com)\n\n![hidden](b.png)`;
  const s = note(doc);
  clock.mockRestore();
  expect(findIn(search(note(doc), 'hidden'))!.matches).toEqual([]);
  expect(findIn(search(s, 'hidden'))!.matches).toEqual([]);
  expect(findIn(search(s, 'label'))!.matches).toHaveLength(1);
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

test('a match is left out when any hidden range overlaps it, whatever order the ranges come in', () => {
  const at = (from: number, to: number) => ({ from, to });
  const matches = [at(0, 2), at(4, 6), at(8, 10), at(12, 14)];
  expect(visible(matches, [])).toEqual(matches);
  // Touching is not overlapping.
  expect(visible(matches, [at(2, 4), at(6, 8)])).toEqual(matches);
  // Out of order, one inside another, and an empty one in the middle of a match.
  expect(visible(matches, [at(9, 9), at(0, 5), at(1, 2)])).toEqual([at(12, 14)]);
});

test('leaves out the same matches as checking every match against every hidden range', () => {
  // A small fixed-seed generator, so a failure comes back the same.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 300; run++) {
    const matches = Array.from({ length: 20 }, (_, i) => ({
      from: i * 5,
      to: i * 5 + 1 + random(5),
    }));
    const hidden = Array.from({ length: random(12) }, () => {
      const from = random(100);
      return { from, to: from + random(15) };
    });
    expect(visible(matches, hidden)).toEqual(
      matches.filter((m) => !hidden.some((h) => h.from < m.to && m.from < h.to)),
    );
  }
});
