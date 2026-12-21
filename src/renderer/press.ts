import {
  EditorSelection,
  EditorState,
  findClusterBreak,
  StateEffect,
  StateField,
  type SelectionRange,
  type Text,
} from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

/** Stretches of lines, each from its first line's number to its last's. */
export type Lines = readonly (readonly [number, number])[];

/** The mouse button went down in the Note's text, while these lines showed their marks. */
export const pressed = StateEffect.define<Lines>();
/** The mouse button is up again. */
export const released = StateEffect.define<null>();

/** How far the pointer moves, in px, before a press is a drag; a hand moves it a little during any click. */
const SLOP = 4;

/**
 * The press under way. Lines show their marks only under the cursor, so the cursor a press places
 * would move the text under the pointer, and CodeMirror reads the pointer again on its next
 * movement: a click would select from the clicked character to whatever slid under it (#193).
 * So the marks stay where they were, on these lines, until the button is up.
 */
const hold = StateField.define<Lines | null>({
  create: () => null,
  update(held, tr) {
    for (const e of tr.effects) {
      if (e.is(pressed)) held = e.value;
      else if (e.is(released)) held = null;
    }
    return tr.docChanged ? null : held; // the lines may have moved
  },
});

/** The lines that show their marks: those the selection touches, or during a press those that did at the press. */
export function markLines(state: EditorState): Lines {
  const held = state.field(hold, false);
  if (held) return held;
  return state.selection.ranges.map((r) => [
    state.doc.lineAt(r.from).number,
    state.doc.lineAt(r.to).number,
  ]);
}

/** Whether a press began or ended between two states, so the marks may show on other lines with the selection as it was. */
export const pressChanged = (a: EditorState, b: EditorState) =>
  a.field(hold, false) !== b.field(hold, false);

/** What a double-click selects, or a triple-click. */
type Unit = 'word' | 'line';
/** A double- or triple-click under way: what it selected, and the selection it extends if Shift was held. */
type Multi = { unit: Unit; first: SelectionRange; extended?: SelectionRange };

/**
 * What a double- or triple-click selects when its first click put the cursor at `at`, on the `assoc`
 * side: the word or run of like characters there, or the line with its line break, as CodeMirror
 * selects them under the pointer.
 */
export function clickRange(state: EditorState, at: number, assoc: number, unit: Unit) {
  const line = state.doc.lineAt(at);
  if (unit === 'line')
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

/**
 * What a drag selects after a double- or triple-click selected `first`: from it through the word or
 * line at `at`, its head on the pointer's side. With Shift held at the press, `extended` is the
 * selection it extends, whose anchor stays.
 */
export function dragRange(
  state: EditorState,
  { unit, first, extended }: Multi,
  at: number,
): SelectionRange {
  const there = clickRange(state, at, 1, unit);
  if (extended) return extended.extend(there.from, there.to);
  return there.from < first.from
    ? EditorSelection.range(first.to, there.from)
    : EditorSelection.range(first.from, Math.max(first.to, there.to));
}

const sameLines = (a: Lines, b: Lines) => a.join(';') === b.join(';');

const mouse = ViewPlugin.fromClass(
  class {
    /** Where in the window the pointer was pressed. */
    origin = { x: 0, y: 0 };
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
    /** The double- or triple-click this selects for itself, press under way, to drag on from. */
    multi: Multi | null = null;
    /** Whether the pointer has moved far enough from `origin` to be dragging. */
    dragging = false;
    gone = false;
    constructor(readonly view: EditorView) {
      // Captured above the text, so it runs before an image or grid that has slid under the pointer takes the press.
      view.dom.addEventListener('mousedown', this.laterPress, true);
      // A Note put away during a press (a followed Link) comes back with it: no button is down now.
      // A view can't dispatch while it draws; a microtask still lands before the frame paints.
      if (view.state.field(hold, false))
        queueMicrotask(() => !this.gone && view.dispatch({ effects: released.of(null) }));
    }
    get win() {
      return this.view.dom.ownerDocument.defaultView!;
    }
    /**
     * The second or third press of a double- or triple-click. When the first click moved the marks,
     * other text is under the pointer now: this selects the word or line of the first click instead.
     */
    laterPress = (e: MouseEvent) => {
      const { state } = this.view;
      if (e.button !== 0) return;
      // A first press: `last` is this click's once it is up, and only if it was a press on the text.
      if (e.detail < 2) return void (this.last = null);
      const { last } = this;
      if (!last || state.readOnly) return;
      if (last.doc !== state.doc || !last.selection.eq(state.selection)) return;
      if (sameLines(last.lines, markLines(state))) return; // nothing moved: CodeMirror reads the pointer
      e.preventDefault();
      e.stopPropagation();
      const unit = e.detail === 2 ? 'word' : 'line';
      const first = clickRange(state, last.at, last.assoc, unit);
      const { main } = state.selection;
      this.multi = { unit, first, extended: e.shiftKey ? main : undefined };
      this.press(e);
      this.view.dispatch({
        selection: e.shiftKey ? main.extend(first.from, first.to) : first,
        userEvent: 'select.pointer',
      });
      this.view.focus();
    };
    /** A press on the text: holds the marks until the button is up. */
    press(e: MouseEvent) {
      const { state } = this.view;
      if (e.button !== 0 || state.readOnly) return;
      this.origin = { x: e.clientX, y: e.clientY };
      this.dragging = false;
      this.view.dispatch({ effects: pressed.of(markLines(state)) });
      // Captured at the window, so CodeMirror never reads a movement too small to be a drag; and on the
      // window as it bubbles, so the marks move only after CodeMirror has read where the button came up.
      this.win.addEventListener('mousemove', this.move, true);
      this.win.addEventListener('mouseup', this.up);
      this.win.addEventListener('dragend', this.up);
    }
    move = (e: MouseEvent) => {
      const { view, origin, multi } = this;
      if (e.buttons === 0 || !view.state.field(hold, false)) return this.up(); // the button came up outside the window
      this.dragging ||= Math.hypot(e.clientX - origin.x, e.clientY - origin.y) >= SLOP;
      if (!this.dragging) return e.stopPropagation();
      if (!multi) return;
      const at = view.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      view.dispatch({
        selection: dragRange(view.state, multi, at),
        userEvent: 'select.pointer',
      });
    };
    up = (e?: MouseEvent) => {
      if (e?.type === 'mouseup' && e.button !== 0) return; // another button; this one is still down
      const { state } = this.view;
      const held = state.field(hold, false);
      const { head, assoc } = state.selection.main;
      this.unwatch();
      if (!held) this.last = null;
      // A later press of the same click: the word and line are still those of its first press.
      else if (this.multi && this.last) this.last = { ...this.last, selection: state.selection };
      else
        this.last = {
          lines: held,
          at: head,
          assoc,
          doc: state.doc,
          selection: state.selection,
        };
      this.multi = null;
      if (held) this.view.dispatch({ effects: released.of(null) });
    };
    unwatch() {
      this.win.removeEventListener('mousemove', this.move, true);
      this.win.removeEventListener('mouseup', this.up);
      this.win.removeEventListener('dragend', this.up);
    }
    destroy() {
      this.gone = true;
      this.unwatch();
      this.view.dom.removeEventListener('mousedown', this.laterPress, true);
    }
  },
  {
    eventObservers: {
      mousedown(e) {
        this.press(e);
      },
    },
  },
);

/** A click leaves the cursor on the character clicked: nothing moves under the pointer while the button is down. */
export const press = [hold, mouse];
