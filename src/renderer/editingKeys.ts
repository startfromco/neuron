/**
 * The keys that edit markdown structure: Enter and Backspace continue and end lists, quotes and
 * tasks; Tab and Shift+Tab nest list items (with their children, renumbering numbered lists) and
 * otherwise indent; Enter after an opening fence closes it; Down past a closing fence that ends
 * the Note steps out of the code block onto a new line.
 */
import { indentLess, indentMore, insertTab } from '@codemirror/commands';
import { deleteMarkupBackward, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type Line,
  type StateCommand,
  type Transaction,
} from '@codemirror/state';
import { keymap, type KeyBinding } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { parsed } from './parsed';

const markStart = (item: SyntaxNode) => item.getChild('ListMark')?.from ?? item.from;

/** The ListItem whose marker starts `line` (after its indent), or null. */
function itemOn(state: EditorState, line: Line): SyntaxNode | null {
  const at = line.from + /^[ \t]*/.exec(line.text)![0].length;
  if (at === line.to) return null;
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(at, 1); n; n = n.parent)
    if (n.name === 'ListItem') return markStart(n) === at ? n : null;
  return null;
}

const indentOf = (state: EditorState, pos: number) => {
  const line = state.doc.lineAt(pos);
  return state.sliceDoc(line.from, pos);
};

/** Where `item`'s text starts: past its marker and the space after it. */
function contentFrom(state: EditorState, item: SyntaxNode) {
  const mark = item.getChild('ListMark')!;
  return mark.to + Math.max(1, /^ {0,4}/.exec(state.sliceDoc(mark.to, mark.to + 4))![0].length);
}

/** The last direct BulletList or OrderedList child of `item`, or null. */
function lastChildList(item: SyntaxNode): SyntaxNode | null {
  let found: SyntaxNode | null = null;
  for (let c = item.firstChild; c; c = c.nextSibling)
    if (c.name === 'BulletList' || c.name === 'OrderedList') found = c;
  return found;
}

/** A line that opens a list item. */
const LIST_LINE = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]|$)/;

/**
 * Where the lists from `pos` on end, told from the text alone: before the first line past a blank
 * one that is neither indented nor a list item. A list right below another counts as the same.
 */
function listsEnd({ doc }: EditorState, pos: number) {
  let last = doc.lineAt(pos);
  for (let n = last.number + 1, blank = false; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (!line.text.trim()) blank = true;
    else if (blank && !/^[ \t]/.test(line.text) && !LIST_LINE.test(line.text)) break;
    else {
      last = line;
      blank = false;
    }
  }
  return last.to;
}

/** Sets every item of the numbered list at `pos` to count up from `start` (its own first number by default). */
function renumber(
  state: EditorState,
  pos: number,
  start: number | null,
  out: ChangeSpec[],
  seen: Set<number>,
) {
  let list: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
  while (list && list.name !== 'OrderedList') list = list.parent;
  if (!list || seen.has(list.from)) return;
  seen.add(list.from);
  let n = start;
  for (let item = list.firstChild; item; item = item.nextSibling) {
    const mark = item.getChild('ListMark');
    if (!mark) continue;
    const digits = /^\d+/.exec(state.sliceDoc(mark.from, mark.to))![0];
    n ??= Number(digits);
    if (Number(digits) !== n)
      out.push({ from: mark.from, to: mark.from + digits.length, insert: String(n) });
    n++;
  }
}

/** Tab (`in`) or Shift+Tab (out) on list items: moves each item with its children one level. */
const nest =
  (inward: boolean): StateCommand =>
  ({ state: shown, dispatch }) => {
    if (shown.readOnly) return false;
    const { doc, selection } = shown;
    const onList = selection.ranges.some((r) => {
      for (let pos = r.from; pos <= r.to;) {
        const line = doc.lineAt(pos);
        if (LIST_LINE.test(line.text)) return true;
        pos = line.to + 1;
      }
      return false;
    });
    if (!onList) return false;
    // A parse cut short by a pause would leave an item out, or number it wrong. It goes only as far
    // as the lists that can change, so even a long Note has the time to get there.
    const end = listsEnd(shown, Math.max(...selection.ranges.map((r) => r.to)));
    const state = parsed(shown, 500, end);
    const moves: { item: SyntaxNode; to: string }[] = [];
    let onItem = false;
    for (const r of state.selection.ranges)
      for (let pos = r.from; pos <= r.to;) {
        const line = state.doc.lineAt(pos);
        pos = line.to + 1;
        const item = itemOn(state, line);
        if (!item) continue;
        onItem = true;
        if (moves.some((m) => m.item.from <= item.from && m.item.to >= item.from)) continue;
        if (inward) {
          const prev = item.prevSibling;
          if (!prev) continue; // the first item has nothing to nest under
          const prevMove = moves.find((m) => m.item.from === prev.from);
          let to: string;
          if (prevMove) {
            to = prevMove.to;
          } else {
            const childItem = lastChildList(prev)?.getChild('ListItem');
            if (childItem) {
              to = indentOf(state, markStart(childItem));
            } else {
              const prevMark = markStart(prev);
              const ws = indentOf(state, prevMark);
              // A Note indented with tabs (Obsidian's default) keeps tabs.
              const list = item.parent!;
              const tabs =
                /\t/.test(ws) || (ws === '' && /\n\t/.test(state.sliceDoc(list.from, list.to)));
              to = tabs ? ws + '\t' : ws + ' '.repeat(contentFrom(state, prev) - prevMark);
            }
          }
          moves.push({ item, to });
        } else {
          const parent = item.parent?.parent;
          if (parent?.name !== 'ListItem') continue; // already at the top level
          moves.push({ item, to: indentOf(state, markStart(parent)) });
        }
      }
    if (!onItem) return false;
    if (!moves.length) return true; // a list item that cannot move: keep the key, and focus

    const changes: ChangeSpec[] = [];
    for (const { item, to } of moves) {
      const start = markStart(item);
      const was = indentOf(state, start);
      const first = state.doc.lineAt(start);
      changes.push({ from: first.from, to: start, insert: to });
      // Its children and continuation lines keep their place relative to it.
      for (let n = first.number + 1; n <= state.doc.lineAt(item.to).number; n++) {
        const line = state.doc.line(n);
        if (line.text.trim() && line.text.startsWith(was))
          changes.push({ from: line.from, to: line.from + was.length, insert: to });
      }
    }
    const moved = state.update({ changes });
    const next = parsed(moved.state, 500, moved.changes.mapPos(end, 1));
    const numbers: ChangeSpec[] = [];
    const seen = new Set<number>();
    const movedFrom = new Set(moves.map((m) => m.item.from));
    for (const { item } of moves) {
      const after = item.nextSibling;
      if (after && !movedFrom.has(after.from))
        renumber(
          next,
          moved.changes.mapPos(markStart(after), 1),
          firstNumber(state, item),
          numbers,
          seen,
        );
      const at = moved.changes.mapPos(markStart(item), 1);
      const nowItem = itemOn(next, next.doc.lineAt(at));
      // Nested as a new list it counts from 1; joining a list it takes the next number.
      renumber(next, at, inward && nowItem && !nowItem.prevSibling ? 1 : null, numbers, seen);
    }
    const renumbered = next.update({ changes: numbers });
    const all = moved.changes.compose(renumbered.changes);
    dispatch(
      shown.update({
        changes: all,
        selection: state.selection.map(all, 1),
        scrollIntoView: true,
        userEvent: inward ? 'input.indent' : 'delete.dedent',
      }),
    );
    return true;
  };

/** The first number of the numbered list holding `item`, or null for a bullet list. */
function firstNumber(state: EditorState, item: SyntaxNode) {
  const list = item.parent;
  const mark = list?.name === 'OrderedList' ? list.firstChild?.getChild('ListMark') : null;
  return mark ? Number(/^\d+/.exec(state.sliceDoc(mark.from, mark.to))![0]) : null;
}

/** Tab outside a list: a tab character at the cursor, or the selected lines indented. */
const tab: StateCommand = (target) =>
  target.state.selection.ranges.some((r) => !r.empty) ? indentMore(target) : insertTab(target);

/** The FencedCode node opening on `line`, if the cursor is at the end of its fence. */
function fenceOpening(state: EditorState) {
  const sel = state.selection;
  const r = sel.main;
  if (sel.ranges.length > 1 || !r.empty) return null;
  const line = state.doc.lineAt(r.head);
  const m = /^([ \t]*)(`{3,}|~{3,})[^`]*$/.exec(line.text);
  if (!m || r.head !== line.to) return null;
  const at = line.from + m[1]!.length;
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(at, 1); n; n = n.parent)
    if (n.name === 'FencedCode')
      return n.from === at ? { code: n, line, indent: m[1]!, fence: m[2]! } : null;
  return null;
}

/**
 * Enter at the end of an opening fence with no closing one: writes the closing fence below, cursor
 * between. Enter on a closing fence typed just above the one written that way takes that one away,
 * so it does not open a block of its own.
 */
export const closeFence: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const open = fenceOpening(state);
  if (open && open.code.getChildren('CodeMark').length < 2) {
    const { line, indent, fence } = open;
    dispatch(
      state.update({
        changes: { from: line.to, insert: `\n${indent}\n${indent}${fence}` },
        selection: EditorSelection.cursor(line.to + 1 + indent.length),
        scrollIntoView: true,
        userEvent: 'input',
      }),
    );
    return true;
  }
  const line = state.doc.lineAt(state.selection.main.head);
  if (open || !state.selection.main.empty || state.selection.main.head !== line.to) return false;
  if (!/^[ \t]*(`{3,}|~{3,})[ \t]*$/.test(line.text) || line.number === state.doc.lines)
    return false;
  const next = state.doc.line(line.number + 1);
  const leftover = fenceOpening(state.update({ selection: EditorSelection.cursor(next.to) }).state);
  if (!leftover || leftover.code.getChildren('CodeMark').length > 1) return false;
  dispatch(
    state.update({
      changes: { from: line.to, to: next.to, insert: '\n' },
      selection: EditorSelection.cursor(line.to + 1),
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};

/** Down on a closing fence that ends the Note: a new line below it, so the cursor can leave the code block. */
export const stepOutOfCode: StateCommand = ({ state, dispatch }) => {
  const r = state.selection.main;
  const { doc } = state;
  const last = doc.lineAt(doc.length);
  if (state.readOnly || state.selection.ranges.length > 1 || !r.empty || r.head < last.from)
    return false;
  let code: SyntaxNode | null = syntaxTree(state).resolveInner(doc.length, -1);
  while (code && code.name !== 'FencedCode') code = code.parent;
  const marks = code?.getChildren('CodeMark') ?? [];
  if (marks.length < 2 || marks[marks.length - 1]!.from < last.from) return false;
  dispatch(
    state.update({
      changes: { from: doc.length, insert: '\n' },
      selection: EditorSelection.cursor(doc.length + 1),
      scrollIntoView: true,
      userEvent: 'input',
    }),
  );
  return true;
};

/** Backspace just past a top-level list marker (and task box) takes them away, leaving plain text. */
export const dropMarker: StateCommand = ({ state, dispatch }) => {
  const r = state.selection.main;
  if (state.selection.ranges.length > 1 || !r.empty) return false;
  const line = state.doc.lineAt(r.head);
  const before = state.sliceDoc(line.from, r.head);
  if (!/^(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/.test(before) || !itemOn(state, line))
    return false;
  dispatch(state.update({ changes: { from: line.from, to: r.head }, userEvent: 'delete' }));
  return true;
};

/** Enter on an empty list item: a nested one moves out a level, a top-level one ends the list. */
export const endList: StateCommand = (target) => {
  const { state } = target;
  const r = state.selection.main;
  const line = state.doc.lineAt(r.head);
  if (state.selection.ranges.length > 1 || !r.empty || r.head !== line.to) return false;
  const empty = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?$/.exec(line.text);
  if (!empty || !itemOn(state, line)) return false;
  return empty[1] ? nest(false)(target) : dropMarker(target);
};

/**
 * Enter on a list item continues its markup while preserving leading `\t` indentation (which
 * `@codemirror/lang-markdown`'s `insertNewlineContinueMarkup` otherwise expands into spaces).
 */
const continueMarkup: StateCommand = (target) => {
  const { state, dispatch } = target;
  const r = state.selection.main;
  if (state.selection.ranges.length === 1 && r.empty) {
    const line = state.doc.lineAt(r.head);
    const ws = /^([ \t]*)/.exec(line.text)![1]!;
    if (ws.includes('\t') && itemOn(state, line)) {
      const captured: { tr: Transaction | null } = { tr: null };
      if (!insertNewlineContinueMarkup({ state, dispatch: (tr) => (captured.tr = tr) }))
        return false;
      const tr = captured.tr;
      if (!tr) return false;
      const newLine = tr.state.doc.lineAt(tr.state.selection.main.head);
      const spaces = newLine.number > line.number ? /^ +/.exec(newLine.text) : null;
      if (spaces) {
        const fix = tr.state.changes({
          from: newLine.from,
          to: newLine.from + spaces[0].length,
          insert: ws,
        });
        dispatch(
          state.update({
            changes: tr.changes.compose(fix),
            selection: tr.state.selection.map(fix, 1),
            scrollIntoView: true,
            userEvent: 'input',
          }),
        );
      } else {
        dispatch(tr);
      }
      return true;
    }
  }
  return insertNewlineContinueMarkup(target);
};

// lang-markdown's commands edit even in Read mode, so every binding checks it.
const editing =
  (run: StateCommand): StateCommand =>
  (t) =>
    !t.state.readOnly && run(t);

export const editingBindings: readonly KeyBinding[] = [
  { key: 'Enter', run: editing(closeFence) },
  { key: 'Enter', run: editing(endList) },
  { key: 'Enter', run: editing(continueMarkup) },
  { key: 'Backspace', run: editing(dropMarker) },
  { key: 'Backspace', run: editing(deleteMarkupBackward) },
  { key: 'Tab', run: editing(nest(true)), shift: editing(nest(false)) },
  { key: 'Tab', run: editing(tab), shift: editing(indentLess) },
  { key: 'ArrowDown', run: editing(stepOutOfCode) },
];
export const editingKeys = keymap.of(editingBindings);
