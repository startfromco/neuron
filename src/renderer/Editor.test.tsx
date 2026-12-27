import { EditorState, type TransactionSpec } from '@codemirror/state';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { resolverOf } from '../shared/resolver';
import type { autosave } from './autosave';
import { noteStates } from './noteStates';

const { FakeEditorView } = vi.hoisted(() => {
  class FakeEditorView {
    state: EditorState;
    dom: HTMLElement;
    #dispatchTransactions?: (
      trs: readonly import('@codemirror/state').Transaction[],
      view: FakeEditorView,
    ) => void;

    constructor(config: {
      parent?: HTMLElement;
      state?: EditorState;
      dispatchTransactions?: (
        trs: readonly import('@codemirror/state').Transaction[],
        view: FakeEditorView,
      ) => void;
    }) {
      this.dom = config.parent!;
      this.#dispatchTransactions = config.dispatchTransactions;
      this.state = config.state ?? EditorState.create();
      this.#syncDom();
    }

    #syncDom() {
      if (this.dom?.dataset) this.dom.dataset.doc = this.state.doc.toString();
    }

    setState(state: EditorState) {
      this.state = state;
      this.#syncDom();
    }

    update(trs: readonly import('@codemirror/state').Transaction[]) {
      const last = trs[trs.length - 1];
      if (last) {
        this.state = last.state;
        this.#syncDom();
      }
    }

    dispatch(...specs: TransactionSpec[]) {
      const tr = this.state.update(...specs);
      if (this.#dispatchTransactions) this.#dispatchTransactions([tr], this);
      else this.update([tr]);
    }

    focus() {}
    destroy() {}
    requestMeasure() {}
  }

  return { FakeEditorView };
});

vi.mock('@codemirror/view', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@codemirror/view')>();
  Object.setPrototypeOf(FakeEditorView, actual.EditorView);
  return { ...actual, EditorView: FakeEditorView };
});

vi.mock('@/components/ui/button', () => ({
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) =>
    React.createElement('button', props),
}));

vi.mock('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) =>
    React.createElement('input', props),
}));

vi.mock('./Tip', () => ({
  Tip: ({ children }: { children: React.ReactElement }) => children,
}));

vi.mock('./Toolbar', () => ({
  HOVER: '',
  Toolbar: () => null,
}));

vi.mock('./TagRow', () => ({
  TagRow: ({ tags, readOnly }: { tags: readonly string[]; readOnly: boolean }) =>
    React.createElement(
      'div',
      { 'data-tag-row': readOnly ? 'readonly' : 'editable' },
      tags.map((t) => React.createElement('span', { key: t }, `#${t}`)),
    ),
}));

import { Editor, type Live } from './Editor';

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

type FakeNode = {
  nodeType: number;
  nodeName: string;
  tagName: string;
  namespaceURI?: string;
  ownerDocument: unknown;
  childNodes: FakeNode[];
  parentNode: FakeNode | null;
  style: Record<string, string>;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  className: string;
  value: string;
  defaultValue: string;
  readOnly: boolean;
  rows: number;
  scrollTop: number;
  nodeValue?: string;
  selected: boolean;
  readonly firstChild: FakeNode | null;
  readonly lastChild: FakeNode | null;
  readonly nextSibling: FakeNode | null;
  textContent: string;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  addEventListener: () => void;
  removeEventListener: () => void;
  attachEvent: () => void;
  detachEvent: () => void;
  appendChild: (c: FakeNode) => FakeNode;
  removeChild: (c: FakeNode) => FakeNode;
  insertBefore: (c: FakeNode, ref: FakeNode | null) => FakeNode;
  focus: () => void;
  select: () => void;
  scrollIntoView: () => void;
};

/** Minimal DOM container sufficient for React 19 `createRoot` + `act` Editor tests in Node. */
function installDom(readNote: (path: string) => Promise<string>) {
  const prev = {
    act: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    HTMLIFrameElement: (globalThis as Record<string, unknown>).HTMLIFrameElement,
    neuron: (globalThis as Record<string, unknown>).neuron,
  };
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  class FakeIFrame {}
  (globalThis as Record<string, unknown>).HTMLIFrameElement = FakeIFrame;

  const makeNode = (tag: string, doc: unknown, namespaceURI?: string): FakeNode => {
    const attrs: Record<string, string> = {};
    let defaultVal = '';
    let val: string | null = null;
    const node: FakeNode = {
      nodeType: tag === '#text' ? 3 : 1,
      nodeName: tag.toUpperCase(),
      tagName: tag.toUpperCase(),
      namespaceURI,
      ownerDocument: doc,
      childNodes: [],
      parentNode: null,
      style: {},
      dataset: {},
      attributes: attrs,
      className: '',
      get value() {
        return val ?? defaultVal;
      },
      set value(v: string) {
        val = String(v);
      },
      get defaultValue() {
        return defaultVal;
      },
      set defaultValue(v: string) {
        defaultVal = String(v);
      },
      readOnly: false,
      rows: 1,
      scrollTop: 0,
      selected: false,
      get firstChild() {
        return node.childNodes[0] ?? null;
      },
      get lastChild() {
        return node.childNodes[node.childNodes.length - 1] ?? null;
      },
      get nextSibling() {
        if (!node.parentNode) return null;
        const i = node.parentNode.childNodes.indexOf(node);
        return i >= 0 ? (node.parentNode.childNodes[i + 1] ?? null) : null;
      },
      get textContent(): string {
        if (node.nodeType === 3) return node.nodeValue ?? '';
        return node.childNodes.map((c) => c.textContent).join('');
      },
      set textContent(text: string) {
        if (node.nodeType === 3) {
          node.nodeValue = String(text);
          return;
        }
        for (const c of node.childNodes) c.parentNode = null;
        node.childNodes = [];
        if (text !== '') {
          const t = (doc as { createTextNode: (s: string) => FakeNode }).createTextNode(
            String(text),
          );
          node.appendChild(t);
        }
      },
      setAttribute(name: string, value: string) {
        const key = name.toLowerCase();
        attrs[key] = String(value);
        if (key === 'class') node.className = String(value);
        if (key === 'readonly') node.readOnly = true;
      },
      getAttribute(name: string) {
        const key = name.toLowerCase();
        return key in attrs ? attrs[key]! : null;
      },
      removeAttribute(name: string) {
        const key = name.toLowerCase();
        delete attrs[key];
        if (key === 'readonly') node.readOnly = false;
      },
      addEventListener() {},
      removeEventListener() {},
      attachEvent() {},
      detachEvent() {},
      appendChild(c) {
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = node;
        node.childNodes.push(c);
        return c;
      },
      removeChild(c) {
        const i = node.childNodes.indexOf(c);
        if (i >= 0) node.childNodes.splice(i, 1);
        c.parentNode = null;
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = node;
        const i = ref ? node.childNodes.indexOf(ref) : -1;
        if (i >= 0) node.childNodes.splice(i, 0, c);
        else node.childNodes.push(c);
        return c;
      },
      focus() {},
      select() {
        node.selected = true;
      },
      scrollIntoView() {},
    };
    return node;
  };

  const doc: Record<string, unknown> = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: globalThis,
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag: string) => makeNode(tag, doc),
    createElementNS: (ns: string, tag: string) => makeNode(tag, doc, ns),
    createTextNode: (t: string) => Object.assign(makeNode('#text', doc), { nodeValue: t }),
    createComment: (t: string) =>
      Object.assign(makeNode('#comment', doc), { nodeType: 8, nodeValue: t }),
  };
  doc.documentElement = makeNode('html', doc);
  doc.body = makeNode('body', doc);

  Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  class FakeNodeClass {
    static ELEMENT_NODE = 1;
    static TEXT_NODE = 3;
    static COMMENT_NODE = 8;
    static DOCUMENT_NODE = 9;
    static DOCUMENT_FRAGMENT_NODE = 11;
  }
  Object.defineProperty(globalThis, 'Node', {
    configurable: true,
    value: FakeNodeClass,
  });
  (globalThis as Record<string, unknown>).neuron = {
    readNote,
    readTodo: vi.fn<() => Promise<string>>(async () => '{}'),
    openAttachment: vi.fn<() => void>(),
    openWebAddress: vi.fn<() => void>(),
    tags: vi.fn<() => Promise<string[]>>(async () => []),
  };

  const container = (doc.createElement as (tag: string) => FakeNode)('div');
  return {
    container,
    cleanup() {
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prev.act;
      (globalThis as Record<string, unknown>).HTMLIFrameElement = prev.HTMLIFrameElement;
      (globalThis as Record<string, unknown>).neuron = prev.neuron;
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prev.window });
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prev.document });
      Object.defineProperty(globalThis, 'Node', { configurable: true, value: prev.Node });
    },
  };
}

function findAll(root: FakeNode, pred: (n: FakeNode) => boolean): FakeNode[] {
  const out: FakeNode[] = [];
  const walk = (n: FakeNode) => {
    if (pred(n)) out.push(n);
    for (const c of n.childNodes) walk(c);
  };
  walk(root);
  return out;
}

const textareas = (root: FakeNode) =>
  findAll(root, (n) => n.tagName === 'TEXTAREA' && n.className.includes('note-title'));

const scrollerOf = (root: FakeNode) =>
  findAll(root, (n) => n.tagName === 'DIV' && n.className.includes('editor'))[0]!;

const contentOf = (root: FakeNode) => scrollerOf(root).childNodes[0]!;

const hostOf = (root: FakeNode) =>
  findAll(root, (n) => n.tagName === 'DIV' && 'doc' in n.dataset)[0]!;

describe('Editor', () => {
  let dom: ReturnType<typeof installDom> | null = null;

  afterEach(() => {
    vi.useRealTimers();
    dom?.cleanup();
    dom = null;
  });

  function setup(readNote: (path: string) => Promise<string>, maxCleanChars = 256 * 1024) {
    dom = installDom(readNote);
    const states = noteStates({
      maxCleanChars,
      pinned: () => false,
      dirty: () => false,
    });
    const saver = {
      stay: vi.fn<() => void>(),
      opened: vi.fn<() => void>(),
      save: vi.fn<() => Promise<boolean>>(async () => true),
    } as unknown as ReturnType<typeof autosave>;
    const todos = {
      get: () => undefined,
      text: () => '{}',
    } as unknown as Parameters<typeof Editor>[0]['todos'];
    const links = {
      resolver: resolverOf(['Alpha.md', 'Beta.md', 'Gamma.md']),
      root: '/Notebook',
    };
    const liveRef: React.RefObject<Live | null> = { current: null };
    const onTitle = vi.fn<(path: string, title: string) => void>();
    const onUnreadable = vi.fn<(path: string) => void>();
    const root = createRoot(dom.container as unknown as Element);

    const render = async (path: string, opts?: { unwritten?: boolean; readOnly?: boolean }) => {
      await React.act(async () => {
        root.render(
          React.createElement(Editor, {
            path,
            focused: true,
            states,
            todos,
            onUnreadable,
            readOnly: opts?.readOnly ?? false,
            saver,
            liveRef,
            isTabOpen: () => true,
            onEdit: vi.fn<() => void>(),
            unwritten: opts?.unwritten ?? false,
            onTitle,
            links,
            onAttached: vi.fn<() => void>(),
            onRefused: vi.fn<() => void>(),
            jump: null,
            onFollow: vi.fn<() => void>(),
            onCommand: vi.fn<() => void>(),
            shortcutOf: () => undefined,
          }),
        );
      });
    };

    const unmount = async () => {
      await React.act(async () => {
        root.unmount();
      });
    };

    return {
      container: dom.container,
      states,
      onTitle,
      onUnreadable,
      render,
      unmount,
    };
  }

  test('never orphans duplicate <textarea class="note-title"> DOM nodes when switching Notes', async () => {
    const docs: Record<string, string> = {
      'Alpha.md': '---\ntags: [one]\n---\nAlpha body',
      'Beta.md': '---\ntags: [two]\n---\nBeta body',
      'Gamma.md': '---\ntags: [three]\n---\nGamma body',
    };
    const h = setup(async (p) => docs[p]!);

    await h.render('Alpha.md');
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Alpha');

    await h.render('Beta.md');
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Beta');

    await h.render('Gamma.md');
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Gamma');

    // Switching back to a cached Note keeps exactly one Title textarea.
    await h.render('Alpha.md');
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Alpha');

    await h.unmount();
  });

  test('keeps previous Title, Tags, Body and scrollTop until evicted Note read resolves, then swaps atomically', async () => {
    vi.useFakeTimers();
    const alphaDoc = '---\ntags: [one]\n---\nAlpha body';
    const betaDoc = '---\ntags: [two]\n---\nBeta body';
    const pendingBeta = deferred<string>();
    let betaReads = 0;

    // Tiny budget (10 chars) so leaving any Note evicts it immediately while preserving its scrollTop.
    const h = setup(async (p) => {
      if (p === 'Alpha.md') return alphaDoc;
      betaReads++;
      return betaReads === 1 ? betaDoc : pendingBeta.promise;
    }, 10);

    // Visit Beta first and scroll to 340, then leave it so Beta is evicted with scrollTop = 340.
    await h.render('Beta.md');
    scrollerOf(h.container).scrollTop = 340;
    await h.render('Alpha.md');
    expect(h.states.get('Beta.md')).toBeUndefined();
    expect(h.states.scrollOf('Beta.md')).toBe(340);

    // Scroll Alpha to 120 and confirm Alpha is currently displayed.
    scrollerOf(h.container).scrollTop = 120;
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Alpha');
    expect(h.container.textContent).toContain('#one');
    expect(hostOf(h.container).dataset.doc).toBe(alphaDoc);

    // Switch to evicted Beta while readNote('Beta.md') is still in flight.
    await h.render('Beta.md');
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Alpha');
    expect(textareas(h.container)[0]!.readOnly).toBe(true);
    expect(findAll(h.container, (n) => n.getAttribute('data-tag-row') === 'readonly')).toHaveLength(
      1,
    );
    expect(h.container.textContent).toContain('#one');
    expect(h.container.textContent).not.toContain('#two');
    expect(hostOf(h.container).dataset.doc).toBe(alphaDoc);
    expect(scrollerOf(h.container).scrollTop).toBe(120);
    expect(contentOf(h.container).style.visibility).not.toBe('hidden');

    // Past 100 ms, the whole inner column (Title + Tags + Body) hides together.
    vi.advanceTimersByTime(100);
    expect(contentOf(h.container).style.visibility).toBe('hidden');

    // Resolving readNote('Beta.md') restores visibility and swaps Title, Tags, Body, and scrollTop together.
    await React.act(async () => {
      pendingBeta.resolve(betaDoc);
    });

    expect(contentOf(h.container).style.visibility).toBe('');
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Beta');
    expect(textareas(h.container)[0]!.readOnly).toBe(false);
    expect(findAll(h.container, (n) => n.getAttribute('data-tag-row') === 'editable')).toHaveLength(
      1,
    );
    expect(h.container.textContent).toContain('#two');
    expect(h.container.textContent).not.toContain('#one');
    expect(hostOf(h.container).dataset.doc).toBe(betaDoc);
    expect(hostOf(h.container).dataset.note).toBe('Beta.md');
    expect(scrollerOf(h.container).scrollTop).toBe(340);
    expect(h.onTitle).not.toHaveBeenCalled();

    await h.unmount();
  });

  test('switches synchronously to an unwritten new Note and selects its Title', async () => {
    const h = setup(async () => 'Existing body');

    await h.render('Alpha.md');
    expect(textareas(h.container)[0]!.value).toBe('Alpha');

    await h.render('Untitled.md', { unwritten: true });
    expect(textareas(h.container)).toHaveLength(1);
    expect(textareas(h.container)[0]!.value).toBe('Untitled');
    expect(textareas(h.container)[0]!.readOnly).toBe(false);
    expect(textareas(h.container)[0]!.selected).toBe(true);

    await h.unmount();
  });
});
