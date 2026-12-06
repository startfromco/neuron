import { ensureSyntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, type TransactionSpec } from '@codemirror/state';
import { expect, test } from 'vitest';
import {
  bold,
  clearFormatting,
  code,
  codeBlock,
  externalLink,
  heading,
  highlight,
  horizontalRule,
  italic,
  paragraph,
  strikethrough,
  table,
} from './formatting';
import { livePreview } from './livePreview';

/**
 * Applies `transform` to `text`, where `^` is the cursor and `{…}` the selection, and returns the
 * result written the same way.
 */
function apply(transform: (s: EditorState) => TransactionSpec, text: string) {
  const ranges: { anchor: number; head: number }[] = [];
  let doc = '';
  let open = -1;
  for (const ch of text) {
    if (ch === '^') ranges.push({ anchor: doc.length, head: doc.length });
    else if (ch === '{') open = doc.length;
    else if (ch === '}') ranges.push({ anchor: open, head: doc.length });
    else doc += ch;
  }
  let state = EditorState.create({
    doc,
    selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(r.anchor, r.head))),
    extensions: [livePreview, EditorState.allowMultipleSelections.of(true)],
  });
  ensureSyntaxTree(state, state.doc.length);
  state = state.update(transform(state)).state;
  let out = state.doc.toString();
  for (const r of [...state.selection.ranges].reverse())
    out = r.empty
      ? out.slice(0, r.from) + '^' + out.slice(r.from)
      : out.slice(0, r.from) + '{' + out.slice(r.from, r.to) + '}' + out.slice(r.to);
  return out;
}

test('Format wraps the selection, and again removes the marks', () => {
  expect(apply(bold, 'a {word} b')).toBe('a **{word}** b');
  expect(apply(bold, 'a **{word}** b')).toBe('a {word} b');
  expect(apply(bold, 'a {**word**} b')).toBe('a {word} b');
  expect(apply(italic, 'a {word} b')).toBe('a *{word}* b');
  expect(apply(italic, 'a *{word}* b')).toBe('a {word} b');
  expect(apply(strikethrough, '{word}')).toBe('~~{word}~~');
  expect(apply(highlight, '=={word}==')).toBe('{word}');
  expect(apply(code, '{word}')).toBe('`{word}`');
  expect(apply(code, '{`word`}')).toBe('{word}');
});

test('Italic and Bold tell their stars apart', () => {
  expect(apply(italic, '**{word}**')).toBe('***{word}***');
  expect(apply(italic, '***{word}***')).toBe('**{word}**');
  expect(apply(bold, '***{word}***')).toBe('*{word}*');
  expect(apply(bold, '*{word}*')).toBe('***{word}***');
});

test('Format with no selection writes empty marks, and again removes them', () => {
  expect(apply(bold, 'a ^b')).toBe('a **^**b');
  expect(apply(bold, 'a **^**b')).toBe('a ^b');
  expect(apply(highlight, '^')).toBe('==^==');
});

test('Format applies to each selection, across lines', () => {
  expect(apply(bold, '{one} and {two}')).toBe('**{one}** and **{two}**');
  expect(apply(bold, '{one\ntwo}')).toBe('**{one\ntwo}**');
  expect(apply(bold, '{ one\ntwo\n}')).toBe(' **{one\ntwo}**\n');
});

test('Clear formatting strips the marks and keeps Links and the paragraph type', () => {
  expect(apply(clearFormatting, '# {**a** *b* ~~c~~ ==d== `e` [f](g) [[h]]}')).toBe(
    '# {a b c d e [f](g) [[h]]}',
  );
  expect(apply(clearFormatting, '- {**one**\n- *two*}')).toBe('- {one\n- two}');
  expect(apply(clearFormatting, '**bo{ld** plain}')).toBe('bo{ld plain}');
  expect(apply(clearFormatting, '2 {* 3 * 4}')).toBe('2 {* 3 * 4}');
});

test('Paragraph changes every line the selection touches, and again returns them to Body', () => {
  expect(apply(paragraph('bullet'), 'o{ne\ntw}o')).toBe('- o{ne\n- tw}o');
  expect(apply(paragraph('bullet'), '- o{ne\n- tw}o')).toBe('o{ne\ntw}o');
  expect(apply(paragraph('numbered'), '{one\n\ntwo}')).toBe('{1. one\n\n2. two}');
  expect(apply(paragraph('task'), '^one')).toBe('- [ ] ^one');
  expect(apply(paragraph('quote'), 'one^')).toBe('> one^');
  expect(apply(paragraph('quote'), '> one^')).toBe('one^');
  expect(apply(paragraph('bullet'), '^')).toBe('- ^');
});

test('Paragraph replaces the old type; a new Heading level replaces the old one', () => {
  expect(apply(heading(2), '# one^')).toBe('## one^');
  expect(apply(heading(2), '## one^')).toBe('one^');
  expect(apply(paragraph('task'), '- {one\n2. two}')).toBe('- [ ] {one\n- [ ] two}');
  expect(apply(paragraph('body'), '### {one\n- [x] two}')).toBe('{one\ntwo}');
  expect(apply(paragraph('body'), 'one^')).toBe('one^');
  expect(apply(heading(1), '  - one^')).toBe('  # one^');
});

test('Insert: Table writes two columns and two rows, the cursor in the first header cell', () => {
  expect(apply(table, '^')).toBe('| ^ |  |\n| --- | --- |\n|  |  |\n|  |  |');
  expect(apply(table, 'text^')).toBe('text\n\n| ^ |  |\n| --- | --- |\n|  |  |\n|  |  |');
});

test('Insert: Horizontal rule writes --- on its own line', () => {
  expect(apply(horizontalRule, '^')).toBe('---^');
  expect(apply(horizontalRule, 'one^two')).toBe('one\n\n---^\ntwo');
  expect(apply(horizontalRule, 'one\n^')).toBe('one\n\n---^');
});

test('Insert: Code block writes an empty fenced block, or wraps the selection', () => {
  expect(apply(codeBlock, '^')).toBe('```\n^\n```');
  expect(apply(codeBlock, 'see {a\nb}')).toBe('see \n\n```\n{a\nb}\n```');
});

test('Insert: External link puts the selection in brackets, the cursor where the address goes', () => {
  expect(apply(externalLink, 'a {site} b')).toBe('a [site](^) b');
  expect(apply(externalLink, '^')).toBe('[](^)');
});
