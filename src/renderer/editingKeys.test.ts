import { history, insertNewlineAndIndent, undo } from '@codemirror/commands';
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
import { parsed } from './parsed';
import { onSlowClock } from '../test/slowClock';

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
    state = parsed(state, 5000);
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
  state = parsed(state, 5000);
  const run = editingBindings.find((b) => b.key === 'Tab')!.run as StateCommand;
  run({ state, dispatch: (tr: Transaction) => (state = tr.state) });
  expect(state.doc.toString()).toBe('- a\n  - b\n  - c');
});

test('Tab numbers the lists right on a busy Mac', () => {
  const doc = '1. one\n2. two\n3. three';
  const state = parsed(
    EditorState.create({ doc, selection: { anchor: 13 }, extensions: [livePreview] }),
    5000,
  );
  const run = editingBindings.find((b) => b.key === 'Tab')!.run as StateCommand;
  let after = '';
  onSlowClock(() => run({ state, dispatch: (tr) => (after = tr.state.doc.toString()) }));
  expect(after).toBe('1. one\n   1. two\n2. three');
});

test('Shift+Tab into the numbered list below counts that one on, on a busy Mac', () => {
  // Past the part of a Note that CodeMirror parses first.
  const above = `${'Some text above. '.repeat(300)}\n\n`;
  const list = '- a\n  1. b\n1. c\n2. d';
  const anchor = above.length + list.indexOf('b');
  const state = parsed(
    EditorState.create({ doc: above + list, selection: { anchor }, extensions: [livePreview] }),
    5000,
  );
  const run = editingBindings.find((b) => b.key === 'Tab')!.shift as StateCommand;
  let after = '';
  onSlowClock(() => run({ state, dispatch: (tr) => (after = tr.state.sliceDoc(above.length)) }));
  expect(after).toBe('- a\n1. b\n2. c\n3. d');
});

test('Tab right after typing nests the item on a busy Mac', () => {
  const start = parsed(
    EditorState.create({ doc: '- one\n', selection: { anchor: 6 }, extensions: [livePreview] }),
    5000,
  );
  const state = onSlowClock(() => start.update(start.replaceSelection('- two')).state);
  const run = editingBindings.find((b) => b.key === 'Tab')!.run as StateCommand;
  let after = '';
  run({ state, dispatch: (tr) => (after = tr.state.doc.toString()) });
  expect(after).toBe('- one\n  - two');
});

test('unordered bullets and tasks nest and un-nest through 6 levels', () => {
  for (const [marker, nextMarker] of [
    ['-', '-'],
    ['*', '*'],
    ['+', '+'],
    ['- [x]', '- [ ]'],
  ] as const) {
    const built = press(
      `${marker} a|`,
      'Enter',
      'Tab',
      'b',
      'Enter',
      'Tab',
      'c',
      'Enter',
      'Tab',
      'd',
      'Enter',
      'Tab',
      'e',
      'Enter',
      'Tab',
      'f',
    );
    expect(built).toBe(
      [
        `${marker} a`,
        `  ${nextMarker} b`,
        `    ${nextMarker} c`,
        `      ${nextMarker} d`,
        `        ${nextMarker} e`,
        `          ${nextMarker} f|`,
      ].join('\n'),
    );

    // Shift-Tab steps all the way back from Level 6 to Level 1.
    let back = built;
    for (const indent of ['        ', '      ', '    ', '  ', '']) {
      back = press(back, 'Shift-Tab');
      expect(back.split('\n').at(-1)).toBe(`${indent}${nextMarker} f|`);
    }

    // Enter on an empty item steps out one level at a time from Level 6 to Level 1, then ends the list.
    let step = press(built, 'Enter');
    for (const indent of ['        ', '      ', '    ', '  ', '']) {
      step = press(step, 'Enter');
      expect(step.split('\n').at(-1)).toBe(`${indent}${nextMarker} |`);
    }
    expect(press(step, 'Enter').split('\n').at(-1)).toBe('|');
  }
});

test('ordered lists (1. and 10.) nest and un-nest through 6 levels with exact renumbering', () => {
  const fromOne = press(
    '1. a|',
    'Enter',
    'Tab',
    'b',
    'Enter',
    'Tab',
    'c',
    'Enter',
    'Tab',
    'd',
    'Enter',
    'Tab',
    'e',
    'Enter',
    'Tab',
    'f',
  );
  expect(fromOne).toBe(
    [
      '1. a',
      '   1. b',
      '      1. c',
      '         1. d',
      '            1. e',
      '               1. f|',
    ].join('\n'),
  );

  let backOne = fromOne;
  for (const expected of [
    '            2. f|',
    '         2. f|',
    '      2. f|',
    '   2. f|',
    '2. f|',
  ]) {
    backOne = press(backOne, 'Shift-Tab');
    expect(backOne.split('\n').at(-1)).toBe(expected);
  }

  const fromTen = press(
    '10. a|',
    'Enter',
    'Tab',
    'b',
    'Enter',
    'Tab',
    'c',
    'Enter',
    'Tab',
    'd',
    'Enter',
    'Tab',
    'e',
    'Enter',
    'Tab',
    'f',
  );
  expect(fromTen).toBe(
    [
      '10. a',
      '    1. b',
      '       1. c',
      '          1. d',
      '             1. e',
      '                1. f|',
    ].join('\n'),
  );

  let backTen = fromTen;
  for (const expected of [
    '             2. f|',
    '          2. f|',
    '       2. f|',
    '    2. f|',
    '11. f|',
  ]) {
    backTen = press(backTen, 'Shift-Tab');
    expect(backTen.split('\n').at(-1)).toBe(expected);
  }
});

test('Enter preserves tab indentation on nested list items as a single atomic undoable edit', () => {
  expect(press('- a\n\t- b|', 'Enter')).toBe('- a\n\t- b\n\t- |');
  expect(press('- a\n\t- hello |world', 'Enter')).toBe('- a\n\t- hello\n\t- |world');
  expect(press('- a\n\t- hel|lo', 'Enter')).toBe('- a\n\t- hel\n\t- |lo');
  expect(press('1. a\n\t1. b|\n\t2. c', 'Enter')).toBe('1. a\n\t1. b\n\t2. |\n\t3. c');
  expect(press('- [x] a\n\t- [x] b|', 'Enter')).toBe('- [x] a\n\t- [x] b\n\t- [ ] |');
  expect(press('- a\n\t- |', 'Enter')).toBe('- a\n- |');
  expect(press('1. a\n\t1. b\n\t2. |', 'Enter')).toBe('1. a\n\t1. b\n2. |');

  // Verify single-step undo for Enter on a tab-indented list item.
  const initial = '1. a\n\t1. b\n\t2. c';
  let state = EditorState.create({
    doc: initial,
    selection: { anchor: 10 },
    extensions: [livePreview, history()],
  });
  state = parsed(state, 5000);
  const dispatch = (tr: Transaction) => (state = tr.state);
  const enter = editingBindings.filter((b) => b.key === 'Enter');
  for (const b of enter) {
    if ((b.run as StateCommand)({ state, dispatch })) break;
  }
  expect(state.doc.toString()).toBe('1. a\n\t1. b\n\t2. \n\t3. c');
  expect(undo({ state, dispatch })).toBe(true);
  expect(state.doc.toString()).toBe(initial);
});

test('tab-indented unordered and ordered lists nest through 6 levels and un-nest back to Level 1', () => {
  const bullets = press(
    '- a\n\t- b|',
    'Enter',
    'Tab',
    'c',
    'Enter',
    'Tab',
    'd',
    'Enter',
    'Tab',
    'e',
    'Enter',
    'Tab',
    'f',
  );
  expect(bullets).toBe(
    ['- a', '\t- b', '\t\t- c', '\t\t\t- d', '\t\t\t\t- e', '\t\t\t\t\t- f|'].join('\n'),
  );

  let backBullets = bullets;
  for (const indent of ['\t\t\t\t', '\t\t\t', '\t\t', '\t', '']) {
    backBullets = press(backBullets, 'Shift-Tab');
    expect(backBullets.split('\n').at(-1)).toBe(`${indent}- f|`);
  }

  const ordered = press(
    '1. a\n\t1. b|',
    'Enter',
    'Tab',
    'c',
    'Enter',
    'Tab',
    'd',
    'Enter',
    'Tab',
    'e',
    'Enter',
    'Tab',
    'f',
  );
  expect(ordered).toBe(
    ['1. a', '\t1. b', '\t\t1. c', '\t\t\t1. d', '\t\t\t\t1. e', '\t\t\t\t\t1. f|'].join('\n'),
  );

  let backOrdered = ordered;
  for (const indent of ['\t\t\t\t', '\t\t\t', '\t\t', '\t', '']) {
    backOrdered = press(backOrdered, 'Shift-Tab');
    expect(backOrdered.split('\n').at(-1)).toBe(`${indent}2. f|`);
  }

  // Space-indented sub-items do not mix spaces and tabs even if the list has tabs elsewhere.
  expect(press('- a\n\t- x\n- b\n  - y\n  - z|', 'Tab')).toBe('- a\n\t- x\n- b\n  - y\n    - z|');
});

test('4-space indented unordered and ordered lists nest through 6 levels and align to existing depth', () => {
  const bullets = press(
    '- a\n    - b|',
    'Enter',
    'Tab',
    'c',
    'Enter',
    'Tab',
    'd',
    'Enter',
    'Tab',
    'e',
    'Enter',
    'Tab',
    'f',
  );
  expect(bullets).toBe(
    ['- a', '    - b', '      - c', '        - d', '          - e', '            - f|'].join('\n'),
  );
  expect(press(bullets, 'Shift-Tab', 'Shift-Tab', 'Shift-Tab', 'Shift-Tab', 'Shift-Tab')).toBe(
    ['- a', '    - b', '      - c', '        - d', '          - e', '- f|'].join('\n'),
  );

  const ordered = press(
    '1. a\n    1. b|',
    'Enter',
    'Tab',
    'c',
    'Enter',
    'Tab',
    'd',
    'Enter',
    'Tab',
    'e',
    'Enter',
    'Tab',
    'f',
  );
  expect(ordered).toBe(
    [
      '1. a',
      '    1. b',
      '       1. c',
      '          1. d',
      '             1. e',
      '                1. f|',
    ].join('\n'),
  );
  expect(press(ordered, 'Shift-Tab', 'Shift-Tab', 'Shift-Tab', 'Shift-Tab', 'Shift-Tab')).toBe(
    ['1. a', '    1. b', '       1. c', '          1. d', '             1. e', '2. f|'].join('\n'),
  );

  // Multi-Tab on a new sibling under a 6-level 4-space hierarchy aligns cleanly to every level.
  let bulletHierarchy = [
    '- a',
    '    - b',
    '        - c',
    '            - d',
    '                - e',
    '                    - f',
    '- g|',
  ].join('\n');
  for (const spaces of [4, 8, 12, 16, 20]) {
    bulletHierarchy = press(bulletHierarchy, 'Tab');
    expect(bulletHierarchy.split('\n').at(-1)).toBe(`${' '.repeat(spaces)}- g|`);
  }
  for (const spaces of [16, 12, 8, 4, 0]) {
    bulletHierarchy = press(bulletHierarchy, 'Shift-Tab');
    expect(bulletHierarchy.split('\n').at(-1)).toBe(`${' '.repeat(spaces)}- g|`);
  }

  let orderedHierarchy = [
    '1. a',
    '    1. b',
    '        1. c',
    '            1. d',
    '                1. e',
    '                    1. f',
    '2. g|',
  ].join('\n');
  for (const spaces of [4, 8, 12, 16, 20]) {
    orderedHierarchy = press(orderedHierarchy, 'Tab');
    expect(orderedHierarchy.split('\n').at(-1)).toBe(`${' '.repeat(spaces)}2. g|`);
  }
  for (const spaces of [16, 12, 8, 4, 0]) {
    orderedHierarchy = press(orderedHierarchy, 'Shift-Tab');
    expect(orderedHierarchy.split('\n').at(-1)).toBe(`${' '.repeat(spaces)}2. g|`);
  }

  // 3-space indented unordered hierarchy also aligns across all 6 levels on Tab and Shift-Tab.
  let threeSpace = [
    '- a',
    '   - b',
    '      - c',
    '         - d',
    '            - e',
    '               - f',
    '- g|',
  ].join('\n');
  for (const spaces of [3, 6, 9, 12, 15]) {
    threeSpace = press(threeSpace, 'Tab');
    expect(threeSpace.split('\n').at(-1)).toBe(`${' '.repeat(spaces)}- g|`);
  }
  for (const spaces of [12, 9, 6, 3, 0]) {
    threeSpace = press(threeSpace, 'Shift-Tab');
    expect(threeSpace.split('\n').at(-1)).toBe(`${' '.repeat(spaces)}- g|`);
  }
});

test('multi-line selection Tab and Shift-Tab on ordered lists renumbers without overlapping changes', () => {
  const runKey = (doc: string, from: number, to: number, shift: boolean) => {
    let state = EditorState.create({
      doc,
      selection: EditorSelection.range(from, to),
      extensions: [livePreview, editingKeys],
    });
    state = parsed(state, 5000);
    const binding = editingBindings.find((b) => b.key === 'Tab')!;
    const run = (shift ? binding.shift : binding.run) as StateCommand;
    run({ state, dispatch: (tr: Transaction) => (state = tr.state) });
    return state.doc.toString();
  };

  expect(runKey('1. a\n2. b\n3. c', 5, 14, false)).toBe('1. a\n   1. b\n   2. c');
  expect(runKey('1. a\n   1. b\n   2. c', 5, 20, true)).toBe('1. a\n2. b\n3. c');
  expect(runKey('1. a\n2. b\n3. c\n4. d', 5, 14, false)).toBe('1. a\n   1. b\n   2. c\n2. d');
  expect(runKey('5. a\n6. b\n7. c\n8. d', 5, 14, false)).toBe('5. a\n   1. b\n   2. c\n6. d');
  expect(runKey('1. a\n   1. b\n   2. c\n   3. d\n2. e', 5, 20, true)).toBe(
    '1. a\n2. b\n3. c\n   1. d\n4. e',
  );
  // Multi-line Tab under a 4-space sibling keeps all selected siblings aligned.
  expect(runKey('- a\n    - x\n- b\n- c', 12, 19, false)).toBe('- a\n    - x\n    - b\n    - c');
});

test('moving a deeply nested item with children via Tab and Shift-Tab preserves relative nesting', () => {
  const unordered = [
    '- l1',
    '  - l2',
    '    - l3a',
    '    - l3b|',
    '      - l4',
    '        - l5',
  ].join('\n');
  const nestedUnordered = press(unordered, 'Tab');
  expect(nestedUnordered).toBe(
    ['- l1', '  - l2', '    - l3a', '      - l3b|', '        - l4', '          - l5'].join('\n'),
  );
  expect(press(nestedUnordered, 'Shift-Tab')).toBe(unordered);

  const fourSpace = [
    '- l1',
    '    - l2',
    '        - l3a',
    '        - l3b|',
    '            - l4',
    '                - l5',
  ].join('\n');
  const outFourSpace = press(fourSpace, 'Shift-Tab');
  expect(outFourSpace).toBe(
    ['- l1', '    - l2', '        - l3a', '    - l3b|', '        - l4', '            - l5'].join(
      '\n',
    ),
  );
  expect(press(outFourSpace, 'Tab')).toBe(fourSpace);

  const tabbed = ['- l1', '\t- l2', '\t\t- l3a', '\t\t- l3b|', '\t\t\t- l4', '\t\t\t\t- l5'].join(
    '\n',
  );
  const nestedTabbed = press(tabbed, 'Tab');
  expect(nestedTabbed).toBe(
    ['- l1', '\t- l2', '\t\t- l3a', '\t\t\t- l3b|', '\t\t\t\t- l4', '\t\t\t\t\t- l5'].join('\n'),
  );
  expect(press(nestedTabbed, 'Shift-Tab')).toBe(tabbed);

  const ordered = [
    '1. l1',
    '   1. l2',
    '      1. l3a',
    '      2. l3b|',
    '         1. l4',
    '            1. l5',
  ].join('\n');
  const nestedOrdered = press(ordered, 'Tab');
  expect(nestedOrdered).toBe(
    [
      '1. l1',
      '   1. l2',
      '      1. l3a',
      '         1. l3b|',
      '            1. l4',
      '               1. l5',
    ].join('\n'),
  );
  expect(press(nestedOrdered, 'Shift-Tab')).toBe(ordered);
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
  state = parsed(state, 5000);
  for (const b of editingBindings)
    for (const run of [b.run, b.shift] as StateCommand[])
      run?.({ state, dispatch: (tr: Transaction) => (state = tr.state) });
  expect(state.doc.toString()).toBe('- a\n- b');
});
