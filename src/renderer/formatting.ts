/**
 * The Formatting Commands' text transforms (spec section 10). Each takes the editor state and
 * returns one transaction, so a single Undo takes it back; each applies to every selection.
 */
import { syntaxTree } from '@codemirror/language';
import {
  ChangeSet,
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
} from '@codemirror/state';

/** How many `ch` in a row `s` starts with (or ends with, `fromEnd`). */
function run(s: string, ch: string, fromEnd = false) {
  let n = 0;
  while (n < s.length && s[fromEnd ? s.length - 1 - n : n] === ch) n++;
  return n;
}

/** Whether a run of `count` marker characters holds `mark`: a `*` run of 3 is Bold and Italic. */
function holds(mark: string, count: number) {
  if (mark === '*') return count === 1 || count === 3;
  return count >= mark.length;
}

/** A Format toggle: wraps each selection in `mark`, or takes the mark away if it is there. */
const toggle = (mark: string) => (state: EditorState) =>
  state.changeByRange((whole) => {
    // Space and line breaks at the ends of the selection stay outside the marks.
    const all = state.sliceDoc(whole.from, whole.to);
    const r = {
      from: whole.from + all.length - all.trimStart().length,
      to: whole.from + all.trimEnd().length,
    };
    if (r.to < r.from) r.to = r.from = whole.from;
    const m = mark.length;
    const text = state.sliceDoc(r.from, r.to);
    const ch = mark[0];
    if (text.length >= 2 * m && holds(mark, run(text, ch)) && holds(mark, run(text, ch, true)))
      return {
        changes: [
          { from: r.from, to: r.from + m },
          { from: r.to - m, to: r.to },
        ],
        range: EditorSelection.range(r.from, r.to - 2 * m),
      };
    const before = state.sliceDoc(Math.max(0, r.from - 3), r.from);
    const after = state.sliceDoc(r.to, r.to + 3);
    if (holds(mark, run(before, ch, true)) && holds(mark, run(after, ch)))
      return {
        changes: [
          { from: r.from - m, to: r.from },
          { from: r.to, to: r.to + m },
        ],
        range: EditorSelection.range(r.from - m, r.to - m),
      };
    return {
      changes: [
        { from: r.from, insert: mark },
        { from: r.to, insert: mark },
      ],
      range: EditorSelection.range(r.from + m, r.to + m),
    };
  });

export const bold = toggle('**');
export const italic = toggle('*');
export const strikethrough = toggle('~~');
export const highlight = toggle('==');
export const code = toggle('`');

/** `changes` for range `r`, with `r` carried through them (a cursor moves past inserted text). */
function mapped(state: EditorState, r: SelectionRange, changes: ChangeSpec[]) {
  const set = ChangeSet.of(changes, state.doc.length);
  const back = r.anchor <= r.head ? -1 : 1;
  return {
    changes: set,
    range: r.empty
      ? EditorSelection.cursor(set.mapPos(r.head, 1))
      : EditorSelection.range(set.mapPos(r.anchor, back), set.mapPos(r.head, -back)),
  };
}

const FORMATS = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'Highlight', 'InlineCode']);
const MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'HighlightMark', 'CodeMark']);

/** Format: Clear formatting. Removes the marks of every format the selection overlaps. */
export const clearFormatting = (state: EditorState) =>
  state.changeByRange((r) => {
    const changes: ChangeSpec[] = [];
    syntaxTree(state).iterate({
      from: r.from,
      to: r.to,
      enter: (n) => {
        if (!FORMATS.has(n.name) || n.to <= r.from || n.from >= r.to) return;
        for (let c = n.node.firstChild; c; c = c.nextSibling)
          if (MARKS.has(c.name)) changes.push({ from: c.from, to: c.to });
      },
    });
    return mapped(state, r, changes);
  });

export type Paragraph = 'body' | 'bullet' | 'numbered' | 'task' | 'quote' | `h${number}`;

/** A line's indent and the paragraph mark after it, if any. */
const PREFIX = /^(\s*)(#{1,6} |> ?|[-*+] \[[ xX]\] |[-*+] |\d+[.)] )?/;

function kindOf(prefix: string | undefined): Paragraph {
  if (!prefix) return 'body';
  if (prefix[0] === '#') return `h${prefix.length - 1}`;
  if (prefix[0] === '>') return 'quote';
  if (/\d/.test(prefix[0])) return 'numbered';
  return prefix.includes('[') ? 'task' : 'bullet';
}

const prefixOf = (kind: Paragraph, n: number) =>
  kind === 'bullet'
    ? '- '
    : kind === 'numbered'
      ? `${n}. `
      : kind === 'task'
        ? '- [ ] '
        : kind === 'quote'
          ? '> '
          : kind === 'body'
            ? ''
            : '#'.repeat(Number(kind.slice(1))) + ' ';

/**
 * A Paragraph Command: makes every line the selection touches `kind` (blank lines stay blank), or
 * Body when they all already are.
 */
export const paragraph = (kind: Paragraph) => (state: EditorState) =>
  state.changeByRange((r) => {
    const lines = [];
    for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++)
      lines.push(state.doc.line(n));
    const filled = lines.filter((l) => l.text.trim());
    const touched = filled.length ? filled : lines;
    const parsed = touched.map((l) => ({ line: l, match: PREFIX.exec(l.text)! }));
    const off = parsed.every(({ match }) => kindOf(match[2]) === kind);
    const changes = parsed.map(({ line, match: [, indent, prefix = ''] }, i) => {
      const from = line.from + indent.length;
      return { from, to: from + prefix.length, insert: off ? '' : prefixOf(kind, i + 1) };
    });
    return mapped(state, r, changes);
  });

export const heading = (level: number) => paragraph(`h${level}`);

/**
 * Writes `open + inner + close` on its own lines in place of each selection, with a blank line
 * above when text comes before it, and selects `inner` (the cursor sits there when it is empty).
 * `inner` is the selection when `wraps`; otherwise the block replaces it.
 */
const block = (state: EditorState, open: string, close: string, wraps = false) =>
  state.changeByRange((r) => {
    const line = state.doc.lineAt(r.from);
    const lead = state.sliceDoc(line.from, r.from).trim()
      ? '\n\n'
      : line.number > 1 && state.doc.line(line.number - 1).text.trim()
        ? '\n'
        : '';
    const tail = state.sliceDoc(r.to, state.doc.lineAt(r.to).to) ? '\n' : '';
    const inner = wraps ? state.sliceDoc(r.from, r.to) : '';
    const start = r.from + lead.length + open.length;
    return {
      changes: { from: r.from, to: r.to, insert: lead + open + inner + close + tail },
      range: EditorSelection.range(start, start + inner.length),
    };
  });

/** Insert: Table, two columns and two rows. */
export const table = (state: EditorState) =>
  block(state, '| ', ' |  |\n| --- | --- |\n|  |  |\n|  |  |');

export const horizontalRule = (state: EditorState) => block(state, '---', '');

export const codeBlock = (state: EditorState) => block(state, '```\n', '\n```', true);

/** Insert: External link, `[selection]()` with the cursor where the address goes. */
export const externalLink = (state: EditorState) =>
  state.changeByRange((r) => {
    const text = state.sliceDoc(r.from, r.to);
    return {
      changes: { from: r.from, to: r.to, insert: `[${text}]()` },
      range: EditorSelection.cursor(r.from + text.length + 3),
    };
  });
