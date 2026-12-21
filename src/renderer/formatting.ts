/**
 * The Formatting Commands' text transforms (spec section 10). Each takes the editor state and
 * returns one transaction, so a single Undo takes it back; each applies to every selection.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
  ChangeSet,
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
} from '@codemirror/state';
import { bodyStart } from './livePreview';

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

/** A clipboard that holds one web address and nothing else: http, https or mailto. */
const PASTED_ADDRESS = /^(?:https?:\/\/|mailto:)\S+$/i;
/** Selected text that is a web address already, written any way a Note shows one. */
const SELECTED_ADDRESS = /^<?(?:https?:\/\/|mailto:|www\.)\S+$/i;
/**
 * Syntax a link's text cannot hold, or that a link cannot sit inside. Matched by part of the name, so
 * a node this does not know of is replaced, as every paste was, rather than linked wrongly.
 */
const NOT_LINK_TEXT = /Link|Image|URL|Embed|HTML|Comment|Processing|Code|TableDelimiter|TaskMarker/;

/** Whether every `open` in `text` has its `close` after it, counting neither after a `\`. */
function pairs(text: string, open: string, close: string) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === open) depth++;
    else if (text[i] === close && --depth < 0) return false;
  }
  return depth === 0;
}

/** Whether the syntax under the selection `r` leaves it free to be a link's text. */
function plainIn(state: EditorState, r: SelectionRange) {
  const tree = ensureSyntaxTree(state, r.to, 50);
  if (!tree) return false; // not read this far yet, so it may be code
  let plain = true;
  tree.iterate({
    from: r.from,
    to: r.to,
    enter(node) {
      if (!plain || node.to <= r.from || node.from >= r.to) return false;
      const inside = node.from >= r.from && node.to <= r.to;
      if (node.name === 'InlineCode' && inside) return false; // whole, so it goes in the link as it is
      if (/Mark$/.test(node.name)) {
        // Half of a pair of marks, or the mark that makes the line a heading, list item or quote.
        const parent = node.node.parent!;
        if (parent.type.is('Block') || parent.from < r.from || parent.to > r.to) plain = false;
      } else if (NOT_LINK_TEXT.test(node.name)) plain = false;
      else if (!inside && (node.from > r.from || node.to < r.to)) plain = false; // cuts through it
      return plain;
    },
  });
  return plain;
}

/** Whether the selection `r` can become the text of a link: plain text on one line, outside code. */
function linkable(state: EditorState, r: SelectionRange) {
  const text = state.sliceDoc(r.from, r.to);
  if (!text.trim() || text.includes('\n') || SELECTED_ADDRESS.test(text.trim())) return false;
  // A `\` at the end would escape the link's closing bracket, as a lone `]` would end it early.
  if (run(text, '\\', true) % 2 === 1 || !pairs(text, '[', ']')) return false;
  return r.from >= (state.field(bodyStart, false) ?? 0) && plainIn(state, r);
}

/**
 * Editing: Paste of one web address over selected text: `[selection](address)` with the cursor after
 * it. Undefined when the paste is not that, and the Editor then pastes as it always has, replacing
 * the selection.
 */
export function pasteAddress(state: EditorState, clipboard: string) {
  let address = clipboard.trim();
  if (!PASTED_ADDRESS.test(address) || !state.selection.ranges.every((r) => linkable(state, r)))
    return undefined;
  // What would end the link early, or escape its closing bracket, goes in as the address encodes it.
  address = address.replace(/\\/g, '%5C');
  if (!pairs(address, '(', ')')) address = address.replace(/\(/g, '%28').replace(/\)/g, '%29');
  return state.changeByRange((r) => {
    const insert = `[${state.sliceDoc(r.from, r.to)}](${address})`;
    return {
      changes: { from: r.from, to: r.to, insert },
      range: EditorSelection.cursor(r.from + insert.length),
    };
  });
}
