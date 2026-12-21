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
  pasteAddress,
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

/** Pastes `clipboard` into `text`; undefined when the paste is left to the Editor, which replaces the selection. */
const paste = (text: string, clipboard = 'https://neuron.app/a') => {
  let handled = true;
  const out = apply((s) => pasteAddress(s, clipboard) ?? ((handled = false), {}), text);
  return handled ? out : undefined;
};

test('pasting a web address over a selection makes the selection a link to it', () => {
  expect(paste('a {site} b')).toBe('a [site](https://neuron.app/a)^ b');
  expect(paste('a {site} b', 'http://neuron.app')).toBe('a [site](http://neuron.app)^ b');
  expect(paste('a {me} b', 'mailto:me@neuron.app')).toBe('a [me](mailto:me@neuron.app)^ b');
  expect(paste('# {Title}')).toBe('# [Title](https://neuron.app/a)^');
});

test('only one web address, pasted over selected text, makes a link', () => {
  expect(paste('a ^ b')).toBeUndefined();
  expect(paste('a {site} b', 'just text')).toBeUndefined();
  expect(paste('a {site} b', 'see https://neuron.app/a')).toBeUndefined();
  expect(paste('a {site} b', 'https://neuron.app/a https://neuron.app/b')).toBeUndefined();
  expect(paste('a {site} b', 'https://neuron.app/a\nhttps://neuron.app/b')).toBeUndefined();
  expect(paste('a {site} b', 'ftp://neuron.app/a')).toBeUndefined();
  expect(paste('a {site} b', 'www.neuron.app')).toBeUndefined();
  expect(paste('a {site} b', 'https://')).toBeUndefined();
  expect(paste('a { } b')).toBeUndefined();
  // A line break after the address, as a terminal copies it, is not part of it.
  expect(paste('a {site} b', 'https://neuron.app/a\n')).toBe('a [site](https://neuron.app/a)^ b');
});

test('a selection inside code, or over more than one line, is replaced and not linked', () => {
  expect(paste('a `{code}` b')).toBeUndefined();
  expect(paste('a `some {code} here` b')).toBeUndefined();
  expect(paste('```\n{code}\n```')).toBeUndefined();
  expect(paste('```js\nconst {a} = 1;\n```')).toBeUndefined();
  expect(paste('text\n\n    {indented} code')).toBeUndefined();
  expect(paste('one {two\nthree} four')).toBeUndefined();
  expect(paste('{one\n\ntwo}')).toBeUndefined();
  // Code that the selection holds whole is linked with the rest.
  expect(paste('a {the `code` here} b')).toBe('a [the `code` here](https://neuron.app/a)^ b');
});

test('a selection that is itself a web address is replaced and not linked', () => {
  expect(paste('a {https://old.example/x} b')).toBeUndefined();
  expect(paste('a {mailto:old@example.com} b')).toBeUndefined();
  expect(paste('a {www.old.example} b')).toBeUndefined();
  expect(paste('a {<https://old.example/x>} b')).toBeUndefined();
  expect(paste('a { https://old.example/x } b')).toBeUndefined();
});

test('a selection is linked only where the link and the text around it stay whole', () => {
  // Already a link, or part of one.
  expect(paste('a [{site}](https://old.example) b')).toBeUndefined();
  expect(paste('a {[site](https://old.example)} b')).toBeUndefined();
  expect(paste('a {see [[Note]]} b')).toBeUndefined();
  expect(paste('a [[{Note}]] b')).toBeUndefined();
  expect(paste('{![[image.png]]}')).toBeUndefined();
  expect(paste('{![alt](image.png)}')).toBeUndefined();
  // Half of a pair of marks.
  expect(paste('a **{bold** b}')).toBeUndefined();
  expect(paste('a **{bold}** b')).toBe('a **[bold](https://neuron.app/a)^** b');
  expect(paste('a {**bold**} b')).toBe('a [**bold**](https://neuron.app/a)^ b');
  // The marks that make a line a heading, a list item, a quote or a table row.
  expect(paste('{# Title}')).toBeUndefined();
  expect(paste('{- item}')).toBeUndefined();
  expect(paste('- {item}')).toBe('- [item](https://neuron.app/a)^');
  expect(paste('{> quote}')).toBeUndefined();
  expect(paste('| a | b |\n|---|---|\n| {c | d} |')).toBeUndefined();
  expect(paste('| a | b |\n|---|---|\n| {c} | d |')).toBe(
    '| a | b |\n|---|---|\n| [c](https://neuron.app/a)^ | d |',
  );
  // Brackets that would end the link's text early, and a `\\` that would escape its end.
  expect(paste('a {b ] c} d')).toBeUndefined();
  expect(paste('a {b [ c} d')).toBeUndefined();
  expect(paste('a {b\\} c')).toBeUndefined();
  expect(paste('a {[b]} c')).toBeUndefined(); // `[[b]]` would be a Link to a Note
  expect(paste('{a [b] c}')).toBeUndefined();
  // The Frontmatter, and HTML.
  expect(paste('---\ntitle: {x}\n---\nbody')).toBeUndefined();
  expect(paste('a {<b>} c')).toBeUndefined();
});

test('an address with brackets of its own still makes one link', () => {
  expect(paste('{wiki}', 'https://en.wikipedia.org/wiki/A_(b)')).toBe(
    '[wiki](https://en.wikipedia.org/wiki/A_(b))^',
  );
  expect(paste('{odd}', 'https://neuron.app/a)b')).toBe('[odd](https://neuron.app/a%29b)^');
  expect(paste('{odd}', 'https://neuron.app/(a')).toBe('[odd](https://neuron.app/%28a)^');
  expect(paste('{odd}', 'https://neuron.app/a\\')).toBe('[odd](https://neuron.app/a%5C)^');
});

test('with several selections, each becomes a link, or none does', () => {
  expect(paste('{one} and {two}')).toBe(
    '[one](https://neuron.app/a)^ and [two](https://neuron.app/a)^',
  );
  expect(paste('{one} and ^')).toBeUndefined();
  expect(paste('{one} and `{two}`')).toBeUndefined();
});
