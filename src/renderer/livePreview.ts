import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import {
  HighlightStyle,
  LanguageDescription,
  languageDataProp,
  syntaxHighlighting,
  syntaxTree,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import {
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type Range,
  type TransactionSpec,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  keymap,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import type { SyntaxNodeRef, Tree } from '@lezer/common';
import { tags, type Highlighter } from '@lezer/highlight';
import type { MarkdownConfig } from '@lezer/markdown';
import { frontmatterEnd } from '../shared/frontmatter';
import { titleOf } from '../shared/notebook';
import { TAG } from '../shared/search-query';
import { markdownTarget, parseLink, webAddress } from '../shared/links';
import { drawingTarget, todoTarget } from '../shared/resolver';
import { chipOf, isOverdue, nextTurn } from '../shared/due';
import { EMPTY_TODO, openTasks, readTodo, type Task } from '../shared/todo';
import {
  addressOf,
  follow,
  followLink,
  linkContext,
  NO_LINKS,
  ownAddress,
  type Context,
} from './links';
import { markLines, press, pressChanged, type Lines } from './press';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/** `==text==`: Highlight. */
const highlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' };
const highlight: MarkdownConfig = {
  defineNodes: ['Highlight', 'HighlightMark'],
  parseInline: [
    {
      name: 'Highlight',
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        return cx.addDelimiter(
          highlightDelim,
          pos,
          pos + 2,
          !/\s|^$/.test(after),
          !/\s|^$/.test(before),
        );
      },
      after: 'Emphasis',
    },
  ],
};

/** `#tag` in the body (spec section 6): after a space or line start, not only digits. */
const tag: MarkdownConfig = {
  defineNodes: ['Tag'],
  parseInline: [
    {
      name: 'Tag',
      parse(cx, next, pos) {
        if (next !== 35 || !/\s|^$/.test(cx.slice(pos - 1, pos))) return -1;
        const m = TAG.exec(cx.slice(pos + 1, cx.end));
        return m ? cx.addElement(cx.elt('Tag', pos, pos + 1 + m[0].length)) : -1;
      },
    },
  ],
};

/** `[[Title]]`: a Link, and `![[...]]`: an Embed (spec section 6). */
const wikiLink: MarkdownConfig = {
  defineNodes: ['WikiLink', 'Embed'],
  parseInline: [
    {
      name: 'WikiLink',
      parse(cx, next, pos) {
        if (next !== 91 || cx.char(pos + 1) !== 91 || cx.slice(pos - 1, pos) === '!') return -1;
        const end = cx.slice(pos, cx.end).search(/\]\]/);
        const inner = end === -1 ? '' : cx.slice(pos + 2, pos + end);
        if (!inner.trim() || /[[\]\n]/.test(inner)) return -1;
        return cx.addElement(cx.elt('WikiLink', pos, pos + end + 2));
      },
      before: 'Link',
    },
    {
      name: 'Embed',
      parse(cx, next, pos) {
        if (next !== 33 || cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91) return -1;
        const end = cx.slice(pos, cx.end).search(/\]\]/);
        const inner = end === -1 ? '' : cx.slice(pos + 3, pos + end);
        if (!inner.trim() || /[[\]\n]/.test(inner)) return -1;
        return cx.addElement(cx.elt('Embed', pos, pos + end + 2));
      },
      before: 'Image',
    },
  ],
};

/** Read mode: rendered, no marks, no cursor. Kept in each Note's EditorState. */
export const toggleReadMode = StateEffect.define<null>();
export const readMode = StateField.define<boolean>({
  create: () => false,
  update: (on, tr) => tr.effects.reduce((v, e) => (e.is(toggleReadMode) ? !v : v), on),
  provide: (f) => [
    EditorView.editable.from(f, (on) => !on),
    EditorState.readOnly.from(f, (on) => on),
    // Spell checking in Edit mode only; the Peek and embedded Notes are always in Read mode.
    EditorView.contentAttributes.from(f, (on) => ({ spellcheck: on ? 'false' : 'true' })),
  ],
});

/** Where the body starts: past the Frontmatter, or 0 when the Note has none. */
export const bodyStart = StateField.define<number>({
  create: (state) => start(state),
  update: (at, tr) => (tr.docChanged ? start(tr.state) : at),
  provide: (f) => {
    // `preview` hides the block; the cursor skips it, and only the tag row (`filter: false`) edits it.
    const hidden = (state: EditorState) => {
      const at = state.field(f);
      return at ? frontmatter.range(0, state.doc.lineAt(at - 1).to) : undefined;
    };
    return [
      EditorView.atomicRanges.of((view) => {
        const range = hidden(view.state);
        return range ? Decoration.set(range) : Decoration.none;
      }),
      EditorState.changeFilter.of((tr) => {
        const range = hidden(tr.startState);
        if (!range) return true;
        // An insert on the range's edge passes the filter: at 0 it would make the opening fence `-----`.
        if (tr.changes.touchesRange(0)) return false;
        // Through the newline after the closing fence, so typing there cannot lengthen the fence.
        return [range.from, tr.startState.field(f)];
      }),
      EditorState.transactionFilter.of((tr) => {
        const end = tr.startState.doc.length;
        // A Note that ends at its closing fence: what is typed there starts on a new line.
        if (hidden(tr.startState)?.to === end && tr.changes.touchesRange(end))
          return [tr, { changes: { from: end, insert: '\n' }, sequential: true }];
        const at = tr.selection ? tr.state.field(f) : 0;
        if (!tr.selection || tr.selection.ranges.every((r) => r.from >= at)) return tr;
        // Cmd+Up or a click above the first line would put the cursor at 0, in front of the block.
        const ranges = tr.selection.ranges.map((r) =>
          EditorSelection.range(Math.max(r.anchor, at), Math.max(r.head, at)),
        );
        return [
          tr,
          { selection: EditorSelection.create(ranges, tr.selection.mainIndex), sequential: true },
        ];
      }),
    ];
  },
});

const frontmatter = Decoration.replace({ block: true });

function start(state: EditorState) {
  const { doc } = state;
  // Only a Note that opens with `---` pays for the whole text.
  return doc.sliceString(0, 4) === '---\n' ? Math.max(frontmatterEnd(doc.toString()), 0) : 0;
}

class Bullet extends WidgetType {
  name = 'bullet';
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'md-bullet';
    el.textContent = '•';
    return el;
  }
}

class Box extends WidgetType {
  constructor(readonly done: boolean) {
    super();
  }
  get name() {
    return this.done ? 'box done' : 'box';
  }
  eq(other: Box) {
    return other.done === this.done;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = `md-box${this.done ? ' md-box-done' : ''}`;
    el.setAttribute('role', 'checkbox');
    el.setAttribute('aria-checked', String(this.done));
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      tickTask(view, view.posAtDOM(el));
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** An image, the column's width (or `width` px) with a hairline border; a click edits its line. */
class Picture extends WidgetType {
  name = 'image';
  constructor(
    readonly src: string,
    readonly width: number | null,
  ) {
    super();
  }
  eq(other: Picture) {
    return other.src === this.src && other.width === this.width;
  }
  toDOM(view: EditorView) {
    const img = document.createElement('img');
    img.className = 'md-image';
    img.src = this.src;
    img.alt = '';
    if (this.width) img.style.width = `${this.width}px`;
    img.addEventListener('load', () => view.requestMeasure());
    img.addEventListener('mousedown', (e) => {
      if (view.state.readOnly) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(img) } });
      view.focus();
    });
    return img;
  }
  ignoreEvent() {
    return true;
  }
}

/** Where the renderer loads a Notebook file from: main's `neuron-file:` protocol, which serves open Notebooks only. */
export const fileUrl = (root: string, path: string) =>
  `neuron-file://notebook${`${root}/${path}`.split('/').map(encodeURIComponent).join('/')}`;

const EMBED_LINE = /^!\[\[([^[\]\n]+)\]\]$/;
const IMAGE_LINE = /^!\[[^\]\n]*\]\(([^)\s]+)\)$/;

/** The image a line shows, when an image Embed or image link is all it holds; null otherwise. */
function pictureOf(state: EditorState, text: string): Picture | null {
  const { path, resolver, root = '' } = state.field(linkContext, false) ?? NO_LINKS;
  const embed = EMBED_LINE.exec(text);
  const link = IMAGE_LINE.exec(text);
  let file: string | null = null;
  let width: number | null = null;
  if (embed) {
    const { target, shown } = parseLink(embed[1]!);
    file = resolver.file(target, path);
    if (shown && /^\d+$/.test(shown.trim())) width = Number(shown);
  } else if (link) file = markdownTarget(link[1]!, path); // read as written, not searched for
  return file && IMAGE.test(file) ? new Picture(fileUrl(root, file), width) : null;
}

/** The texts of embedded Notes, by path, as last read; the Editor reads them in (`embedsIn`, `setEmbeds`). */
export const setEmbeds = StateEffect.define<ReadonlyMap<string, string>>();
const embeds = StateField.define<ReadonlyMap<string, string>>({
  create: () => new Map(),
  update: (m, tr) =>
    tr.effects.reduce((v, e) => (e.is(setEmbeds) ? new Map([...v, ...e.value]) : v), m),
});

/** A Note shown in place, read-only, behind a thin line, its Title above as a Link; or a "No Note called" line. */
class NoteEmbed extends WidgetType {
  constructor(
    readonly title: string,
    /** The Note's path; null when there is none. */
    readonly path: string | null,
    readonly heading: string | null,
    /** Its text; undefined until read. */
    readonly text: string | undefined,
  ) {
    super();
  }
  get name() {
    return this.path ? 'embed' : 'missing embed';
  }
  eq(other: NoteEmbed) {
    return (
      other.title === this.title &&
      other.path === this.path &&
      other.heading === this.heading &&
      other.text === this.text
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = this.path ? 'md-embed' : 'md-embed md-embed-missing';
    if (!this.path) wrap.textContent = `No Note called “${this.title}”`;
    else {
      const title = wrap.appendChild(document.createElement('div'));
      title.className = 'md-embed-title';
      title.textContent = this.title;
      const context = view.state.field(linkContext, false) ?? NO_LINKS;
      new EditorView({ state: embedState(this.path, this.text ?? '', context), parent: wrap });
      view.requestMeasure();
    }
    // Captured, so the embedded editor never takes the click.
    wrap.addEventListener(
      'mousedown',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.target instanceof Element && e.target.closest('.md-embed-title'))
          view.state.facet(followLink)?.({
            target: this.path!.slice(0, -3),
            heading: this.heading,
          });
        else if (!view.state.readOnly) {
          view.dispatch({ selection: { anchor: view.posAtDOM(wrap) + 3 } });
          view.focus();
        }
      },
      true,
    );
    return wrap;
  }
  destroy(dom: HTMLElement) {
    const inner = dom.querySelector('.cm-editor');
    if (inner) EditorView.findFromDOM(inner as HTMLElement)?.destroy();
  }
  ignoreEvent() {
    return true;
  }
}

/** The small repeat icon of a repeating Task's chip (Lucide "repeat"), as the Task list draws it. */
function repeatIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(NS, 'svg');
  for (const [name, value] of Object.entries({
    viewBox: '0 0 24 24',
    width: '12',
    height: '12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    role: 'img',
    'aria-label': 'repeats',
  }))
    icon.setAttribute(name, value);
  for (const d of [
    'm17 2 4 4-4 4',
    'M3 11v-1a4 4 0 0 1 4-4h14',
    'm7 22-4-4 4-4',
    'M21 13v1a4 4 0 0 1-4 4H3',
  ])
    icon.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', d);
  return icon;
}

/**
 * A Todo shown in place (spec section 27): its Title above as a Link, then its Open tasks, each
 * with its checkbox, Task title and chip, read-only; or a "No Todo called" line. A click anywhere
 * on it opens the Todo.
 */
class TodoEmbed extends WidgetType {
  /** The Open tasks; undefined until the file is read, and none when it cannot be. */
  readonly tasks: readonly Task[] | undefined;
  /** What each one's chip says, and whether it is Overdue; null for a Task with none. */
  readonly chips: readonly ({ words: string; overdue: boolean } | null)[];
  constructor(
    readonly title: string,
    /** The Todo's path; null when there is none. */
    readonly path: string | null,
    /** Its file; undefined until read. */
    readonly text: string | undefined,
    /** The moment the chips are worded from. */
    now: Date,
  ) {
    super();
    this.tasks = text === undefined ? undefined : openTasks(readTodo(text).todo ?? EMPTY_TODO);
    this.chips = (this.tasks ?? []).map(({ due }) =>
      due === undefined ? null : { words: chipOf(due, now), overdue: isOverdue(due, now) },
    );
  }
  get name() {
    return this.path ? 'todo embed' : 'missing todo embed';
  }
  eq(other: TodoEmbed) {
    return (
      other.title === this.title &&
      other.path === this.path &&
      other.text === this.text &&
      other.chips.every(
        (chip, i) =>
          chip?.words === this.chips[i]?.words && chip?.overdue === this.chips[i]?.overdue,
      )
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = this.path ? 'md-embed md-todo-embed' : 'md-embed md-embed-missing';
    if (!this.path) {
      wrap.textContent = `No Todo called “${this.title}”`;
      return wrap;
    }
    const title = wrap.appendChild(document.createElement('div'));
    title.className = 'md-embed-title';
    title.textContent = this.title;
    for (const [i, task] of (this.tasks ?? []).entries()) {
      const row = wrap.appendChild(document.createElement('div'));
      row.className = 'md-todo-task';
      row.appendChild(document.createElement('span')).className = 'md-todo-box';
      const words = row.appendChild(document.createElement('span'));
      words.className = 'md-todo-title';
      words.textContent = task.title;
      const said = this.chips[i];
      if (!said) continue;
      const chip = row.appendChild(document.createElement('span'));
      chip.className = said.overdue ? 'md-todo-chip md-todo-overdue' : 'md-todo-chip';
      chip.textContent = said.words;
      if (task.repeat) chip.appendChild(repeatIcon());
    }
    const path = this.path;
    // Captured, so nothing inside takes the click.
    wrap.addEventListener(
      'mousedown',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.state.facet(followLink)?.({ target: path, heading: null });
      },
      true,
    );
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

/** The Note or Todo Embed a line shows, when `![[Title]]` is all it holds; null otherwise, or when Embeds don't show here. */
function noteEmbedOf(state: EditorState, text: string): NoteEmbed | TodoEmbed | null {
  const texts = state.field(embeds, false);
  const embed = EMBED_LINE.exec(text);
  if (!texts || !embed) return null;
  const { path, resolver } = state.field(linkContext, false) ?? NO_LINKS;
  const { target, heading } = parseLink(embed[1]!);
  if (drawingTarget(target)) return null; // Drawings are not embedded in this version (spec section 26)
  const note = resolver.inNotebook(target, path);
  if (todoTarget(target))
    return new TodoEmbed(
      titleOf(note ?? target),
      note,
      note ? texts.get(note) : undefined,
      new Date(),
    );
  if (!note && (resolver.file(target, path) || /\.pdf$/i.test(target) || IMAGE.test(target)))
    return null;
  const title = note ? titleOf(note) : target;
  return new NoteEmbed(title, note, heading, note ? texts.get(note) : undefined);
}

/** The Notes the drawn Embeds show (only those not yet read, with `unread`), which the Editor reads in. */
export function embedsIn(state: EditorState, unread = false) {
  const out = new Set<string>();
  state.field(preview).between(0, state.doc.length, (_f, _t, d) => {
    const w = d.spec.widget;
    if (
      (w instanceof NoteEmbed || w instanceof TodoEmbed) &&
      w.path &&
      !(unread && w.text !== undefined)
    )
      out.add(w.path);
  });
  return [...out];
}

/** Time passed a moment when a Todo Embed's chips may say something else. */
export const turned = StateEffect.define<null>();

/** The Due dates the drawn Todo Embeds show. */
export function embedDues(state: EditorState) {
  const out: string[] = [];
  state.field(preview).between(0, state.doc.length, (_f, _t, d) => {
    const w = d.spec.widget;
    if (w instanceof TodoEmbed) for (const task of w.tasks ?? []) if (task.due) out.push(task.due);
  });
  return out;
}

/**
 * The chips in Todo Embeds change by themselves as the Task list's do (spec section 27): at midnight,
 * and when a due time arrives. The Mac may have slept past either, so the window coming back to the
 * front counts too.
 */
const turning = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    dues: string[] = [];
    constructor(readonly view: EditorView) {
      window.addEventListener('focus', this.turn);
      this.wait();
    }
    turn = () => {
      if (this.dues.length) this.view.dispatch({ effects: turned.of(null) });
    };
    wait() {
      clearTimeout(this.timer);
      this.dues = embedDues(this.view.state);
      if (!this.dues.length) return;
      const now = new Date();
      this.timer = setTimeout(this.turn, nextTurn(this.dues, now).getTime() - now.getTime());
    }
    update(u: ViewUpdate) {
      const passed = u.transactions.some((tr) => tr.effects.some((e) => e.is(turned)));
      if (passed || u.state.field(preview) !== u.startState.field(preview)) this.wait();
    }
    destroy() {
      clearTimeout(this.timer);
      window.removeEventListener('focus', this.turn);
    }
  },
);

/** The state of an embedded Note: rendered read-only, its own Embeds as plain Links. */
export function embedState(path: string, text: string, context: Context) {
  return EditorState.create({
    doc: text,
    extensions: [
      rendering,
      readMode.init(() => true),
      linkContext.init(() => ({ ...context, path })),
      EditorView.lineWrapping,
      EditorView.theme({
        '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit' },
        '.cm-content, .cm-line': { padding: '0' },
      }),
    ],
  });
}

/** Ticks or unticks the task whose `[ ]` starts at `at`. Does nothing in Read mode. */
export function tickTask(
  view: { state: EditorState; dispatch: (spec: TransactionSpec) => void },
  at: number,
) {
  const { state } = view;
  if (state.readOnly) return false;
  const mark = state.sliceDoc(at, at + 3);
  if (!/^\[[ xX]\]$/.test(mark)) return false;
  view.dispatch({ changes: { from: at + 1, to: at + 2, insert: mark[1] === ' ' ? 'x' : ' ' } });
  return true;
}

type Part = { text: string; cls: string; at: number };
/** One cell of a grid: where its text starts (from the table's start) and what it shows. */
type Cell = { at: number; parts: Part[] };

/** A table off the cursor: a grid whose first row is the header. */
export class TableWidget extends WidgetType {
  name = 'table';
  private key: string;
  constructor(readonly rows: Cell[][]) {
    super();
    this.key = JSON.stringify(rows);
  }
  eq(other: TableWidget) {
    return other.key === this.key;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'md-table';
    const table = wrap.appendChild(document.createElement('table'));
    this.rows.forEach((row, i) => {
      const tr = table.insertRow();
      for (const cell of row) {
        const td = tr.appendChild(document.createElement(i ? 'td' : 'th'));
        for (const p of cell.parts) {
          if (!p.cls) {
            td.append(p.text);
            continue;
          }
          const el = td.appendChild(document.createElement('span'));
          el.className = p.cls;
          el.textContent = p.text;
          el.dataset.at = String(p.at);
        }
      }
    });
    wrap.addEventListener('mousedown', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (e.button !== 0 || !target) return;
      const start = view.posAtDOM(wrap);
      const link = target.closest<HTMLElement>('.md-link');
      if (link && follow(view, start + Number(link.dataset.at))) return e.preventDefault();
      const td = target.closest('td, th');
      if (view.state.readOnly || !(td instanceof HTMLTableCellElement)) return;
      e.preventDefault();
      const tr = td.parentElement as HTMLTableRowElement;
      view.dispatch({ selection: { anchor: start + this.rows[tr.rowIndex]![td.cellIndex]!.at } });
      view.focus();
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

/** A cell's text as the preview shows it: hidden marks dropped, styled spans kept. */
function parts(state: EditorState, from: number, to: number, base: number): Part[] {
  const cuts = new Set([from, to]);
  const decos: { from: number; to: number; deco: Decoration }[] = [];
  inline(state, [{ from, to }], []).between(from, to, (f, t, deco) => {
    if (Math.min(t, to) <= Math.max(f, from)) return;
    decos.push({ from: Math.max(f, from), to: Math.min(t, to), deco });
    cuts.add(Math.max(f, from)).add(Math.min(t, to));
  });
  const at = [...cuts].sort((a, b) => a - b);
  const out: Part[] = [];
  for (let i = 0; i + 1 < at.length; i++) {
    const over = decos.filter((d) => d.from <= at[i]! && d.to >= at[i + 1]!);
    if (over.some((d) => d.deco.point)) continue;
    const cls = over.map((d) => d.deco.spec.class as string).join(' ');
    out.push({ text: state.sliceDoc(at[i], at[i + 1]), cls, at: at[i]! - base });
  }
  return out;
}

/** The rows of a Table node; cells are the stretches between its `|` delimiters. */
function tableRows(state: EditorState, node: SyntaxNodeRef): Cell[][] {
  const rows: Cell[][] = [];
  for (let row = node.node.firstChild; row; row = row.nextSibling) {
    if (row.name !== 'TableHeader' && row.name !== 'TableRow') continue;
    const cells: Cell[] = [];
    let from = row.from;
    let text: { from: number; to: number } | null = null;
    const end = (to: number) => {
      // No cell before a leading `|` or after a trailing one.
      if (to > from || (from !== row.from && to !== row.to)) {
        const space = state.sliceDoc(from, from + 1) === ' ' ? 1 : 0;
        const t = text ?? { from: Math.min(from + space, to), to: Math.min(from + space, to) };
        cells.push({ at: t.from - node.from, parts: parts(state, t.from, t.to, node.from) });
      }
      text = null;
    };
    for (let c = row.firstChild; c; c = c.nextSibling) {
      if (c.name === 'TableCell') text = { from: c.from, to: c.to };
      if (c.name !== 'TableDelimiter') continue;
      end(c.from);
      from = c.to;
    }
    end(row.to);
    rows.push(cells);
  }
  return rows;
}

// Grids by table text, so a keystroke rebuilds only the table it touched. Cells depend on the Link context too.
let grids = { context: undefined as unknown, rows: new Map<string, Cell[][]>() };
function grid(state: EditorState, node: SyntaxNodeRef) {
  const context = state.field(linkContext, false);
  if (grids.context !== context || grids.rows.size > 2000) grids = { context, rows: new Map() };
  const text = state.sliceDoc(node.from, node.to);
  let rows = grids.rows.get(text);
  if (!rows) grids.rows.set(text, (rows = tableRows(state, node)));
  return rows;
}

/** The tables the lines that show their marks touch: they show their pipe text. */
function rawTables(state: EditorState) {
  const tree = syntaxTree(state);
  let out = '';
  for (const [a, b] of activeLines(state))
    tree.iterate({
      from: state.doc.line(a).from,
      to: state.doc.line(b).to,
      enter: (n) => {
        if (n.name === 'Table') out += `${n.from},`;
        if (n.type.is('LeafBlock')) return false;
      },
    });
  return out;
}

/** The setext headings whose underline the selection touches, in Edit mode: they show as text. */
function rawSetext(state: EditorState) {
  const tree = syntaxTree(state);
  let out = '';
  for (const [a, b] of activeLines(state))
    tree.iterate({
      from: state.doc.line(a).from,
      to: state.doc.line(b).to,
      enter: (n) => {
        const under = state.doc.lineAt(n.to).number;
        if (n.name.startsWith('SetextHeading') && under >= a && under <= b) out += `${n.from},`;
        if (n.type.is('LeafBlock')) return false;
      },
    });
  return out;
}

/**
 * Where the cursor lands when a vertical move from `head` to `target` would pass
 * over a grid or a Note Embed: its first line going down, its last line going up. Null otherwise.
 */
export function walkIn(state: EditorState, head: number, target: number): number | null {
  let out: number | null = null;
  const down = target > head;
  state.field(preview).between(Math.min(head, target), Math.max(head, target), (from, to, d) => {
    const w = d.spec.widget;
    if (
      !(w instanceof TableWidget || w instanceof NoteEmbed || w instanceof TodoEmbed) ||
      (out !== null && down)
    )
      return;
    if (down ? from > head && from <= target : to < head && to >= target)
      out = down ? from : state.doc.lineAt(to).from;
  });
  return out;
}

// CodeMirror's own move counts wrapped screen lines; this only stops it jumping a grid or an Embed.
const walk = (forward: boolean) => (view: EditorView) => {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const at = walkIn(view.state, sel.head, view.moveVertically(sel, forward).head);
  if (at === null) return false;
  view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
  return true;
};

/** What a renderer gets for one syntax node. */
export type Render = {
  state: EditorState;
  /** Whether the line at `pos` shows its marks: the cursor is on it, in Edit mode. */
  active: (pos: number) => boolean;
  /** Adds an inline decoration (drawn for the visible ranges only). */
  add: (range: Range<Decoration>) => void;
  /** Hides a mark, or on an active line shows it in the faint grey. */
  mark: (from: number, to: number) => void;
  /** Adds a decoration that changes line heights: a line class or a block widget. */
  block: (range: Range<Decoration>) => void;
  /** Puts `cls` on every line from..to. */
  lines: (from: number, to: number, cls: string) => void;
};

/** Underlines `from..to`, dashed and muted when `target` is a Broken link. */
function link(r: Render, from: number, to: number, target: string) {
  const { path, resolver } = r.state.field(linkContext, false) ?? NO_LINKS;
  const broken = !resolver.link(target, path);
  if (to > from) r.add(span(broken ? 'md-link md-link-broken' : 'md-link').range(from, to));
}

const hidden = Decoration.replace({});
const faint = Decoration.mark({ class: 'md-mark' });
const span = (cls: string) => Decoration.mark({ class: cls });

/**
 * One renderer per markdown node name. Tables, Links, images and Embeds (later
 * tickets) add theirs here. Anything that changes line heights goes through
 * `block`/`lines`, which feed the `preview` state field; the rest through `add`/`mark`.
 * Renderers run twice: once for the whole Note's block-level nodes (inside a
 * `LeafBlock` such as a Paragraph only for `add`/`mark`), once for the visible ranges.
 */
export const renderers: Record<string, (node: SyntaxNodeRef, r: Render) => void> = {
  HeaderMark(node, r) {
    const spaced = r.state.sliceDoc(node.to, node.to + 1) === ' ';
    if (node.node.parent?.name.startsWith('ATX')) r.mark(node.from, node.to + (spaced ? 1 : 0));
    else r.mark(node.from, node.to);
  },
  ATXHeading1: (n, r) => r.lines(n.from, n.from, 'md-h1'),
  ATXHeading2: (n, r) => r.lines(n.from, n.from, 'md-h2'),
  ATXHeading3: (n, r) => r.lines(n.from, n.from, 'md-h3'),
  ATXHeading4: (n, r) => r.lines(n.from, n.from, 'md-h3'),
  ATXHeading5: (n, r) => r.lines(n.from, n.from, 'md-h3'),
  ATXHeading6: (n, r) => r.lines(n.from, n.from, 'md-h3'),
  // Not while the cursor is on the underline: a `-` typed to start a list would make the line above a heading.
  SetextHeading1: (n, r) => r.active(n.to) || r.lines(n.from, n.from, 'md-h1'),
  SetextHeading2: (n, r) => r.active(n.to) || r.lines(n.from, n.from, 'md-h2'),
  EmphasisMark: (n, r) => r.mark(n.from, n.to),
  StrikethroughMark: (n, r) => r.mark(n.from, n.to),
  HighlightMark: (n, r) => r.mark(n.from, n.to),
  CodeMark: (n, r) => r.mark(n.from, n.to),
  CodeInfo: (n, r) => r.mark(n.from, n.to),
  QuoteMark(n, r) {
    r.mark(n.from, n.to + (r.state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0));
  },
  Emphasis: (n, r) => r.add(span('md-em').range(n.from, n.to)),
  StrongEmphasis: (n, r) => r.add(span('md-strong').range(n.from, n.to)),
  Strikethrough: (n, r) => r.add(span('md-strike').range(n.from, n.to)),
  Highlight: (n, r) => r.add(span('md-highlight').range(n.from, n.to)),
  InlineCode: (n, r) => r.add(span('md-code').range(n.from, n.to)),
  Tag: (n, r) => r.add(span('md-tag').range(n.from, n.to)),
  WikiLink(n, r) {
    const inner = r.state.sliceDoc(n.from + 2, n.to - 2);
    const bar = inner.indexOf('|');
    const text = n.from + 2 + (bar === -1 ? 0 : bar + 1);
    // A Link to a Drawing or a Todo shows its Title: the extension hides with the brackets.
    const extension = bar === -1 ? (/\.(excalidraw|todo)$/i.exec(inner)?.[0].length ?? 0) : 0;
    r.mark(n.from, text);
    link(r, text, n.to - 2 - extension, parseLink(inner).target);
    r.mark(n.to - 2 - extension, n.to);
  },
  Link(n, r) {
    const url = addressOf(n.node);
    const marks = n.node.getChildren('LinkMark');
    const from = r.state.field(linkContext, false)?.path ?? '';
    const target = url && markdownTarget(r.state.sliceDoc(url.from, url.to), from);
    const web = url && webAddress(r.state.sliceDoc(url.from, url.to));
    if (!web && (!target || !/\.md$/i.test(r.state.sliceDoc(url.from, url.to)))) return;
    if (marks.length < 2) return;
    r.mark(n.from, marks[0]!.to);
    if (web) r.add(span('md-link').range(marks[0]!.to, marks[1]!.from));
    else link(r, marks[0]!.to, marks[1]!.from, target!);
    r.mark(marks[1]!.from, n.to);
  },
  // A web address written on its own or as `<address>`. Code holds no URL nodes, so one there stays plain text.
  URL(n, r) {
    const own = ownAddress(r.state.sliceDoc(n.from, n.to), n.node);
    if (own) r.add(span('md-link').range(n.from, own.to));
  },
  Autolink(n, r) {
    const url = n.node.getChild('URL');
    if (!url || !ownAddress(r.state.sliceDoc(url.from, url.to), url)) return;
    r.mark(n.from, url.from);
    r.mark(url.to, n.to);
  },
  Paragraph(n, r) {
    // shortcut: only an image alone on its line shows; one beside text stays text. Inline images if asked.
    for (let pos = n.from; pos <= n.to;) {
      const line = r.state.doc.lineAt(pos);
      if (line.text.startsWith('![') && !r.active(line.from)) {
        const picture = pictureOf(r.state, line.text.trim());
        const widget = picture ?? noteEmbedOf(r.state, line.text.trim());
        if (widget) r.block(Decoration.replace({ widget, block: true }).range(line.from, line.to));
      }
      pos = line.to + 1;
    }
  },
  Embed(n, r) {
    const { target } = parseLink(r.state.sliceDoc(n.from + 3, n.to - 2));
    const { path, resolver } = r.state.field(linkContext, false) ?? NO_LINKS;
    // Images are blocks (Paragraph); a PDF is a Link to its file; inside an embedded Note, a Note Embed is a Link.
    const file = resolver.file(target, path);
    if (file ? !/\.pdf$/i.test(file) : /\.pdf$/i.test(target) || IMAGE.test(target)) return;
    if (!file && r.state.field(embeds, false)) return; // a Note Embed beside text stays text
    const bar = r.state.sliceDoc(n.from, n.to).indexOf('|');
    const end = bar === -1 ? n.to - 2 : n.from + bar;
    r.mark(n.from, n.from + 3);
    if (file) r.add(span('md-link').range(n.from + 3, end));
    else link(r, n.from + 3, end, target);
    r.mark(end, n.to);
  },
  Blockquote: (n, r) => r.lines(n.from, n.to, 'md-quote'),
  Table(n, r) {
    if (r.block === none) return; // the grid is built once, in the line-height pass
    const { doc } = r.state;
    // shortcut: a table inside a list or quote stays pipe text; render it there if people ask.
    let raw = doc.lineAt(n.from).from !== n.from;
    for (let k = doc.lineAt(n.from).number; k <= doc.lineAt(n.to).number && !raw; k++)
      raw = r.active(doc.line(k).from);
    if (raw) return r.lines(n.from, n.to, 'md-table-raw');
    const widget = new TableWidget(grid(r.state, n));
    r.block(Decoration.replace({ widget, block: true }).range(n.from, n.to));
  },
  FencedCode: (n, r) => r.lines(n.from, n.to, 'md-codeblock'),
  CodeBlock: (n, r) => r.lines(n.from, n.to, 'md-codeblock'),
  HorizontalRule(n, r) {
    r.lines(n.from, n.from, 'md-hr');
    r.mark(n.from, n.to);
  },
  ListMark(n, r) {
    if (r.active(n.from) || n.node.parent?.parent?.name !== 'BulletList') return;
    const to = n.to + (r.state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0);
    const task = n.node.nextSibling?.name === 'Task';
    r.add((task ? hidden : Decoration.replace({ widget: new Bullet() })).range(n.from, to));
  },
  TaskMarker(n, r) {
    if (r.active(n.from)) return r.add(faint.range(n.from, n.to));
    const done = r.state.sliceDoc(n.from + 1, n.from + 2) !== ' ';
    const to = n.to + (r.state.sliceDoc(n.to, n.to + 1) === ' ' ? 1 : 0);
    r.add(Decoration.replace({ widget: new Box(done) }).range(n.from, to));
    if (done && to < n.node.parent!.to) r.add(span('md-done').range(to, n.node.parent!.to));
  },
};

/** The lines that show their marks, in Edit mode: those the selection touches, held still while the mouse button is down. */
function activeLines(state: EditorState): Lines {
  return state.field(readMode) ? [] : markLines(state);
}

const none = () => {};

function run(
  state: EditorState,
  r: Render,
  ranges: readonly { from: number; to: number }[],
  blocks: boolean,
  tree: Tree,
) {
  const body = state.field(bodyStart);
  for (const { from, to } of ranges)
    tree.iterate({
      from: Math.max(from, body),
      to,
      enter: (node) => {
        renderers[node.name]?.(node, r);
        if (blocks && node.type.is('LeafBlock')) return false;
      },
    });
}

/** The decorations that change line heights, for the whole Note. */
function blocks(state: EditorState, tree = syntaxTree(state)): DecorationSet {
  const out: Range<Decoration>[] = [];
  const block = (range: Range<Decoration>) => out.push(range);
  const body = state.field(bodyStart);
  if (body) block(frontmatter.range(0, state.doc.lineAt(body - 1).to));
  const spans = activeLines(state);
  run(
    state,
    {
      state,
      active: (pos) => {
        const n = state.doc.lineAt(pos).number;
        return spans.some(([a, b]) => n >= a && n <= b);
      },
      add: none,
      mark: none,
      block,
      lines: (from, to, cls) => {
        const deco = Decoration.line({ class: cls });
        for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++)
          out.push(deco.range(state.doc.line(n).from));
      },
    },
    [{ from: 0, to: state.doc.length }],
    true,
    tree,
  );
  return Decoration.set(out, true);
}

/** The inline decorations: marks hidden or faint, styled spans, inline widgets. */
export function inline(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  spans = activeLines(state),
  tree = syntaxTree(state),
) {
  const out: Range<Decoration>[] = [];
  const active = (pos: number) => {
    const n = state.doc.lineAt(pos).number;
    return spans.some(([a, b]) => n >= a && n <= b);
  };
  run(
    state,
    {
      state,
      active,
      add: (range) => out.push(range),
      mark: (from, to) => {
        if (to > from) out.push((active(from) ? faint : hidden).range(from, to));
      },
      block: none,
      lines: none,
    },
    ranges,
    false,
    tree,
  );
  return Decoration.set(out, true);
}

/**
 * What Read mode leaves out of the text: the Frontmatter, hidden marks, and text a widget replaces.
 * `tree` is a parse of the Note that went further than the state's own.
 */
export function hiddenRanges(state: EditorState, tree = syntaxTree(state)) {
  const out = [{ from: 0, to: state.field(bodyStart) }];
  const drawn = tree === syntaxTree(state) ? state.field(preview) : blocks(state, tree);
  drawn.between(0, state.doc.length, (from, to, d) => {
    // A grid shows its cells' text, so Search in Note still finds it.
    if (d.spec.widget && !(d.spec.widget instanceof TableWidget)) out.push({ from, to });
  });
  inline(state, [{ from: 0, to: state.doc.length }], [], tree).between(
    0,
    state.doc.length,
    (from, to, d) => {
      if (d.point) out.push({ from, to });
    },
  );
  return out;
}

/** The active lines that may hold an image, as a key: when it changes, images show or hide. */
function activePictures(state: EditorState) {
  let key = '';
  for (const [a, b] of activeLines(state))
    for (let n = a; n <= b; n++) if (state.doc.line(n).text.startsWith('![')) key += `${n},`;
  return key;
}

/** Line heights come from a state field so CodeMirror can measure them before drawing. */
export const preview = StateField.define<DecorationSet>({
  create: blocks,
  update: (decos, tr) =>
    tr.docChanged ||
    syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
    tr.state.field(linkContext, false) !== tr.startState.field(linkContext, false) ||
    tr.state.field(embeds, false) !== tr.startState.field(embeds, false) ||
    tr.effects.some((e) => e.is(turned)) ||
    activePictures(tr.state) !== activePictures(tr.startState) ||
    rawTables(tr.state) !== rawTables(tr.startState) ||
    rawSetext(tr.state) !== rawSetext(tr.startState)
      ? blocks(tr.state)
      : decos,
  provide: (f) => EditorView.decorations.from(f),
});

const marks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inline(view.state, view.visibleRanges);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        pressChanged(u.state, u.startState) ||
        u.transactions.some((tr) => tr.effects.some((e) => e.is(toggleReadMode))) ||
        u.state.field(linkContext, false) !== u.startState.field(linkContext, false) ||
        syntaxTree(u.state) !== syntaxTree(u.startState)
      )
        this.decorations = inline(u.state, u.view.visibleRanges);
    }
  },
  { decorations: (p) => p.decorations },
);

/** Each list item line in `ranges`: where the line starts and where its text starts, past the marker. */
export function itemLines(state: EditorState, ranges: readonly { from: number; to: number }[]) {
  const out = new Map<number, number>();
  for (const { from, to } of ranges)
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        // shortcut: lists inside quotes don't hang (the quote's own padding); add them if asked.
        if (n.name === 'Blockquote' || n.type.is('LeafBlock')) return false;
        if (n.name !== 'ListItem') return;
        const line = state.doc.lineAt(n.from);
        // An indented item's node starts at its parent's text column, so the marker is matched from the line start.
        const mark = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/.exec(line.text);
        if (
          mark &&
          mark[0].length < line.text.length &&
          !line.text.slice(0, n.from - line.from).trim()
        )
          out.set(line.from, line.from + mark[0].length);
      },
    });
  return out;
}

const hung = StateEffect.define<DecorationSet>();
const tab = Decoration.mark({ class: 'md-tab' });

/** Where each hanging line starts and how far it hangs: equal keys draw the same. */
const keyOf = (set: DecorationSet) => {
  let key = '';
  for (let c = set.iter(); c.value; c.next())
    key += `${c.from}:${c.value.spec.attributes?.style ?? 'tab'},`;
  return key;
};

/**
 * A wrapped list item's later rows start under its text, not under its marker. The marker's
 * drawn width (bullet, box, number, raw on the cursor's line) is measured, then set as the line's
 * padding with a matching negative text-indent.
 */
const hangingIndent = ViewPlugin.fromClass(
  class {
    decorations = Decoration.none;
    gone = false;
    constructor(readonly view: EditorView) {
      this.measure();
    }
    update(u: ViewUpdate) {
      for (const tr of u.transactions)
        for (const e of tr.effects) if (e.is(hung)) return void (this.decorations = e.value);
      this.decorations = this.decorations.map(u.changes);
      this.measure();
    }
    measure() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const left =
            view.contentDOM.getBoundingClientRect().left +
            parseFloat(getComputedStyle(view.contentDOM).paddingLeft);
          const out: Range<Decoration>[] = [];
          for (const [line, start] of itemLines(view.state, view.visibleRanges)) {
            const x = Math.round(((view.coordsAtPos(start, 1)?.left ?? left) - left) * 2) / 2;
            if (x <= 0) continue;
            const indent = /^[ \t]*/.exec(view.state.sliceDoc(line, start))![0];
            if (/ \t/.test(indent)) continue; // shortcut: a space before a tab would shift the tab stop; hang it if asked
            const style = `padding-left: ${x}px; text-indent: -${x}px`;
            out.push(Decoration.line({ class: 'md-hang', attributes: { style } }).range(line));
            // A tab reaches the next tab stop from where its row starts, which text-indent moves; in its own box it keeps its width.
            for (let i = indent.indexOf('\t'); i >= 0; i = indent.indexOf('\t', i + 1))
              out.push(tab.range(line + i, line + i + 1));
          }
          return Decoration.set(out, true);
        },
        write: (set, view) => {
          if (keyOf(set) === keyOf(this.decorations)) return;
          // A view can't dispatch while it draws; a microtask still lands before the frame paints.
          queueMicrotask(() => !this.gone && view.dispatch({ effects: hung.of(set) }));
        },
      });
    }
    destroy() {
      this.gone = true;
    }
  },
  { decorations: (p) => p.decorations },
);

const mono = 'var(--monospace-font, ui-monospace), SFMono-Regular, Menlo, monospace';

/**
 * Code in fenced blocks: weight and italics in every Theme, and each kind of token in its code
 * role's colour where the Theme sets one, in greys where it does not (spec: Monochrome). A `--tok`
 * variable holds a code role's colour inside a code block only (see `.md-codeblock`), so HTML
 * written in a Note's own text is never coloured; an unset one leaves the colour inherited.
 */
const codeStyle = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--tok-keyword)', fontWeight: '650' },
  { tag: tags.tagName, color: 'var(--tok-keyword)' },
  { tag: tags.comment, color: 'var(--tok-comment, var(--text-muted))', fontStyle: 'italic' },
  { tag: [tags.string, tags.regexp], color: 'var(--tok-string, var(--text-muted))' },
  { tag: [tags.number, tags.bool, tags.atom], color: 'var(--tok-number, var(--text-muted))' },
  { tag: [tags.constant(tags.name), tags.attributeName], color: 'var(--tok-number)' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: 'var(--tok-function)',
  },
  { tag: [tags.typeName, tags.className], color: 'var(--tok-type)' },
]);
/**
 * The language a fence names: by its name or an alias (`python`, `ts`), or else as a file
 * extension (`py`, `rs`, `kt`), which a language's names leave out.
 */
export const codeLanguage = (info: string) =>
  LanguageDescription.matchLanguageName(languages, info, true) ??
  LanguageDescription.matchFilename(languages, `x.${info}`);
/** Skips markdown's own tree, so its HTML comments and link titles stay plain text. */
export const codeHighlighter: Highlighter = {
  style: codeStyle.style,
  scope: (type) => type.prop(languageDataProp) !== markdownLanguage.data,
};
const codeHighlight = [
  EditorView.styleModule.of(codeStyle.module!),
  syntaxHighlighting(codeHighlighter),
];

const noteMarkdown = markdown({
  base: markdownLanguage,
  codeLanguages: codeLanguage,
  extensions: [highlight, tag, wikiLink],
  addKeymap: false,
  completeHTMLTags: false,
  pasteURLAsLink: false,
});
/** Reads text as a Note's is read. */
export const noteParser = noteMarkdown.language.parser;

/** Everything that draws a Note; an embedded Note gets only this. */
const rendering = [
  codeHighlight,
  noteMarkdown,
  readMode,
  bodyStart,
  preview,
  marks,
  hangingIndent,
  keymap.of([
    { key: 'ArrowDown', run: walk(true) },
    { key: 'ArrowUp', run: walk(false) },
  ]),
  EditorView.theme({
    '.md-mark': { color: 'var(--text-faint)', fontWeight: '400', fontStyle: 'normal' },
    '.md-h1, .md-h2, .md-h3': { fontWeight: '650', lineHeight: '1.3', paddingTop: '.5em' },
    '.md-h1': { fontSize: '1.5em' },
    '.md-h2': { fontSize: '1.22em' },
    '.md-strong': { fontWeight: '650' },
    '.md-em': { fontStyle: 'italic' },
    '.md-strike': { textDecoration: 'line-through' },
    '.md-highlight': { background: 'var(--selection)', borderRadius: '2px' },
    '.md-code': {
      fontFamily: mono,
      fontSize: '.88em',
      background: 'var(--code-background)',
      borderRadius: '4px',
      padding: '.1em .35em',
    },
    '.md-codeblock': {
      fontFamily: mono,
      fontSize: '.88em',
      background: 'var(--code-background)',
      padding: '0 14px !important',
      '--tok-keyword': 'var(--code-keyword)',
      '--tok-string': 'var(--code-string)',
      '--tok-number': 'var(--code-number)',
      '--tok-function': 'var(--code-function)',
      '--tok-type': 'var(--code-type)',
      '--tok-comment': 'var(--code-comment)',
    },
    '.md-quote': {
      borderLeft: '2px solid var(--field-border, var(--text-faint))',
      paddingLeft: '14px !important',
      color: 'var(--text-muted)',
      fontStyle: 'italic',
    },
    '.md-hr': { borderBottom: '1px solid var(--note-border)', lineHeight: '.8' },
    '.md-tag': { color: 'var(--text-muted)' },
    '.md-tab': { display: 'inline-block' },
    '.md-hang *': { textIndent: '0' }, // inline-blocks (bullet, box) would hang their own text
    '.md-bullet': { color: 'var(--text-muted)', display: 'inline-block', width: '1.2em' },
    '.md-box': {
      display: 'inline-block',
      width: '.85em',
      height: '.85em',
      marginRight: '.45em',
      verticalAlign: '-.1em',
      border: '1.5px solid var(--field-border, var(--text-muted))',
      borderRadius: '3px',
      cursor: 'default',
    },
    '.md-box-done': { background: 'var(--field-border, var(--text-muted))' },
    '.md-image': {
      display: 'block',
      boxSizing: 'border-box', // the edge counts in the width, or the column cuts off its right side
      width: '100%',
      maxWidth: '100%',
      border: '1px solid var(--note-border)',
      margin: '.3em 0',
    },
    // Words stay whole (the editor's wrapping breaks anywhere); a grid wider than the column scrolls.
    '.md-table': {
      overflowX: 'auto',
      contain: 'inline-size', // its width never widens the editor
      padding: '.3em 0',
      whiteSpace: 'normal',
      overflowWrap: 'normal',
      wordBreak: 'normal',
    },
    '.md-table table': { borderCollapse: 'collapse', width: '100%', fontSize: '.94em' },
    '.md-table th, .md-table td': {
      textAlign: 'left',
      padding: '6px 10px',
      borderBottom: '1px solid var(--note-border)',
      minWidth: '40px',
      cursor: 'text',
    },
    '.md-table th': {
      fontWeight: '650',
      borderBottomColor: 'var(--field-border, var(--text-faint))',
    },
    '.md-table-raw': { fontFamily: mono, fontSize: '.88em', color: 'var(--text-muted)' },
    '.md-done': { color: 'var(--text-muted)', textDecoration: 'line-through' },
    '.md-embed': {
      borderLeft: '2px solid var(--note-border)',
      padding: '2px 0 2px 14px',
      margin: '.3em 0',
    },
    '.md-embed-title': {
      fontSize: '12px',
      color: 'var(--text-muted)',
      textDecoration: 'underline',
      textUnderlineOffset: '3px',
      cursor: 'pointer',
    },
    '.md-embed-missing': { borderLeftStyle: 'dashed', color: 'var(--text-muted)' },
    // A Todo Embed opens its Todo wherever it is clicked.
    '.md-todo-embed': { cursor: 'pointer' },
    '.md-todo-task': { display: 'flex', alignItems: 'baseline', gap: '10px', padding: '2px 0' },
    '.md-todo-box': {
      flex: 'none',
      // Beside the first line of a title that wraps, as in the Task list.
      alignSelf: 'flex-start',
      marginTop: 'calc((1lh - .85em) / 2)',
      boxSizing: 'border-box',
      width: '.85em',
      height: '.85em',
      border: '1.5px solid var(--field-border, var(--text-muted))',
      borderRadius: '3px',
    },
    '.md-todo-title': { minWidth: '0', overflowWrap: 'anywhere' },
    '.md-todo-chip': {
      flex: 'none',
      // Mid-line by the Note's own size and line height, the chip's being its own.
      alignSelf: 'flex-start',
      marginTop: 'calc((1.65 * var(--text-size) - 22px) / 2)',
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      boxSizing: 'border-box',
      height: '22px',
      padding: '0 8px',
      borderRadius: '6px',
      background: 'var(--chip-background, var(--selection))',
      color: 'var(--text-muted)',
      fontFamily: 'var(--font-ui)',
      fontVariantNumeric: 'tabular-nums',
      fontSize: '12px',
      lineHeight: '1',
    },
    '.md-todo-overdue': { color: 'var(--error)', fontWeight: '600' },
  }),
];

export const livePreview = [rendering, embeds, turning, press];

/** How a Note's text is set, in the Editor and in the Peek: wrapped, at the Note's line height, with no padding or focus outline. */
export const noteTextStyle = [
  EditorView.lineWrapping,
  EditorView.theme({
    '&.cm-focused': { outline: 'none' },
    // Text wraps, so nothing scrolls sideways: a caret or trailing space at a line's end can't flash a scrollbar.
    '.cm-scroller': {
      fontFamily: 'inherit',
      lineHeight: '1.65',
      overflowX: 'clip',
      overflowY: 'visible',
    },
    '.cm-content': { padding: '0', caretColor: 'var(--accent)' },
    '.cm-line': { padding: '0' },
  }),
];
