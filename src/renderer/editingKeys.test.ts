import { insertNewlineAndIndent } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  EditorSelection,
  EditorState,
  type StateCommand,
  type Transaction,
} from '@codemirror/state';
import type { KeyBinding } from '@codemirror/view';
import { expect, test } from 'vitest';
import { editingBindings, editingKeys } from './editingKeys';
import { livePreview, toggleReadMode } from './livePreview';

/**
 * Presses `keys` in a Note written with `|` at the cursor, through the editing keys in order (then
 * CodeMirror's plain new line for Enter), and returns the Note written the same way. A key none
 * takes is `FALLS THROUGH`: CodeMirror's own move, or for Tab the browser moving focus away.
 */
function press(text: string, ...keys: string[]) {
  let state = EditorState.create({
    doc: text.replace('|', ''),
    selection: { anchor: text.indexOf('|') },
    extensions: [livePreview],
  });
  for (const key of keys) {
    if (key.length === 1 || key.startsWith('`')) {
      state = state.update(state.replaceSelection(key)).state;
      continue;
    }
    ensureSyntaxTree(state, state.doc.length);
    const [shift, name] = key.startsWith('Shift-') ? [true, key.slice(6)] : [false, key];
    let done = false;
    const dispatch = (tr: Transaction) => (state = tr.state);
    const plain: KeyBinding = { key: 'Enter', run: insertNewlineAndIndent };
    for (const binding of [...editingBindings, plain]) {
      const run = binding.key === name && (shift ? binding.shift : binding.run);
      if (run && (run as StateCommand)({ state, dispatch })) {
        done = true;
        break;
      }
    }
    if (!done) return 'FALLS THROUGH';
  }
  const at = state.selection.main.head;
  const doc = state.doc.toString();
  return doc.slice(0, at) + '|' + doc.slice(at);
}

test('Enter continues bullets, numbers, tasks and quotes', () => {
  expect(press('- one|', 'Enter')).toBe('- one\n- |');
  expect(press('1. one|', 'Enter')).toBe('1. one\n2. |');
  expect(press('1. one|\n2. two', 'Enter')).toBe('1. one\n2. |\n3. two');
  expect(press('- [x] one|', 'Enter')).toBe('- [x] one\n- [ ] |');
  expect(press('> one|', 'Enter')).toBe('> one\n> |');
  expect(press('  - nested|', 'Enter')).toBe('  - nested\n  - |');
});

test('Enter on an empty item ends the list; Backspace takes its marker away', () => {
  expect(press('- one\n- |', 'Enter')).toBe('- one\n|');
  expect(press('1. one\n2. |', 'Enter')).toBe('1. one\n|');
  expect(press('- [ ] one\n- [ ] |', 'Enter')).toBe('- [ ] one\n|');
  expect(press('- one\n  - |', 'Enter')).toBe('- one\n- |');
  expect(press('- one\n- |', 'Enter', 'Enter')).toBe('- one\n\n|');
  expect(press('- one\n- |', 'Backspace')).toBe('- one\n|');
  expect(press('- |one', 'Backspace')).toBe('|one');
  expect(press('- [ ] |one', 'Backspace')).toBe('|one');
  expect(press('1. |one', 'Backspace')).toBe('|one');
  expect(press('- o|ne', 'Backspace')).toBe('FALLS THROUGH'); // CodeMirror's own delete
});

test('Enter in a paragraph and in code is a plain new line', () => {
  expect(press('one|', 'Enter')).toBe('one\n|');
  expect(press('```\na|\n```', 'Enter')).toBe('```\na\n|\n```');
});

test('Tab nests a list item under the one above; Shift+Tab brings it back', () => {
  expect(press('- one\n- |', 'Tab')).toBe('- one\n  - |');
  expect(press('- [ ] one\n- [ ] |', 'Tab')).toBe('- [ ] one\n  - [ ] |');
  expect(press('1. one\n2. |', 'Tab')).toBe('1. one\n   1. |');
  expect(press('10. one\n11. two|', 'Tab')).toBe('10. one\n    1. two|');
  expect(press('- one\n  - two|', 'Shift-Tab')).toBe('- one\n- two|');
  expect(press('1. one\n   1. two|', 'Shift-Tab')).toBe('1. one\n2. two|');
  expect(press('- one\n- two|', 'Tab', 'Shift-Tab')).toBe('- one\n- two|');
});

test('Tab keeps a numbered list counting', () => {
  expect(press('1. a\n2. b|\n3. c', 'Tab')).toBe('1. a\n   1. b|\n2. c');
  expect(press('1. a\n   1. b\n2. c|', 'Tab')).toBe('1. a\n   1. b\n   2. c|');
  expect(press('1. a\n   1. b|\n   2. c', 'Shift-Tab')).toBe('1. a\n2. b|\n   1. c');
});

test('Tab moves an item with its children', () => {
  expect(press('- a\n- b|\n  - c', 'Tab')).toBe('- a\n  - b|\n    - c');
  expect(press('- a\n  - b|\n    - c', 'Shift-Tab')).toBe('- a\n- b|\n  - c');
});

test('a Note indented with tabs nests with tabs', () => {
  expect(press('- a\n\t- b\n- c|', 'Tab')).toBe('- a\n\t- b\n\t- c|');
});

test('Tab on a list item that cannot move, and in text, keeps focus in the Note', () => {
  expect(press('- one|', 'Tab')).toBe('- one|');
  expect(press('- one|', 'Shift-Tab')).toBe('- one|');
  expect(press('a|', 'Tab')).toBe('a\t|');
  expect(press('```\na|\n```', 'Tab')).toBe('```\na\t|\n```');
  expect(press('  a|', 'Shift-Tab')).toBe('a|');
});

test('Tab on selected list lines nests each item', () => {
  let state = EditorState.create({
    doc: '- a\n- b\n- c',
    selection: EditorSelection.range(4, 11),
    extensions: [livePreview, editingKeys],
  });
  ensureSyntaxTree(state, state.doc.length);
  const run = editingBindings.find((b) => b.key === 'Tab')!.run as StateCommand;
  run({ state, dispatch: (tr: Transaction) => (state = tr.state) });
  expect(state.doc.toString()).toBe('- a\n  - b\n  - c');
});

test('Enter after an opening fence closes it, cursor inside; a closed one is left alone', () => {
  expect(press('```|', 'Enter')).toBe('```\n|\n```');
  expect(press('```ts|', 'Enter')).toBe('```ts\n|\n```');
  expect(press('~~~|', 'Enter')).toBe('~~~\n|\n~~~');
  expect(press('- ```|', 'Enter')).not.toContain('```\n\n');
  expect(press('```|\na\n```', 'Enter')).toBe('```\n|\na\n```');
  expect(press('a ```|', 'Enter')).toBe('a ```\n|');
});

test('typing a fence, code and a closing fence leaves the cursor after the block', () => {
  // Enter wrote a closing fence; the one typed over it takes its place instead of opening a block.
  expect(press('|', '```', 'Enter', 'c', 'Enter', '```', 'Enter', 'x')).toBe('```\nc\n```\nx|');
});

test('Enter on a closing fence with an unclosed one right below drops the one below', () => {
  expect(press('```\nc\n```|\n```\nmore', 'Enter')).toBe('```\nc\n```\n|\nmore');
  // Two closed blocks in a row are left as they are.
  expect(press('```\nc\n```|\n```\nd\n```', 'Enter')).toBe('```\nc\n```\n|\n```\nd\n```');
});

test('Down on a closing fence that ends the Note steps out onto a new line', () => {
  expect(press('```\na\n```|', 'ArrowDown')).toBe('```\na\n```\n|');
  expect(press('```\na\n|```', 'ArrowDown')).toBe('```\na\n```\n|');
  // Anywhere else Down is CodeMirror's own move.
  expect(press('```\na|\n```', 'ArrowDown')).toBe('FALLS THROUGH');
  expect(press('```\na\n```|\nb', 'ArrowDown')).toBe('FALLS THROUGH');
  expect(press('text|', 'ArrowDown')).toBe('FALLS THROUGH');
});

test('Read mode: the keys edit nothing', () => {
  let state = EditorState.create({
    doc: '- a\n- b',
    selection: { anchor: 7 },
    extensions: [livePreview, editingKeys],
  });
  state = state.update({ effects: toggleReadMode.of(null) }).state;
  ensureSyntaxTree(state, state.doc.length);
  for (const b of editingBindings)
    for (const run of [b.run, b.shift] as StateCommand[])
      run?.({ state, dispatch: (tr: Transaction) => (state = tr.state) });
  expect(state.doc.toString()).toBe('- a\n- b');
});
