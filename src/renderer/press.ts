import {
  EditorSelection,
  EditorState,
  findClusterBreak,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

/** Stretches of lines, each from its first line's number to its last's. */
export type Lines = readonly (readonly [number, number])[];

/** The mouse button went down in the Note's text, while these lines showed their marks. */
export const pressed = StateEffect.define<Lines>();
/** The pointer has moved far enough from where it was pressed to be dragging. */
export const dragging = StateEffect.define<null>();
/** The mouse button is up again. */
export const released = StateEffect.define<null>();

/** How far the pointer moves, in px, before a press is a drag; a hand moves it a little during any click. */
const SLOP = 4;

type Press = {
  lines: Lines;
  /** Whether the press has set the selection yet. */
  placed: boolean;
  dragging: boolean;
};

/**
 * The press under way. Lines show their marks only under the cursor, so the cursor a press places
 * would move the text under the pointer, and CodeMirror reads the pointer again on its next
 * movement: a click would select from the clicked character to whatever slid under it (#193).
 * So the marks stay where they were until the button is up.
 */
const holding = StateField.define<Press | null>({
  create: () => null,
  update(held, tr) {
    for (const e of tr.effects) {
      if (e.is(pressed)) held = { lines: e.value, placed: false, dragging: false };
      else if (e.is(dragging)) held &&= { ...held, dragging: true };
      else if (e.is(released)) held = null;
    }
    if (tr.docChanged) return null; // the lines may have moved
    if (held && !held.placed && tr.isUserEvent('select.pointer')) return { ...held, placed: true };
    return held;
  },
});

/** The lines that show their marks: those the selection touches, or during a press those that did at the press. */
export function markLines(state: EditorState): Lines {
  const held = state.field(holding, false);
  if (held) return held.lines;
  return state.selection.ranges.map((r) => [
    state.doc.lineAt(r.from).number,
    state.doc.lineAt(r.to).number,
  ]);
}

/** Whether a press began or ended between two states, so the marks may show on other lines with the selection as it was. */
export const pressChanged = (a: EditorState, b: EditorState) =>
  a.field(holding, false)?.lines !== b.field(holding, false)?.lines;

/** Once a press has placed the cursor, the pointer moves the selection again only as a drag. */
const steady = EditorState.transactionFilter.of((tr) => {
  const held = tr.startState.field(holding, false);
  return held?.placed && !held.dragging && tr.isUserEvent('select.pointer') ? [] : tr;
});

/**
 * What a double-click (`clicks` 2) or triple-click selects when its first click put the cursor at `at`,
 * on the `assoc` side: the word or run of like characters there, or the line with its line break, as
 * CodeMirror selects them under the pointer.
 */
export function clickRange(state: EditorState, at: number, assoc: number, clicks: number) {
  const line = state.doc.lineAt(at);
  if (clicks !== 2)
    return EditorSelection.range(line.from, Math.min(line.to + 1, state.doc.length));
  if (!line.length) return EditorSelection.cursor(at);
  const kind = state.charCategorizer(at);
  const { text } = line;
  let from = at - line.from;
  let to = from;
  if (from === text.length || (from > 0 && assoc < 0)) from = findClusterBreak(text, from, false);
  else to = findClusterBreak(text, to);
  const here = kind(text.slice(from, to));
  const like = (a: number, b: number) => kind(text.slice(Math.min(a, b), Math.max(a, b))) === here;
  while (from > 0 && like(findClusterBreak(text, from, false), from))
    from = findClusterBreak(text, from, false);
  while (to < text.length && like(to, findClusterBreak(text, to))) to = findClusterBreak(text, to);
  return EditorSelection.range(line.from + from, line.from + to);
}

const sameLines = (a: Lines, b: Lines) => a.join(';') === b.join(';');

const watch = ViewPlugin.fromClass(
  class {
    /** Where the pointer was pressed. */
    from = { x: 0, y: 0 };
    /**
     * The click just made: the lines that showed their marks at its press, where it put the cursor,
     * and the text and selection it left, by which a double-click's second press knows it follows it.
     */
    last: {
      lines: Lines;
      at: number;
      assoc: number;
      doc: Text;
      selection: EditorSelection;
    } | null = null;
    constructor(readonly view: EditorView) {
      // Captured above the text, so it runs before an image or grid that has slid under the pointer takes the press.
      view.dom.addEventListener('mousedown', this.again, true);
    }
    get win() {
      return this.view.dom.ownerDocument.defaultView!;
    }
    /**
     * The second or third press of a double- or triple-click. The first click moved the marks, so
     * other text is under the pointer now: this selects the word or line of the first click instead.
     */
    again = (e: MouseEvent) => {
      const { state } = this.view;
      const { last } = this;
      if (e.button !== 0 || e.detail < 2 || e.shiftKey || !last) return;
      if (last.doc !== state.doc || !last.selection.eq(state.selection)) return;
      if (sameLines(last.lines, markLines(state))) return; // nothing moved: CodeMirror reads the pointer
      e.preventDefault();
      e.stopPropagation();
      this.view.dispatch({
        selection: clickRange(state, last.at, last.assoc, e.detail),
        userEvent: 'select.pointer',
      });
      this.last = { ...last, selection: this.view.state.selection };
      this.view.focus();
    };
    down(e: MouseEvent) {
      const { state } = this.view;
      if (e.button !== 0 || state.readOnly) return;
      this.from = { x: e.clientX, y: e.clientY };
      this.view.dispatch({ effects: pressed.of(markLines(state)) });
      // Captured at the window, so the press is a drag before CodeMirror reads this movement; and on the
      // window as it bubbles, so the marks move only after CodeMirror has read where the button came up.
      this.win.addEventListener('mousemove', this.move, true);
      this.win.addEventListener('mouseup', this.up);
      this.win.addEventListener('dragend', this.up);
    }
    move = (e: MouseEvent) => {
      const held = this.view.state.field(holding, false);
      if (e.buttons === 0 || !held) return this.up(); // the button came up outside the window
      if (held.dragging || Math.hypot(e.clientX - this.from.x, e.clientY - this.from.y) < SLOP)
        return;
      this.view.dispatch({ effects: dragging.of(null) });
    };
    up = () => {
      const { state } = this.view;
      const held = state.field(holding, false);
      this.unwatch();
      const { head, assoc } = state.selection.main;
      this.last = held
        ? { lines: held.lines, at: head, assoc, doc: state.doc, selection: state.selection }
        : null;
      if (held) this.view.dispatch({ effects: released.of(null) });
    };
    unwatch() {
      this.win.removeEventListener('mousemove', this.move, true);
      this.win.removeEventListener('mouseup', this.up);
      this.win.removeEventListener('dragend', this.up);
    }
    destroy() {
      this.unwatch();
      this.view.dom.removeEventListener('mousedown', this.again, true);
    }
  },
  {
    eventObservers: {
      mousedown(e) {
        this.down(e);
      },
    },
  },
);

/** A click leaves the cursor on the character clicked: nothing moves under the pointer while the button is down. */
export const press = [holding, steady, watch];
