import React from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { writeTodo, type Todo } from '../shared/todo';
import type { autosave } from './autosave';
import type { OpenTaskList } from './commands';
import { openTodos } from './todos';

import { cn } from './lib/utils';

vi.mock('@/lib/utils', () => ({ cn }));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) =>
    React.createElement('button', props, children),
}));

vi.mock('@/components/ui/toggle', () => ({
  Toggle: ({
    pressed,
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean }) =>
    React.createElement('button', { ...props, 'aria-pressed': pressed }, children),
}));

vi.mock('@/components/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) =>
    React.createElement('input', props),
}));

vi.mock('@/components/ui/textarea', () => ({
  Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) =>
    React.createElement('textarea', props),
}));

vi.mock('@/components/ui/checkbox', () => ({
  Checkbox: ({
    checked,
    disabled,
    onCheckedChange,
    tick: _tick,
    ...props
  }: {
    checked?: boolean;
    disabled?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    tick?: boolean;
    className?: string;
    'aria-label'?: string;
    tabIndex?: number;
  }) =>
    React.createElement('button', {
      type: 'button',
      role: 'checkbox',
      'aria-checked': String(Boolean(checked)),
      disabled,
      ...props,
      onClick: () => {
        if (!disabled) onCheckedChange?.(!checked);
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => {
        if (!disabled && e.key === ' ') {
          e.preventDefault();
          onCheckedChange?.(!checked);
        }
      },
    }),
}));

vi.mock('@/components/ui/collapsible', () => {
  const Ctx = React.createContext<{ open: boolean; toggle: () => void }>({
    open: false,
    toggle: () => {},
  });
  return {
    Collapsible: ({
      open,
      onOpenChange,
      children,
    }: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      children: React.ReactNode;
    }) =>
      React.createElement(
        Ctx.Provider,
        { value: { open, toggle: () => onOpenChange(!open) } },
        React.createElement('div', { 'data-collapsible': open ? 'open' : 'closed' }, children),
      ),
    CollapsibleTrigger: ({ children }: { asChild?: boolean; children: React.ReactElement }) => {
      const { toggle } = React.useContext(Ctx);
      const child = children as React.ReactElement<{ onClick?: () => void }>;
      return React.cloneElement(child, {
        onClick: () => {
          child.props.onClick?.();
          toggle();
        },
      });
    },
    CollapsibleContent: ({ children }: { children: React.ReactNode }) => {
      const { open } = React.useContext(Ctx);
      return open ? React.createElement('div', { 'data-collapsible-content': '' }, children) : null;
    },
  };
});

vi.mock('./Tip', () => ({
  Tip: ({
    label,
    hotkey,
    children,
  }: {
    label: string;
    hotkey?: string;
    children: React.ReactElement;
  }) =>
    React.createElement(
      'span',
      { 'data-tip-label': label, ...(hotkey ? { 'data-tip-hotkey': hotkey } : {}) },
      children,
    ),
}));

vi.mock('./TaskMenu', () => ({
  RightClickMenu: ({ disabled, children }: { disabled?: boolean; children: React.ReactElement }) =>
    React.createElement(
      'div',
      { 'data-context-menu': disabled ? 'disabled' : 'enabled' },
      children,
    ),
  DotsMenu: ({ label }: { label: string }) =>
    React.createElement('button', { type: 'button', 'data-dots-menu': '', 'aria-label': label }),
}));

vi.mock('./DuePicker', () => ({
  DueChip: ({ due }: { due: string }) => React.createElement('span', { 'data-due-chip': due }, due),
  DueRow: ({
    due,
    open,
    onOpenChange,
  }: {
    due?: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
  }) =>
    React.createElement(
      'div',
      { 'data-due-row': open ? 'open' : 'closed' },
      React.createElement(
        'button',
        { type: 'button', 'data-due-trigger': '', onClick: () => onOpenChange(!open) },
        due ?? 'Pick a Due date',
      ),
    ),
}));

vi.mock('./TagRow', () => ({
  TagRow: ({ tags, readOnly }: { tags: readonly string[]; readOnly: boolean }) =>
    React.createElement(
      'div',
      { 'data-tag-row': readOnly ? 'readonly' : 'editable' },
      tags.map((t) => React.createElement('span', { key: t }, `#${t}`)),
      !readOnly && React.createElement('button', { type: 'button' }, '+ tag'),
    ),
}));

import { TaskList } from './TaskList';
import { TaskPeek } from './TaskPeek';

type Listener = (e: unknown) => void;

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
  disabled: boolean;
  selectionStart: number;
  selectionEnd: number;
  selected: boolean;
  nodeValue?: string;
  focusCalls: Array<FocusOptions | undefined>;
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
  contains: (other: unknown) => boolean;
  matches: (selector: string) => boolean;
  closest: (selector: string) => FakeNode | null;
  querySelector: (selector: string) => FakeNode | null;
  querySelectorAll: (selector: string) => FakeNode[];
  focus: (options?: FocusOptions) => void;
  blur: () => void;
  select: () => void;
  setSelectionRange: (start: number, end: number) => void;
  scrollIntoView: () => void;
};

function splitSelector(selector: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of selector.trim()) {
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    if (/\s/.test(ch) && depth === 0) {
      if (cur) parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

function matchesSingle(node: FakeNode, sel: string): boolean {
  if (node.nodeType !== 1) return false;
  const s = sel.trim();
  const tagMatch = /^([a-z0-9]+)/i.exec(s);
  if (tagMatch && node.tagName.toLowerCase() !== tagMatch[1]!.toLowerCase()) return false;
  const attrRe = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
  let m: RegExpExecArray | null;
  let hasAttr = false;
  while ((m = attrRe.exec(s)) !== null) {
    hasAttr = true;
    const [, name, val] = m;
    const got = node.getAttribute(name!);
    if (got === null) return false;
    if (val !== undefined && got !== val) return false;
  }
  if (hasAttr || tagMatch) return true;
  return false;
}

function matchesSelector(node: FakeNode, selector: string): boolean {
  const parts = splitSelector(selector);
  if (parts.length === 1) return matchesSingle(node, parts[0]!);
  if (!matchesSingle(node, parts.at(-1)!)) return false;
  let anc = node.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    while (anc && !matchesSingle(anc, parts[i]!)) anc = anc.parentNode;
    if (!anc) return false;
    anc = anc.parentNode;
  }
  return true;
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

function reactPropsOf(node: FakeNode): Record<string, unknown> {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
  return key ? (node as unknown as Record<string, Record<string, unknown>>)[key]! : {};
}

function click(node: FakeNode) {
  let defaultPrevented = false;
  let propagationStopped = false;
  const fn = reactPropsOf(node).onClick as ((e: unknown) => void) | undefined;
  if (!fn) throw new Error(`No onClick on <${node.tagName}>`);
  fn({
    target: node,
    currentTarget: node,
    button: 0,
    detail: 1,
    preventDefault: () => {
      defaultPrevented = true;
    },
    stopPropagation: () => {
      propagationStopped = true;
    },
  });
  return { defaultPrevented, propagationStopped };
}

function changeValue(node: FakeNode, value: string) {
  node.value = value;
  node.selectionStart = value.length;
  node.selectionEnd = value.length;
  const fn = reactPropsOf(node).onChange as ((e: unknown) => void) | undefined;
  if (!fn) throw new Error(`No onChange on <${node.tagName}>`);
  fn({
    target: node,
    currentTarget: node,
    nativeEvent: { isComposing: false },
  });
}

function focusNode(node: FakeNode) {
  node.focus();
  let cur: FakeNode | null = node;
  while (cur) {
    let stopped = false;
    const fn = reactPropsOf(cur).onFocus as ((e: unknown) => void) | undefined;
    fn?.({
      target: node,
      currentTarget: cur,
      stopPropagation: () => {
        stopped = true;
      },
    });
    if (stopped) break;
    cur = cur.parentNode;
  }
}

function keyDownOn(
  node: FakeNode,
  key: string,
  mods?: { metaKey?: boolean; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
) {
  let defaultPrevented = false;
  const fn = reactPropsOf(node).onKeyDown as ((e: unknown) => void) | undefined;
  fn?.({
    key,
    metaKey: Boolean(mods?.metaKey),
    shiftKey: Boolean(mods?.shiftKey),
    ctrlKey: Boolean(mods?.ctrlKey),
    altKey: Boolean(mods?.altKey),
    target: node,
    currentTarget: node,
    nativeEvent: { isComposing: false },
    preventDefault: () => {
      defaultPrevented = true;
    },
  });
  return { defaultPrevented };
}

/** Minimal DOM container sufficient for React 19 TaskList / TaskPeek tests in Node. */
function installDom(readTodo: (path: string) => Promise<string>) {
  const prev = {
    act: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    HTMLElement: globalThis.HTMLElement,
    HTMLIFrameElement: (globalThis as Record<string, unknown>).HTMLIFrameElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLTextAreaElement: globalThis.HTMLTextAreaElement,
    CSS: globalThis.CSS,
    neuron: (globalThis as Record<string, unknown>).neuron,
  };
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  class FakeElement {}
  class FakeIFrameElement extends FakeElement {}
  class FakeInputElement extends FakeElement {}
  class FakeTextAreaElement extends FakeElement {}
  (globalThis as Record<string, unknown>).HTMLIFrameElement = FakeIFrameElement;
  const winListeners = new Map<string, Set<Listener>>();

  const makeNode = (tag: string, doc: unknown, namespaceURI?: string): FakeNode => {
    const attrs: Record<string, string> = {};
    let defaultVal = '';
    let val: string | null = null;
    const base =
      tag.toLowerCase() === 'textarea'
        ? Object.create(FakeTextAreaElement.prototype)
        : tag.toLowerCase() === 'input'
          ? Object.create(FakeInputElement.prototype)
          : Object.create(FakeElement.prototype);

    const node: FakeNode = Object.assign(base, {
      nodeType: tag === '#text' ? 3 : 1,
      nodeName: tag.toUpperCase(),
      tagName: tag.toUpperCase(),
      namespaceURI,
      ownerDocument: doc,
      childNodes: [] as FakeNode[],
      parentNode: null as FakeNode | null,
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      attributes: attrs,
      className: '',
      readOnly: false,
      disabled: false,
      selectionStart: 0,
      selectionEnd: 0,
      selected: false,
      focusCalls: [] as Array<FocusOptions | undefined>,
      setAttribute(name: string, value: string) {
        const key = name.toLowerCase();
        attrs[key] = String(value);
        if (key === 'class') node.className = String(value);
        if (key === 'readonly') node.readOnly = true;
        if (key === 'disabled') node.disabled = true;
        if (key.startsWith('data-')) {
          const camel = key.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
          node.dataset[camel] = String(value);
        }
      },
      getAttribute(name: string) {
        const key = name.toLowerCase();
        return key in attrs ? attrs[key]! : null;
      },
      removeAttribute(name: string) {
        const key = name.toLowerCase();
        delete attrs[key];
        if (key === 'readonly') node.readOnly = false;
        if (key === 'disabled') node.disabled = false;
        if (key.startsWith('data-')) {
          const camel = key.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
          delete node.dataset[camel];
        }
      },
      addEventListener() {},
      removeEventListener() {},
      attachEvent() {},
      detachEvent() {},
      appendChild(c: FakeNode) {
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = node;
        node.childNodes.push(c);
        return c;
      },
      removeChild(c: FakeNode) {
        const i = node.childNodes.indexOf(c);
        if (i >= 0) node.childNodes.splice(i, 1);
        c.parentNode = null;
        return c;
      },
      insertBefore(c: FakeNode, ref: FakeNode | null) {
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = node;
        const i = ref ? node.childNodes.indexOf(ref) : -1;
        if (i >= 0) node.childNodes.splice(i, 0, c);
        else node.childNodes.push(c);
        return c;
      },
      contains(other: unknown) {
        let cur = other as FakeNode | null;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(selector: string) {
        return matchesSelector(node, selector);
      },
      closest(selector: string) {
        let cur: FakeNode | null = node;
        while (cur) {
          if (matchesSelector(cur, selector)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(selector: string) {
        return findAll(node, (n) => n !== node && matchesSelector(n, selector))[0] ?? null;
      },
      querySelectorAll(selector: string) {
        return findAll(node, (n) => n !== node && matchesSelector(n, selector));
      },
      focus(options?: FocusOptions) {
        if (node.disabled) return;
        node.focusCalls.push(options);
        (doc as Record<string, unknown>).activeElement = node;
      },
      blur() {
        const onBlur = reactPropsOf(node).onBlur as ((e: unknown) => void) | undefined;
        onBlur?.({ target: node, currentTarget: node });
        if ((doc as Record<string, unknown>).activeElement === node)
          (doc as Record<string, unknown>).activeElement = (doc as Record<string, unknown>).body;
      },
      select() {
        node.selected = true;
        (doc as Record<string, unknown>).activeElement = node;
      },
      setSelectionRange(start: number, end: number) {
        node.selectionStart = start;
        node.selectionEnd = end;
      },
      scrollIntoView() {},
    });

    Object.defineProperties(node, {
      value: {
        get: () => val ?? defaultVal,
        set: (v: string) => {
          val = String(v);
        },
        configurable: true,
      },
      defaultValue: {
        get: () => defaultVal,
        set: (v: string) => {
          defaultVal = String(v);
        },
        configurable: true,
      },
      firstChild: { get: () => node.childNodes[0] ?? null },
      lastChild: { get: () => node.childNodes[node.childNodes.length - 1] ?? null },
      nextSibling: {
        get: () => {
          if (!node.parentNode) return null;
          const i = node.parentNode.childNodes.indexOf(node);
          return i >= 0 ? (node.parentNode.childNodes[i + 1] ?? null) : null;
        },
      },
      textContent: {
        get: (): string =>
          node.nodeType === 3
            ? (node.nodeValue ?? '')
            : node.childNodes.map((c) => c.textContent).join(''),
        set: (text: string) => {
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
      },
    });
    return node;
  };

  const doc: Record<string, unknown> = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: globalThis,
    activeElement: null,
    hasFocus: () => true,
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

  const win = Object.assign(Object.create(globalThis), {
    addEventListener(type: string, fn: Listener) {
      const set = winListeners.get(type) ?? new Set();
      winListeners.set(type, set.add(fn));
    },
    removeEventListener(type: string, fn: Listener) {
      winListeners.get(type)?.delete(fn);
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });

  Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, 'HTMLInputElement', {
    configurable: true,
    value: FakeInputElement,
  });
  Object.defineProperty(globalThis, 'HTMLTextAreaElement', {
    configurable: true,
    value: FakeTextAreaElement,
  });
  Object.defineProperty(globalThis, 'CSS', {
    configurable: true,
    value: { escape: (s: string) => s },
  });
  class FakeNodeClass {
    static ELEMENT_NODE = 1;
    static TEXT_NODE = 3;
    static COMMENT_NODE = 8;
    static DOCUMENT_NODE = 9;
    static DOCUMENT_FRAGMENT_NODE = 11;
  }
  Object.defineProperty(globalThis, 'Node', { configurable: true, value: FakeNodeClass });

  const openWebAddress = vi.fn<(url: string) => Promise<void>>(async () => {});
  const openAttachment = vi.fn<(path: string) => Promise<void>>(async () => {});
  (globalThis as Record<string, unknown>).neuron = {
    readTodo,
    openWebAddress,
    openAttachment,
    tags: vi.fn<() => Promise<string[]>>(async () => []),
  };

  const container = (doc.createElement as (tag: string) => FakeNode)('div');
  const fireWindowKeyDown = (
    key: string,
    mods?: { metaKey?: boolean; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
    target?: FakeNode,
  ) => {
    let defaultPrevented = false;
    const event = {
      key,
      metaKey: Boolean(mods?.metaKey),
      shiftKey: Boolean(mods?.shiftKey),
      ctrlKey: Boolean(mods?.ctrlKey),
      altKey: Boolean(mods?.altKey),
      isComposing: false,
      get defaultPrevented() {
        return defaultPrevented;
      },
      target: target ?? (doc.activeElement as FakeNode | null) ?? (doc.body as FakeNode),
      preventDefault: () => {
        defaultPrevented = true;
      },
    };
    for (const fn of [...(winListeners.get('keydown') ?? [])]) fn(event);
    return { defaultPrevented };
  };

  return {
    container,
    openWebAddress,
    openAttachment,
    fireWindowKeyDown,
    cleanup() {
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prev.act;
      (globalThis as Record<string, unknown>).neuron = prev.neuron;
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prev.window });
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prev.document });
      Object.defineProperty(globalThis, 'Node', { configurable: true, value: prev.Node });
      Object.defineProperty(globalThis, 'HTMLElement', {
        configurable: true,
        value: prev.HTMLElement,
      });
      (globalThis as Record<string, unknown>).HTMLIFrameElement = prev.HTMLIFrameElement;
      Object.defineProperty(globalThis, 'HTMLInputElement', {
        configurable: true,
        value: prev.HTMLInputElement,
      });
      Object.defineProperty(globalThis, 'HTMLTextAreaElement', {
        configurable: true,
        value: prev.HTMLTextAreaElement,
      });
      Object.defineProperty(globalThis, 'CSS', { configurable: true, value: prev.CSS });
    },
  };
}

const CREATED = '2026-12-25T10:12';
const sampleTodo: Todo = {
  tags: ['home'],
  bookmark: false,
  tasks: [
    {
      id: 't1',
      title: 'Renew passport',
      details:
        'Apply at [gov site](https://gov.example.com) or https://help.example.com/faq. Local: <https://localhost:3000>',
      due: '2026-12-30',
      attachments: ['photo.png'],
      subtasks: [
        { id: 's1', title: 'Take photo' },
        { id: 's2', title: 'Fill form', completed: '2026-12-26T08:00' },
      ],
      created: CREATED,
    },
    {
      id: 't2',
      title: 'Book flights',
      created: CREATED,
    },
    {
      id: 't3',
      title: 'Buy luggage',
      details: 'Receipt at https://shop.example.com/order',
      created: CREATED,
      completed: '2026-12-27T18:40',
    },
  ],
};

describe('TaskList Read mode, Edit mode and Details web addresses', () => {
  let dom: ReturnType<typeof installDom> | null = null;

  afterEach(() => {
    dom?.cleanup();
    dom = null;
  });

  function setup(files: Record<string, string>) {
    dom = installDom(async (path) => {
      const text = files[path];
      if (text === undefined) throw new Error('ENOENT');
      return text;
    });
    const edits: [string, string][] = [];
    const todos = openTodos((path, text) => edits.push([path, text]));
    const saver = {
      unsaved: () => undefined,
      text: () => undefined,
      opened: vi.fn<() => void>(),
      save: vi.fn<() => Promise<boolean>>(async () => true),
    } as unknown as ReturnType<typeof autosave>;
    const listRef: React.RefObject<OpenTaskList | null> = { current: null };
    const onTitle = vi.fn<(path: string, title: string) => string | void>();
    const onCommand = vi.fn<(name: string) => void>((name) => {
      if (name === 'Switch Read mode and Edit mode') listRef.current?.toggleRead();
    });
    const root = createRoot(dom.container as unknown as Element);

    const render = async (
      path: string,
      opts?: { unwritten?: boolean; readOnly?: boolean; focused?: boolean },
    ) => {
      await React.act(async () => {
        root.render(
          React.createElement(TaskList, {
            path,
            focused: opts?.focused ?? true,
            todos,
            saver,
            unwritten: opts?.unwritten ?? false,
            readOnly: opts?.readOnly ?? false,
            onUnreadable: vi.fn<() => void>(),
            onTitle,
            listRef,
            onAimed: vi.fn<() => void>(),
            onCommand,
            shortcutOf: (name) =>
              name === 'Switch Read mode and Edit mode' &&
              !(opts?.readOnly ?? false) &&
              (todos.get(path)?.fault ?? null) === null
                ? 'Mod+E'
                : undefined,
            menu: { held: false, onOpenChange: vi.fn<() => void>() },
            findFile: (name) => (name === 'photo.png' ? 'Attachments/photo.png' : null),
            readFiles: async () => {},
            onAttached: vi.fn<() => void>(),
            onRefused: vi.fn<() => void>(),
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
      dom,
      container: dom.container,
      todos,
      edits,
      listRef,
      onTitle,
      onCommand,
      render,
      unmount,
    };
  }

  test('existing Todo opens in Read mode with locked Title/Tags, hidden edit controls, live checkboxes, web addresses in Details, Attachments, and undo/redo', async () => {
    const h = setup({ 'Plan.todo': writeTodo(sampleTodo) });
    await h.render('Plan.todo');

    expect(h.listRef.current?.read).toBe(true);
    expect(h.listRef.current?.readOnly).toBe(false);

    // Title and Tags are readOnly; "Add a task", drag handles, three-dots menus and DueRow are hidden.
    const title = h.container.querySelector('textarea[aria-label="Title"]')!;
    expect(title.readOnly).toBe(true);
    expect(h.container.querySelector('[data-tag-row="readonly"]')).not.toBeNull();
    expect(h.container.querySelector('input[aria-label="Add a task"]')).toBeNull();
    expect(h.container.querySelector('[data-dots-menu]')).toBeNull();
    expect(h.container.querySelector('[data-due-row]')).toBeNull();
    expect(h.container.querySelector('[data-due-chip="2026-12-30"]')).not.toBeNull();
    expect(h.container.querySelector('button[aria-label^="Move "]')).toBeNull();

    // Toolbar shows mode toggle (open book / "Switch to Edit mode") above Bookmark.
    const toolbar = h.container.querySelector('[role="toolbar"]')!;
    expect(toolbar.getAttribute('aria-label')).toBe('Todo');
    const modeBtn = toolbar.querySelector('button[aria-label="Switch to Edit mode"]')!;
    expect(modeBtn).not.toBeNull();
    expect(modeBtn.disabled).toBe(false);
    expect(
      toolbar
        .querySelector('[data-tip-label="Switch to Edit mode"]')
        ?.getAttribute('data-tip-hotkey'),
    ).toBe('Mod+E');
    expect(toolbar.querySelector('button[aria-label="Bookmark"]')).not.toBeNull();

    // Details render formatted web addresses in accent role (`text-lit`) and open on click.
    const links = findAll(h.container, (n) => n.tagName === 'A');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['gov site', 'https://gov.example.com'],
      ['https://help.example.com/faq', 'https://help.example.com/faq'],
      ['https://localhost:3000', 'https://localhost:3000'],
    ]);
    expect(links[0]!.className).toContain('text-lit');
    expect(links[0]!.className).toContain('underline');
    const res = click(links[0]!);
    expect(res).toEqual({ defaultPrevented: true, propagationStopped: true });
    expect(h.dom.openWebAddress).toHaveBeenCalledWith('https://gov.example.com');

    // Attachment opens on click and has no removal menu or Backspace removal.
    const chip = h.container.querySelector('[data-attachment="photo.png"]')!;
    expect(chip.getAttribute('aria-keyshortcuts')).toBeNull();
    click(chip);
    expect(h.dom.openAttachment).toHaveBeenCalledWith('Attachments/photo.png');
    keyDownOn(chip, 'Backspace');
    expect(h.todos.get('Plan.todo')!.todo.tasks[0]!.attachments).toEqual(['photo.png']);

    // Tick and untick a Subtask in Read mode.
    const subBox = h.container.querySelector('[data-subtask="s1"] [role="checkbox"]')!;
    expect(subBox.disabled).toBe(false);
    await React.act(async () => {
      click(subBox);
    });
    expect(
      h.todos.get('Plan.todo')!.todo.tasks.find((t) => t.id === 't1')!.subtasks![0]!.completed,
    ).toBeDefined();

    // Complete an Open task via Space when focused in Read mode.
    const taskBox = h.container.querySelector('[data-task="t2"] [role="checkbox"]')!;
    expect(taskBox.disabled).toBe(false);
    await React.act(async () => {
      focusNode(taskBox);
      keyDownOn(taskBox, ' ');
    });
    expect(
      h.todos.get('Plan.todo')!.todo.tasks.find((t) => t.id === 't2')!.completed,
    ).toBeDefined();

    // Unfold Completed section, verify web address in Details, and reopen a Completed task.
    const foldBtn = findAll(
      h.container,
      (n) => n.tagName === 'BUTTON' && n.textContent.includes('Completed'),
    )[0]!;
    await React.act(async () => {
      click(foldBtn);
    });
    expect(h.container.querySelector('[data-context-menu="enabled"]')).toBeNull();
    const completedLink = h.container.querySelector('[data-task="t3"] a')!;
    expect(completedLink.getAttribute('href')).toBe('https://shop.example.com/order');
    click(completedLink);
    expect(h.dom.openWebAddress).toHaveBeenCalledWith('https://shop.example.com/order');

    const reopenBox = h.container.querySelector('[data-task="t3"] [role="checkbox"]')!;
    await React.act(async () => {
      click(reopenBox);
    });
    expect(
      h.todos.get('Plan.todo')!.todo.tasks.find((t) => t.id === 't3')!.completed,
    ).toBeUndefined();

    // Undo and redo with Command+Z / Shift+Command+Z in Read mode (even when readOnly Title was focused).
    focusNode(title);
    await React.act(async () => {
      const undoRes = h.dom.fireWindowKeyDown('z', { metaKey: true }, title);
      expect(undoRes.defaultPrevented).toBe(true);
    });
    expect(
      h.todos.get('Plan.todo')!.todo.tasks.find((t) => t.id === 't3')!.completed,
    ).toBeDefined();
    await React.act(async () => {
      h.dom.fireWindowKeyDown('z', { metaKey: true, shiftKey: true }, title);
    });
    expect(
      h.todos.get('Plan.todo')!.todo.tasks.find((t) => t.id === 't3')!.completed,
    ).toBeUndefined();

    await h.unmount();
  });

  test('New Todo opens in Edit mode, stays in Edit mode once written, and mode persists across Tab switches until closed', async () => {
    const h = setup({
      'Plan.todo': writeTodo(sampleTodo),
      'Other.todo': writeTodo({ tags: [], bookmark: false, tasks: [] }),
    });

    await h.render('Untitled.todo', { unwritten: true });
    expect(h.listRef.current?.read).toBe(false);
    const title = h.container.querySelector('textarea[aria-label="Title"]')!;
    expect(title.readOnly).toBe(false);
    expect(title.selected).toBe(true);
    expect(h.container.querySelector('input[aria-label="Add a task"]')).not.toBeNull();

    // Once written (`unwritten` becomes false), it stays in Edit mode.
    await h.render('Untitled.todo', { unwritten: false });
    expect(h.listRef.current?.read).toBe(false);
    expect(h.container.querySelector('input[aria-label="Add a task"]')).not.toBeNull();
    expect(
      h.container.querySelector('[role="toolbar"] button[aria-label="Switch to Read mode"]'),
    ).not.toBeNull();

    // Switching to another Todo Tab and returning preserves Edit mode.
    await h.render('Other.todo');
    expect(h.listRef.current?.read).toBe(true);
    await h.render('Untitled.todo');
    expect(h.listRef.current?.read).toBe(false);

    // Closing resets it so reopening starts in Read mode.
    await h.render('Other.todo');
    h.todos.closed('Untitled.todo');
    await h.render('Plan.todo');
    expect(h.listRef.current?.read).toBe(true);

    await h.unmount();
  });

  test('switching Edit -> Read flushes in-progress Field edits, draft Subtask, Title, and closes picker; Read -> Edit focuses Task list', async () => {
    const h = setup({ 'Plan.todo': writeTodo(sampleTodo) });
    await h.render('Plan.todo');

    // Read -> Edit focuses "Add a task".
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    expect(h.listRef.current?.read).toBe(false);
    const adder = h.container.querySelector('input[aria-label="Add a task"]')!;
    expect(adder).not.toBeNull();
    expect(document.activeElement).toBe(adder);

    // Edit a Task's Details (leaving trailing space), open Due picker, and start a draft Subtask.
    const detailsField = h.container.querySelector(
      '[data-task="t1"] textarea[data-field="details"]',
    )!;
    await React.act(async () => {
      focusNode(detailsField);
      changeValue(detailsField, 'Check https://new.example.com ');
    });
    const dueTrigger = h.container.querySelector('[data-task="t1"] [data-due-trigger]')!;
    await React.act(async () => {
      click(dueTrigger);
    });
    expect(h.container.querySelector('[data-due-row="open"]')).not.toBeNull();

    // Also type a new Title without blurring.
    const title = h.container.querySelector('textarea[aria-label="Title"]')!;
    title.value = 'Travel';

    // Switch Edit -> Read: flushes Details, commits Title, closes Due picker, focuses scroller.
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    expect(h.listRef.current?.read).toBe(true);
    expect(h.todos.get('Plan.todo')!.todo.tasks[0]!.details).toBe('Check https://new.example.com ');
    expect(h.onTitle).toHaveBeenCalledWith('Plan.todo', 'Travel');
    expect(h.container.querySelector('[data-due-row]')).toBeNull();
    const scroller = findAll(h.container, (n) => n.className.includes('task-list'))[0]!;
    expect(document.activeElement).toBe(scroller);
    // And the newly flushed URL is immediately shown as a web address in Read mode.
    expect(h.container.querySelector('[data-task="t1"] a')?.getAttribute('href')).toBe(
      'https://new.example.com',
    );

    // Switch back to Edit mode, start a draft Subtask, type in it, then switch Edit -> Read.
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    const t2Title = h.container.querySelector('[data-task="t2"] textarea[data-field="title"]')!;
    await React.act(async () => {
      focusNode(t2Title);
      h.listRef.current!.addSubtask();
    });
    const draft = h.container.querySelector('textarea[data-draft]')!;
    await React.act(async () => {
      changeValue(draft, 'Compare airlines');
    });
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    expect(h.listRef.current?.read).toBe(true);
    expect(
      h.todos
        .get('Plan.todo')!
        .todo.tasks.find((t) => t.id === 't2')!
        .subtasks?.map((s) => s.title),
    ).toEqual(['Compare airlines']);
    // Only one undo step was added for the draft Subtask (no duplicate commit on unmount).
    expect(h.todos.undo('Plan.todo')).toBe(true);
    expect(
      h.todos.get('Plan.todo')!.todo.tasks.find((t) => t.id === 't2')!.subtasks,
    ).toBeUndefined();

    await h.unmount();
  });

  test('switching to Read mode makes a Task of what "Add a task" holds, in the Todo it was typed in', async () => {
    const h = setup({
      'Plan.todo': writeTodo(sampleTodo),
      'Other.todo': writeTodo({ tags: [], bookmark: false, tasks: [] }),
    });
    const toggle = () => React.act(async () => h.listRef.current!.toggleRead());
    const type = (text: string) =>
      React.act(async () =>
        changeValue(h.container.querySelector('input[aria-label="Add a task"]')!, text),
      );
    const titles = (path: string) => h.todos.get(path)!.todo.tasks.map((t) => t.title);
    const before = sampleTodo.tasks.map((t) => t.title);
    await h.render('Plan.todo');
    await toggle();
    await type('Pack a hat');
    await toggle();
    expect(titles('Plan.todo')).toEqual(['Pack a hat', ...before]);
    // Once only, and nothing typed adds nothing.
    await toggle();
    await toggle();
    expect(titles('Plan.todo')).toEqual(['Pack a hat', ...before]);

    // Another Todo that shows instead, in either mode, does not get it: the one left does.
    await toggle();
    await type('Mine');
    await h.render('Other.todo');
    expect(h.listRef.current?.read).toBe(true);
    expect(titles('Plan.todo')).toEqual(['Mine', 'Pack a hat', ...before]);
    await toggle();
    await h.render('Plan.todo');
    await type('Also mine');
    await h.render('Other.todo');
    expect(h.listRef.current?.read).toBe(false);
    expect(h.container.querySelector('input[aria-label="Add a task"]')!.value).toBe('');
    await toggle();
    expect(titles('Other.todo')).toEqual([]);
    expect(titles('Plan.todo')).toEqual(['Also mine', 'Mine', 'Pack a hat', ...before]);

    // A Todo whose file was deleted takes nothing, or closing its Tab would write the file again.
    await h.render('Plan.todo');
    await type('Too late');
    await React.act(async () => h.listRef.current!.letGo(true));
    await h.unmount();
    expect(titles('Plan.todo')).not.toContain('Too late');
  });

  test('a Todo left for something else keeps what "Add a task" holds as a Task', async () => {
    const h = setup({ 'Plan.todo': writeTodo(sampleTodo) });
    await h.render('Plan.todo');
    await React.act(async () => h.listRef.current!.toggleRead());
    await React.act(async () =>
      changeValue(h.container.querySelector('input[aria-label="Add a task"]')!, 'Pack a hat'),
    );
    await h.unmount();
    expect(h.todos.get('Plan.todo')!.todo.tasks[0]!.title).toBe('Pack a hat');
  });

  test('a New Todo with no file yet stays in Edit mode', async () => {
    const h = setup({});
    await h.render('Untitled.todo', { unwritten: true });
    expect(h.listRef.current?.unwritten).toBe(true);
    await React.act(async () => h.listRef.current!.toggleRead());
    expect(h.listRef.current?.read).toBe(false);
    expect(h.container.querySelector('input[aria-label="Add a task"]')).not.toBeNull();
    await h.unmount();
  });

  test('archived, trashed and locked Todos stay Read mode only with disabled checkboxes, disabled Toolbar mode icon, and clickable web addresses in Details', async () => {
    const lockedFile = JSON.stringify({
      type: 'neuron-todo',
      version: 2,
      tasks: [
        {
          id: 'l1',
          title: 'Locked task',
          details: 'See https://locked.example.com',
          subtasks: [{ id: 'ls1', title: 'Locked sub' }],
        },
      ],
    });
    const h = setup({
      'Archive/Plan.todo': writeTodo(sampleTodo),
      'Later.todo': lockedFile,
    });

    // Archived / trashed Todo (`readOnly: true`).
    await h.render('Archive/Plan.todo', { readOnly: true });
    expect(h.listRef.current?.read).toBe(true);
    expect(h.listRef.current?.readOnly).toBe(true);
    const modeBtn = h.container.querySelector(
      '[role="toolbar"] button[aria-label="Read mode only"]',
    )!;
    expect(modeBtn.disabled).toBe(true);
    // Attempting to toggle does nothing.
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    expect(h.listRef.current?.read).toBe(true);
    // All checkboxes are disabled.
    const boxes = findAll(h.container, (n) => n.getAttribute('role') === 'checkbox');
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes.every((b) => b.disabled)).toBe(true);
    // web addresses in Details still open on click.
    const link = h.container.querySelector('[data-task="t1"] a')!;
    click(link);
    expect(h.dom.openWebAddress).toHaveBeenCalledWith('https://gov.example.com');

    // Locked Todo (`fault === 'locked'`).
    await h.render('Later.todo', { readOnly: false });
    expect(h.listRef.current?.read).toBe(true);
    expect(h.listRef.current?.readOnly).toBe(true);
    expect(
      h.container.querySelector('[role="toolbar"] button[aria-label="Read mode only"]')?.disabled,
    ).toBe(true);
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    expect(h.listRef.current?.read).toBe(true);
    expect(
      findAll(h.container, (n) => n.getAttribute('role') === 'checkbox').every((b) => b.disabled),
    ).toBe(true);
    const lockedLink = h.container.querySelector('[data-task="l1"] a')!;
    click(lockedLink);
    expect(h.dom.openWebAddress).toHaveBeenCalledWith('https://locked.example.com');

    await h.unmount();
  });

  test('Split view stays in sync when Read mode and Edit mode is toggled in one pane', async () => {
    dom = installDom(async () => writeTodo(sampleTodo));
    const todos = openTodos(() => {});
    const saver = {
      unsaved: () => undefined,
      text: () => undefined,
      opened: vi.fn<() => void>(),
      save: vi.fn<() => Promise<boolean>>(async () => true),
    } as unknown as ReturnType<typeof autosave>;
    const listRefA: React.RefObject<OpenTaskList | null> = { current: null };
    const listRefB: React.RefObject<OpenTaskList | null> = { current: null };
    const root = createRoot(dom.container as unknown as Element);

    const paneProps = (listRef: React.RefObject<OpenTaskList | null>, focused: boolean) => ({
      path: 'Plan.todo',
      focused,
      todos,
      saver,
      unwritten: false,
      readOnly: false,
      onUnreadable: vi.fn<() => void>(),
      onTitle: vi.fn<(path: string, title: string) => string | void>(),
      listRef,
      onAimed: vi.fn<() => void>(),
      onCommand: (name: string) => {
        if (name === 'Switch Read mode and Edit mode') listRef.current?.toggleRead();
      },
      shortcutOf: () => undefined,
      menu: { held: false, onOpenChange: vi.fn<() => void>() },
      findFile: () => null,
      readFiles: async () => {},
      onAttached: vi.fn<() => void>(),
      onRefused: vi.fn<() => void>(),
    });

    await React.act(async () => {
      root.render(
        React.createElement(
          'div',
          null,
          React.createElement(
            'div',
            { 'data-pane': 'a' },
            React.createElement(TaskList, paneProps(listRefA, true)),
          ),
          React.createElement(
            'div',
            { 'data-pane': 'b' },
            React.createElement(TaskList, paneProps(listRefB, false)),
          ),
        ),
      );
    });

    expect(listRefA.current?.read).toBe(true);
    expect(listRefB.current?.read).toBe(true);

    // Switch Pane A to Edit mode -> Pane B follows immediately.
    await React.act(async () => {
      listRefA.current!.toggleRead();
    });
    expect(listRefA.current?.read).toBe(false);
    expect(listRefB.current?.read).toBe(false);
    const paneB = dom.container.querySelector('[data-pane="b"]')!;
    expect(paneB.querySelector('input[aria-label="Add a task"]')).not.toBeNull();

    // Open Due picker in Pane B, then switch Pane A back to Read mode -> Pane B closes picker and returns to Read mode.
    const dueBtnB = paneB.querySelector('[data-task="t1"] [data-due-trigger]')!;
    await React.act(async () => {
      click(dueBtnB);
    });
    expect(paneB.querySelector('[data-task="t1"] [data-due-row="open"]')).not.toBeNull();

    await React.act(async () => {
      listRefA.current!.toggleRead();
    });
    expect(listRefA.current?.read).toBe(true);
    expect(listRefB.current?.read).toBe(true);
    expect(paneB.querySelector('[data-due-row]')).toBeNull();
    expect(paneB.querySelector('input[aria-label="Add a task"]')).toBeNull();

    await React.act(async () => {
      root.unmount();
    });
  });

  test('"Add a task" draft does not carry over when switching to another Todo in Edit mode', async () => {
    const other: Todo = {
      tags: [],
      bookmark: false,
      tasks: [{ id: 'o1', title: 'Other task', created: '2026-12-28T09:00' }],
    };
    const h = setup({
      'Plan.todo': writeTodo(sampleTodo),
      'Other.todo': writeTodo(other),
    });

    // Put both Todos into Edit mode.
    await h.render('Plan.todo');
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    await h.render('Other.todo');
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    await h.render('Plan.todo');

    // Type an unsubmitted task in Plan.todo, then switch to Other.todo (still in Edit mode).
    const planAdder = h.container.querySelector('input[aria-label="Add a task"]')!;
    await React.act(async () => {
      changeValue(planAdder, 'Belongs to Plan');
    });
    await h.render('Other.todo');

    // Other.todo gets a fresh empty "Add a task" field and switching it to Read mode adds nothing.
    const otherAdder = h.container.querySelector('input[aria-label="Add a task"]')!;
    expect(otherAdder.value).toBe('');
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    expect(h.todos.get('Other.todo')!.todo.tasks.map((t) => t.title)).toEqual(['Other task']);

    await h.unmount();
  });

  test('Read mode keeps locked Title out of Tab order and lets Escape put the Todo away', async () => {
    const h = setup({ 'Plan.todo': writeTodo(sampleTodo) });
    await h.render('Plan.todo');

    const readTitle = h.container.querySelector('textarea[aria-label="Title"]')!;
    expect(readTitle.getAttribute('tabindex')).toBe('-1');
    const readEsc = keyDownOn(readTitle, 'Escape');
    expect(readEsc.defaultPrevented).toBe(false);

    // In Edit mode, Title returns to Tab order and Escape cancels typing without putting the Todo away.
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    const editTitle = h.container.querySelector('textarea[aria-label="Title"]')!;
    expect(editTitle.getAttribute('tabindex')).toBeNull();
    const editEsc = keyDownOn(editTitle, 'Escape');
    expect(editEsc.defaultPrevented).toBe(true);

    await h.unmount();
  });

  test('what "Add a task" holds becomes a Task on take() and when the Todo turns read-only, unless its file fails the check', async () => {
    const h = setup({
      'Plan.todo': writeTodo(sampleTodo),
      'Archive/Old.todo': writeTodo({
        tags: [],
        bookmark: false,
        tasks: [{ id: 'a1', title: 'Archived task', created: '2026-12-28T09:00' }],
      }),
      'Broken.todo': writeTodo(sampleTodo),
    });

    await h.render('Plan.todo');
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    const adder = h.container.querySelector('input[aria-label="Add a task"]')!;
    await React.act(async () => {
      changeValue(adder, 'Saved on close');
    });
    // Explicit take() (used when quitting or moving) adds the typed task and clears the field.
    await React.act(async () => {
      h.listRef.current!.take();
    });
    expect(adder.value).toBe('');
    expect(h.todos.get('Plan.todo')!.todo.tasks[0]?.title).toBe('Saved on close');

    // Type again, then switch to an archived Todo: Plan.todo still keeps what was typed in it.
    await React.act(async () => {
      changeValue(adder, 'Before switching to archive');
    });
    await h.render('Archive/Old.todo', { readOnly: true });
    expect(h.todos.get('Plan.todo')!.todo.tasks[0]?.title).toBe('Before switching to archive');
    expect(h.todos.get('Archive/Old.todo')!.todo.tasks.map((t) => t.title)).toEqual([
      'Archived task',
    ]);

    // The Todo turns read-only, as when its Folder is made the Archive in Settings: the text is kept.
    await h.render('Plan.todo');
    const adder2 = h.container.querySelector('input[aria-label="Add a task"]')!;
    await React.act(async () => {
      changeValue(adder2, 'Typed before');
    });
    await h.render('Plan.todo', { readOnly: true });
    expect(h.todos.get('Plan.todo')!.todo.tasks[0]?.title).toBe('Typed before');

    // The Todo's file is replaced by one that fails the check: nothing is written over that file.
    await h.render('Broken.todo');
    await React.act(async () => {
      h.listRef.current!.toggleRead();
    });
    await React.act(async () => {
      changeValue(h.container.querySelector('input[aria-label="Add a task"]')!, 'Too late');
    });
    const written = h.edits.length;
    await React.act(async () => h.todos.loaded('Broken.todo', '{ "version": 99 }'));
    expect(h.edits).toHaveLength(written);

    await h.unmount();
  });

  test('TaskPeek renders formatted web addresses in Details visually with tabIndex=-1 and does not open on click', async () => {
    dom = installDom(async () => writeTodo(sampleTodo));
    const root = createRoot(dom.container as unknown as Element);
    await React.act(async () => {
      root.render(
        React.createElement(TaskPeek, {
          path: 'Plan.todo',
          modified: 1,
          findFile: () => null,
        }),
      );
    });
    const links = findAll(dom.container, (n) => n.tagName === 'A');
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.getAttribute('tabindex')).toBe('-1');
      expect(link.className).toContain('text-lit');
      expect(link.className).toContain('underline');
      click(link);
    }
    expect(dom.openWebAddress).not.toHaveBeenCalled();

    await React.act(async () => {
      root.unmount();
    });
  });
});
