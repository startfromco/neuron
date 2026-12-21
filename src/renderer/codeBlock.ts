/** A Note's code blocks as text: what Copy Code block puts on the clipboard (spec section 11). */
import { syntaxTree } from '@codemirror/language';
import { Facet, type EditorState } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { bodyStart } from './livePreview';

/** A code block: where it starts, and its code. */
export type CodeBlock = { from: number; code: string };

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
  if (node.name !== 'FencedCode') return { from: node.from, code };
  // A Note that ends inside a fence left open: its last line break is the file's, not the code's.
  if (node.getChildren('CodeMark').length < 2) code = code.replace(/\n$/, '');
  const indent = fenceIndent(state, node.from, texts);
  if (indent) code = code.replace(new RegExp(`^ {1,${indent}}`, 'gm'), '');
  return { from: node.from, code };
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

/** The code block under the pointer, for its copy icon: its code, and how far its top right corner is from the Editor's. */
export type Pointed = { code: string; top: number; right: number };

/** Told the code block under the pointer each time it changes or moves, and null when the pointer is on none. */
export const onCodeBlock = Facet.define<
  (block: Pointed | null) => void,
  ((block: Pointed | null) => void) | undefined
>({ combine: (handlers) => handlers[0] });

const same = (a: Pointed | null, b: Pointed | null) =>
  a === b || (!!a && !!b && a.code === b.code && a.top === b.top && a.right === b.right);

/**
 * Follows the pointer over the Note's code blocks, an embedded Note's too, in the Editor only. It only
 * watches: the icon is the Editor's, drawn over the text, so nothing here changes the Note, its selection or its lines.
 */
export const codeBlockPointer = ViewPlugin.fromClass(
  class {
    /** The block under the pointer: the view that draws it (an embedded Note has its own) and where it starts there. */
    at: { view: EditorView; from: number } | null = null;
    /** The line under the pointer, so a move along it costs nothing. */
    line: Element | null = null;
    told: Pointed | null = null;
    constructor(readonly view: EditorView) {
      view.dom.addEventListener('mousemove', this.move);
      view.dom.addEventListener('mouseleave', this.leave);
    }
    move = (e: MouseEvent) => {
      const line = e.target instanceof Element ? e.target.closest('.md-codeblock') : null;
      if (line === this.line) return;
      this.line = line;
      const editor = line?.closest<HTMLElement>('.cm-editor');
      const view = editor ? EditorView.findFromDOM(editor) : null;
      const block = view && codeBlockAt(view.state, view.posAtDOM(line!));
      this.at = block ? { view, from: block.from } : null;
      this.tell(this.measure());
    };
    leave = (e: MouseEvent) => {
      // Onto the icon is still on the block.
      if (e.relatedTarget instanceof Element && e.relatedTarget.closest('[data-copy-code]')) return;
      this.clear();
    };
    clear() {
      this.at = this.line = null;
      this.tell(null);
    }
    measure(): Pointed | null {
      if (!this.at) return null;
      const { view } = this.at;
      // An embedded Note read again is drawn afresh, and its old view is gone.
      const block = view.dom.isConnected ? codeBlockAt(view.state, this.at.from) : null;
      if (!block) return (this.at = this.line = null);
      const host = this.view.dom.getBoundingClientRect();
      return {
        code: block.code,
        top: view.lineBlockAt(block.from).top + view.documentTop - host.top,
        right: host.right - view.contentDOM.getBoundingClientRect().right,
      };
    }
    tell(block: Pointed | null) {
      if (same(block, this.told)) return;
      this.told = block;
      this.view.state.facet(onCodeBlock)?.(block);
    }
    update(u: ViewUpdate) {
      if (!this.at) return;
      // Typing above the block moves it, and the cursor coming or going changes line heights.
      if (this.at.view === this.view) this.at.from = u.changes.mapPos(this.at.from, 1);
      this.view.requestMeasure({
        key: this,
        read: () => this.measure(),
        write: (block) => this.tell(block),
      });
    }
    destroy() {
      this.view.dom.removeEventListener('mousemove', this.move);
      this.view.dom.removeEventListener('mouseleave', this.leave);
    }
  },
);

/** The pointer left the copy icon for `to`: unless that is the Note's text, it is on no code block now. */
export function leftCopyIcon(view: EditorView, to: EventTarget | null) {
  if (!(to instanceof Node && view.dom.contains(to))) view.plugin(codeBlockPointer)?.clear();
}
