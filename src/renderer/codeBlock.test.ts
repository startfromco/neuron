import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { codeBlockAt } from './codeBlock';
import { livePreview } from './livePreview';

/** The code block at `|` (removed from the text) of a Note, parsed to its end. */
function at(text: string) {
  const pos = text.indexOf('|');
  const state = EditorState.create({ doc: text.replace('|', ''), extensions: [livePreview] });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return codeBlockAt(state, pos);
}

test('a fenced block gives its code without the fences or the language name', () => {
  expect(at('Before\n\n```js\nconst a = 1;\n|\nlog(a);\n```\n\nAfter')?.code).toBe(
    'const a = 1;\n\nlog(a);',
  );
});

test('the cursor on a fence line, or before an indented fence, is in the block', () => {
  expect(at('|```js\na\n```')?.code).toBe('a');
  expect(at('```js|\na\n```')?.code).toBe('a');
  expect(at('```\na\n```|')?.code).toBe('a');
  expect(at('- item\n|  ```\n  a\n  ```')?.code).toBe('a');
});

test('outside a code block there is none', () => {
  expect(at('Text|\n\n```\na\n```')).toBeNull();
  expect(at('```\na\n```\n|')).toBeNull();
  expect(at('Some `inline|` code')).toBeNull();
  expect(at('---\ntitle: |a\n---\n```\na\n```')).toBeNull();
});

test('each of two blocks that touch gives its own code', () => {
  expect(at('```\na|\n```\n```\nb\n```')?.code).toBe('a');
  expect(at('```\na\n```\n```\nb|\n```')?.code).toBe('b');
});

test('a block in a list comes without the list indentation, keeping its own', () => {
  expect(at('- item\n\n  ```py\n  def f():\n      return 1|\n  ```\n')?.code).toBe(
    'def f():\n    return 1',
  );
  expect(at('1. ```\n   a|\n\n   b\n   ```')?.code).toBe('a\n\nb');
});

test('a block in a quote comes without the quote marks', () => {
  expect(at('> ```\n> a|\n>\n>   b\n> ```')?.code).toBe('a\n\n  b');
  expect(at('> - x\n>   ```\n>   a|\n>   ```')?.code).toBe('a');
});

test('a fence that is itself indented takes that indentation off its lines', () => {
  expect(at('  ```\n  a|\n    b\n c\n  ```')?.code).toBe('a\n  b\nc');
  expect(at('- item\n   ```\n   a|\n    b\n   ```')?.code).toBe('a\n b');
  expect(at('>  ```\n>  a|\n>  ```')?.code).toBe('a');
});

test('an empty block and one not closed give what code they have', () => {
  expect(at('```js|\n```')?.code).toBe('');
  expect(at('```\na\nb|')?.code).toBe('a\nb');
  expect(at('```\na|\n')?.code).toBe('a');
});

test('an indented code block comes without its four spaces', () => {
  expect(at('Text\n\n    a|\n      b\n\n    c\n\nAfter')?.code).toBe('a\n  b\n\nc');
  expect(at('- item\n\n      a|\n      b\n')?.code).toBe('a\nb');
});

test('where the block starts and ends', () => {
  expect(at('Text\n\n```\na|\n```\n\nAfter')).toMatchObject({ from: 6, to: 15 });
});
