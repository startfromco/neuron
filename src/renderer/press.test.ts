import { EditorSelection, EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { clickRange, dragRange, markLines, press, pressed, released } from './press';

const TEXT = 'one\ntwo\nthree\nfour';

/** A Note with the cursor on line 1. */
const note = () => EditorState.create({ doc: TEXT, extensions: [press] });
/** The state after the mouse selects `anchor` to `head`, as CodeMirror's mouse selection does. */
const point = (state: EditorState, anchor: number, head = anchor) =>
  state.update({ selection: { anchor, head }, userEvent: 'select.pointer' }).state;
/** The state after the mouse button goes down, before the press moves the cursor. */
const down = (state: EditorState) => state.update({ effects: pressed.of(markLines(state)) }).state;
const up = (state: EditorState) => state.update({ effects: released.of(null) }).state;

test('the lines that show their marks are the ones the selection touches', () => {
  expect(markLines(note())).toEqual([[1, 1]]);
  const state = note().update({ selection: { anchor: 5, head: 16 } }).state;
  expect(markLines(state)).toEqual([[2, 4]]);
});

test('while the mouse button is down the marks stay where they were at the press', () => {
  const state = point(down(note()), 9);
  expect(state.selection.main.head).toBe(9);
  expect(markLines(state)).toEqual([[1, 1]]);
});

test('on release the marks follow the cursor again', () => {
  expect(markLines(up(point(down(note()), 9)))).toEqual([[3, 3]]);
});

test('a drag selects, with the marks still where they were at the press', () => {
  const state = point(point(down(note()), 9), 9, 16);
  expect(state.selection.main).toMatchObject({ anchor: 9, head: 16 });
  expect(markLines(state)).toEqual([[1, 1]]);
  expect(markLines(up(state))).toEqual([[3, 4]]);
});

test('a click after a release places the cursor again', () => {
  const state = point(down(up(point(down(note()), 9))), 2);
  expect(state.selection.main.head).toBe(2);
});

test('a press that starts inside the selection places the cursor on release', () => {
  // CodeMirror selects nothing at such a press, in case it starts a drag of the text.
  const selected = note().update({ selection: { anchor: 4, head: 7 } }).state;
  const state = point(down(selected), 5);
  expect(state.selection.main).toMatchObject({ anchor: 5, head: 5 });
});

test('a change to the text ends the press: its lines may have moved', () => {
  const state = point(down(note()), 9).update({ changes: { from: 0, insert: 'zero\n' } }).state;
  expect(markLines(state)).toEqual([[4, 4]]);
});

test('selecting with the keyboard is never held back', () => {
  const state = point(down(note()), 9).update({ selection: { anchor: 9, head: 2 } }).state;
  expect(state.selection.main).toMatchObject({ anchor: 9, head: 2 });
});

test('a double-click selects the word at the first click, a triple-click its line', () => {
  const state = EditorState.create({ doc: 'one\ntwo words, here\nthree' });
  const range = (at: number, assoc: -1 | 1, unit: 'word' | 'line') => {
    const { from, to } = clickRange(state, at, assoc, unit);
    return state.sliceDoc(from, to);
  };
  expect(range(9, 1, 'word')).toBe('words');
  // Between a word and what follows it, the side of the cursor the click was on decides.
  expect(range(13, -1, 'word')).toBe('words');
  expect(range(13, 1, 'word')).toBe(',');
  expect(range(9, 1, 'line')).toBe('two words, here\n');
  expect(range(20, 1, 'line')).toBe('three');
});

test('a drag after a double-click selects whole words from the word clicked to the pointer', () => {
  const state = EditorState.create({ doc: 'one\ntwo words, here\nthree' });
  const first = clickRange(state, 9, 1, 'word');
  const text = (at: number, unit: 'word' | 'line') => {
    const range = dragRange(state, { unit, first }, at);
    return [state.sliceDoc(range.from, range.to), range.head === range.to ? 'end' : 'start'];
  };
  expect(text(16, 'word')).toEqual(['words, here', 'end']);
  expect(text(5, 'word')).toEqual(['two words', 'start']);
  expect(text(10, 'word')).toEqual(['words', 'end']);
  expect(text(1, 'line')).toEqual(['one\ntwo words', 'start']);
});

test('a drag after a Shift double-click keeps the anchor of the selection it extends', () => {
  const state = EditorState.create({ doc: 'one\ntwo words, here\nthree' });
  const first = clickRange(state, 9, 1, 'word');
  const extended = EditorSelection.range(1, 9);
  const drag = (at: number) => dragRange(state, { unit: 'word', first, extended }, at);
  expect(drag(16)).toMatchObject({ anchor: 1, head: 19 });
  expect(drag(5)).toMatchObject({ anchor: 1, head: 7 });
});
