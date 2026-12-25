import {
  autocompletion,
  startCompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import {
  EditorState,
  Facet,
  Prec,
  StateEffect,
  StateField,
  type TransactionSpec,
} from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { linkText, markdownTarget, parseLink, webAddress } from '../shared/links';
import { isJson, kindOf, parentOf, titleOf } from '../shared/notebook';
import { resolverOf, type Resolver } from '../shared/resolver';

export type Context = {
  /** The Note this state edits. */
  path: string;
  /** What Links and Embeds open: the Notebook's Notes and Drawings, then the Archive's, and its other files. */
  resolver: Resolver;
  /** The Notebook folder's absolute path, which image addresses start from. */
  root?: string;
};

/** Where a Note sits and what else is in the Notebook, which Links resolve against. Give it with `linkContext.init`. */
export const setLinkContext = StateEffect.define<Context>();
/** What Links and Embeds open, for any Note: a Context without its path. */
export type Links = Omit<Context, 'path'>;
/** No Notebook yet: every Link is a Broken link. */
export const NO_LINKS: Context = { path: '', resolver: resolverOf([]) };
export const linkContext = StateField.define<Context>({
  create: () => NO_LINKS,
  update: (c, tr) => tr.effects.reduce((v, e) => (e.is(setLinkContext) ? e.value : v), c),
});
/**
 * The effect that gives `state`, the Note at `path`, the link context `links`; null when it has it
 * already. A new context rebuilds the Note's decorations, so a listing that kept its resolver must
 * not cause one.
 */
export function relink(state: EditorState, path: string, links: Links) {
  const c = state.field(linkContext, false);
  return c?.resolver === links.resolver && c.root === links.root && c.path === path
    ? null
    : setLinkContext.of({ ...links, path });
}

export type Followed = { target: string; heading: string | null };

/** What following a Link does: the Editor opens or creates its Note. */
export const followLink = Facet.define<
  (link: Followed) => void,
  ((link: Followed) => void) | undefined
>({ combine: (handlers) => handlers[0] });

/** The Link at `pos`, a `[[...]]` or a `[text](note.md)`; null if there is none. */
export function linkAt(state: EditorState, pos: number): Followed | null {
  const tree = syntaxTree(state);
  for (const side of [1, -1] as const)
    for (
      let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      if (side === -1 && node.to === pos) continue;
      if (node.name === 'WikiLink') {
        const { target, heading } = parseLink(state.sliceDoc(node.from + 2, node.to - 2));
        return { target, heading };
      }
      if (node.name === 'Link') {
        const url = addressOf(node);
        const target =
          url && markdownTarget(state.sliceDoc(url.from, url.to), state.field(linkContext).path);
        return target ? { target, heading: null } : null;
      }
    }
  return null;
}

/** What opening a PDF Embed does: main opens it in Preview. */
export const openAttachment = Facet.define<
  (path: string) => void,
  ((path: string) => void) | undefined
>({ combine: (handlers) => handlers[0] });

/** The file of the `![[file.pdf]]` at `pos`; null if there is none. */
export function attachmentAt(state: EditorState, pos: number): string | null {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
    node;
    node = node.parent
  )
    if (node.name === 'Embed') {
      const { path, resolver } = state.field(linkContext);
      const { target } = parseLink(state.sliceDoc(node.from + 3, node.to - 2));
      return /\.pdf$/i.test(target) ? resolver.file(target, path) : null;
    }
  return null;
}

/** What following a web address does: main opens it in the default browser or mail app. */
export const openWebAddress = Facet.define<
  (url: string) => void,
  ((url: string) => void) | undefined
>({ combine: (handlers) => handlers[0] });

/** The address node of a `[text](url)` or an image: the URL after its text, not a web address written inside the text. */
export function addressOf(link: SyntaxNode): SyntaxNode | null {
  const close = link.getChildren('LinkMark')[1];
  return (close && link.getChildren('URL').find((url) => url.from >= close.to)) ?? null;
}

/** Whether a URL node is written on its own or as `<address>`: neither the address of a `[text](url)` or an image nor inside the text of one. */
function onItsOwn(url: SyntaxNode) {
  for (let node = url.parent; node; node = node.parent)
    if ((node.name === 'Link' || node.name === 'Image') && addressOf(node)) return false;
  return true;
}

/**
 * `text` without what closes around an address but the parser may keep on its end: punctuation,
 * a quote, a semicolon, or a `)` or `]` the address does not open.
 */
function withoutClosing(text: string) {
  const count = (c: string) => text.split(c).length;
  for (;;) {
    const last = text.at(-1);
    const closes =
      last === ')'
        ? count(')') > count('(')
        : last === ']'
          ? count(']') > count('[')
          : /[.,!?:"';]$/.test(text);
    if (!closes) return text;
    text = text.slice(0, -1);
  }
}

/**
 * The http, https or mailto address of a URL node written on its own or as `<address>`, and where
 * it ends; null if it is neither. Outside `<...>` it ends before what closes around it.
 */
export function ownAddress(state: EditorState, url: SyntaxNode) {
  if (!onItsOwn(url)) return null;
  const text = state.sliceDoc(url.from, url.to);
  const address = webAddress(url.parent?.name === 'Autolink' ? text : withoutClosing(text));
  return address && { address, to: url.from + address.length };
}

/** The http, https or mailto address at `pos`: a `[text](url)`'s, or one written on its own or as `<address>`; null if there is none. */
export function webAddressAt(state: EditorState, pos: number): string | null {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
    node;
    node = node.parent
  ) {
    const own = node.name === 'URL' ? node : node.name === 'Autolink' && node.getChild('URL');
    const found = own && ownAddress(state, own);
    if (found) return pos < found.to ? found.address : null;
    if (node.name === 'Link') {
      const url = addressOf(node);
      return url && webAddress(state.sliceDoc(url.from, url.to));
    }
  }
  return null;
}

/** The line number of the heading with this text, ignoring case; null if there is none. */
export function headingLine(state: EditorState, heading: string): number | null {
  const want = heading.trim().toLowerCase();
  for (let n = 1; n <= state.doc.lines; n++) {
    const m = /^#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(state.doc.line(n).text);
    if (m && m[1]!.toLowerCase() === want) return n;
  }
  return null;
}

export const follow = (view: EditorView, pos: number) => {
  const link = linkAt(view.state, pos);
  const handler = view.state.facet(followLink);
  const file = attachmentAt(view.state, pos);
  const open = view.state.facet(openAttachment);
  const web = webAddressAt(view.state, pos);
  const browse = view.state.facet(openWebAddress);
  if (link && handler) handler(link);
  else if (file && open) open(file);
  else if (web && browse) browse(web);
  else return false;
  return true;
};

/** Note, Drawing and Todo Titles while typing inside `[[`; picking one writes the Link the way Neuron writes it. */
export function suggestTitles(context: CompletionContext): CompletionResult | null {
  const typed = context.matchBefore(/\[\[[^[\]|#\n]*/);
  if (!typed) return null;
  const linkables = context.state.field(linkContext).resolver.paths;
  return {
    from: typed.from + 2,
    validFor: /^[^[\]|#\n]*$/,
    options: linkables.map((path) => ({
      label: titleOf(path),
      // A Drawing and a Todo say what they are: a Note of the same Title may sit beside one.
      detail: [parentOf(path), isJson(path) ? kindOf(path) : null].filter(Boolean).join(' · '),
      apply: (
        view: { state: EditorState; dispatch: (tr: TransactionSpec) => void },
        _: unknown,
        from: number,
        to: number,
      ) => {
        const closing = view.state.sliceDoc(to, to + 2) === ']]' ? 2 : 0;
        const insert = linkText(path, linkables);
        view.dispatch({
          changes: { from: from - 2, to: to + closing, insert },
          selection: { anchor: from - 2 + insert.length },
        });
      },
    })),
  };
}

/** Insert: Link (Command+K): `[[]]` with the cursor inside, then the Title suggestions. */
export function insertLink(view: { state: EditorState; dispatch: (tr: TransactionSpec) => void }) {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: '[[]]' }, selection: { anchor: from + 2 } });
  if (view instanceof EditorView) startCompletion(view);
  return true;
}

/** Following, suggesting and inserting Links in the Editor. */
export const links = [
  autocompletion({ override: [suggestTitles], icons: false }),
  Prec.high(
    keymap.of([
      {
        key: 'Enter',
        run: (view) =>
          view.state.selection.main.empty && follow(view, view.state.selection.main.head),
      },
    ]),
  ),
  EditorView.domEventHandlers({
    mousedown(e, view) {
      const el = e.target instanceof Element && e.target.closest('.md-link');
      if (!el || e.button !== 0) return false;
      const pos = view.posAtDOM(el);
      const { state } = view;
      // On the cursor line a click edits the Link, unless Command is held.
      const editing =
        !state.readOnly &&
        state.doc.lineAt(state.selection.main.head).number === state.doc.lineAt(pos).number;
      if (editing && !e.metaKey) return false;
      if (!follow(view, pos)) return false;
      e.preventDefault();
      return true;
    },
  }),
  EditorView.theme({
    '.md-link': {
      color: 'var(--accent)',
      textDecoration: 'underline',
      textDecorationThickness: '1px',
      textUnderlineOffset: '3px',
      cursor: 'pointer',
    },
    '.md-link-broken': { color: 'var(--text-muted)', textDecorationStyle: 'dashed' },
    // The Title suggestions, in the Theme's roles rather than CodeMirror's stock look.
    '.cm-tooltip.cm-tooltip-autocomplete': {
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: '6px',
      padding: '4px',
      boxShadow: '0 4px 16px rgb(0 0 0 / 0.15)',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', maxHeight: '16em' },
    '.cm-tooltip-autocomplete > ul > li': {
      padding: '3px 8px !important',
      borderRadius: '4px',
      color: 'var(--text)',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      background: 'var(--selection)',
      color: 'var(--text)',
    },
    '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '650' },
    '.cm-completionDetail': { color: 'var(--text-faint)', fontStyle: 'normal', marginLeft: '.6em' },
  }),
];
