/**
 * A Note's code blocks (spec sections 9 and 12): the code of one as Copy Code block puts it on the
 * clipboard, and which one the pointer is on, for the copy icon the Editor draws over it.
 */
import { syntaxTree } from '@codemirror/language';
import { Facet, type EditorState } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { bodyStart } from './livePreview';

/** A code block: where it starts and ends, and its code. */
export type CodeBlock = { from: number; to: number; code: string };

/**
 * The code block whose lines hold `pos`, a fence line included; null when `pos` is in none. The code
 * comes without the fences and the language name, and without what a list or quote puts before each line.
 */
export function codeBlockAt(state: EditorState, pos: number): CodeBlock | null {
  if (pos < (state.field(bodyStart, false) ?? 0) || pos > state.doc.length) return null;
  const line = state.doc.lineAt(pos);
  let block: SyntaxNode | null = null;
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    enter: (n) => {
      if (n.name !== 'FencedCode' && n.name !== 'CodeBlock') return;
      block = n.node;
      return false;
    },
  });
  if (!block) return null;
  const node: SyntaxNode = block;
  // The parser leaves list indentation and quote marks out of the code's text nodes.
  const texts = node.getChildren('CodeText');
  let code = texts.map((text) => state.sliceDoc(text.from, text.to)).join('');
  if (node.name !== 'FencedCode') return { from: node.from, to: node.to, code };
  // A Note that ends inside a fence left open: its last line break is the file's, not the code's.
  if (node.getChildren('CodeMark').length < 2) code = code.replace(/\n$/, '');
  const indent = fenceIndent(state, node.from, texts);
  if (indent) code = code.replace(new RegExp(`^ {1,${indent}}`, 'gm'), '');
  return { from: node.from, to: node.to, code };
}

/**
 * How many spaces the fence at `fence` is indented by, inside what holds it: as many come off the
 * start of each line of its code, as markdown reads it.
 */
function fenceIndent(state: EditorState, fence: number, texts: readonly SyntaxNode[]) {
  const column = (pos: number) => pos - state.doc.lineAt(pos).from;
  const before = state.sliceDoc(state.doc.lineAt(fence).from, fence);
  const spaces = /[ ]*$/.exec(before)![0].length;
  // On the fence's line: after a list marker the spaces are the list's, and after `>` one of them is the quote's.
  const here =
    spaces === before.length ? spaces : before[before.length - spaces - 1] === '>' ? spaces - 1 : 0;
  // Against the code's lines, which start where the list or quote that holds the block lets them.
  let first: number | undefined;
  for (const text of texts) {
    const skip = /^\n*/.exec(state.sliceDoc(text.from, text.to))![0].length;
    if (skip === text.to - text.from) continue;
    first = column(text.from + skip);
    break;
  }
  return Math.max(0, Math.min(here, first === undefined ? 0 : column(fence) - first, 3));
}

/** The code block under the pointer, for its copy icon: its code, how far its top right corner is from the Editor's, and how tall it is. */
export type PointedCode = { code: string; top: number; right: number; height: number };

/** Told the code block under the pointer each time it changes, moves or grows, and null when the pointer is on none. */
export const onPointedCode = Facet.define<
  (block: PointedCode | null) => void,
  ((block: PointedCode | null) => void) | undefined
>({ combine: (handlers) => handlers[0] });

const samePlace = (a: PointedCode | null, b: PointedCode | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.code === b.code &&
    a.top === b.top &&
    a.right === b.right &&
    a.height === b.height);

/** What marks the copy icon in the page, so the pointer on it counts as on its block. */
const ICON = '[data-copy-code]';

/**
 * Follows the pointer over the Note's code blocks, an embedded Note's too, in the Editor only. It only
 * watches: the icon is the Editor's, drawn over the text, so nothing here changes the Note, its selection or its lines.
 */
export const codeBlockPointer = ViewPlugin.fromClass(
  class {
    /** The block under the pointer: the view that draws it (an embedded Note has its own) and where it starts there. */
    block: { view: EditorView; from: number } | null = null;
    /** Where the pointer is in the window; null while it is off the Note. */
    pointer: { x: number; y: number } | null = null;
    /** The line under the pointer, so a move along it costs nothing. */
    line: Element | null = null;
    /** What the Editor was last told. */
    told: PointedCode | null = null;
    constructor(readonly view: EditorView) {
      view.dom.addEventListener('mousemove', this.moved);
      view.dom.addEventListener('mouseleave', this.left);
      // Scrolling does not bubble, and the Note scrolls in the Pane, not in the view.
      view.dom.ownerDocument.addEventListener('scroll', this.scrolled, true);
    }
    moved = (e: MouseEvent) => {
      this.pointer = { x: e.clientX, y: e.clientY };
      const line = e.target instanceof Element ? e.target.closest('.md-codeblock') : null;
      if (line === this.line) return;
      this.find(line);
      this.tell(this.measure());
    };
    left = (e: MouseEvent) => {
      // Onto the icon is still on the block.
      if (e.relatedTarget instanceof Element && e.relatedTarget.closest(ICON)) return;
      this.clear();
    };
    /** The Note moved under a pointer that did not. */
    scrolled = () => {
      if (this.pointer) this.look();
    };
    clear() {
      this.pointer = this.block = this.line = null;
      this.tell(null);
    }
    /** Takes `line` as the line under the pointer, and its block as the one pointed at. */
    find(line: Element | null) {
      this.line = line;
      const editor = line?.closest<HTMLElement>('.cm-editor');
      const view = editor ? EditorView.findFromDOM(editor) : null;
      const block = view && codeBlockAt(view.state, view.posAtDOM(line!));
      this.block = block ? { view, from: block.from } : null;
    }
    /** Looks again at what is under the pointer, once the page is laid out: the text may have moved or changed. */
    look() {
      this.view.requestMeasure({
        key: this,
        read: () => {
          if (!this.pointer) return null; // it left the Note since this was asked for
          const { x, y } = this.pointer;
          const under = this.view.dom.ownerDocument.elementFromPoint(x, y);
          // On the icon the block is the one it is on, which the text under it need not be.
          if (!under?.closest(ICON))
            this.find(this.view.dom.contains(under) ? under!.closest('.md-codeblock') : null);
          return this.measure();
        },
        write: (block) => this.tell(block),
      });
    }
    measure(): PointedCode | null {
      if (!this.block) return null;
      const { view } = this.block;
      // An embedded Note read again is drawn afresh, and its old view is gone.
      const block = view.dom.isConnected ? codeBlockAt(view.state, this.block.from) : null;
      if (!block) return (this.block = this.line = null);
      const host = this.view.dom.getBoundingClientRect();
      const top = view.lineBlockAt(block.from).top;
      return {
        code: block.code,
        top: top + view.documentTop - host.top,
        right: host.right - view.contentDOM.getBoundingClientRect().right,
        height: view.lineBlockAt(block.to).bottom - top,
      };
    }
    tell(block: PointedCode | null) {
      if (samePlace(block, this.told)) return;
      this.told = block;
      this.view.state.facet(onPointedCode)?.(block);
    }
    update(u: ViewUpdate) {
      // With the pointer on the icon the block is kept by where it starts, so typing above it carries it along.
      if (this.block?.view === this.view) this.block.from = u.changes.mapPos(this.block.from, 1);
      // Typing moves and changes blocks, and the cursor coming or going changes line heights.
      if (this.pointer) this.look();
    }
    destroy() {
      this.view.dom.removeEventListener('mousemove', this.moved);
      this.view.dom.removeEventListener('mouseleave', this.left);
      this.view.dom.ownerDocument.removeEventListener('scroll', this.scrolled, true);
    }
  },
);

/** The pointer moved on the copy icon, which lies outside the Note's text: a scroll then looks at where it is now. */
export function movedOnCopyIcon(view: EditorView, e: { clientX: number; clientY: number }) {
  const plugin = view.plugin(codeBlockPointer);
  if (plugin?.pointer) plugin.pointer = { x: e.clientX, y: e.clientY };
}

/** The pointer left the copy icon for `to`: unless that is the Note's text, it is on no code block now. */
export function leftCopyIcon(view: EditorView, to: EventTarget | null) {
  if (!(to instanceof Node && view.dom.contains(to))) view.plugin(codeBlockPointer)?.clear();
}
