import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { BLANK_DRAWING } from '../shared/notebook';
import {
  NEURON_RESTORED,
  NEURON_RESTORED_KEY,
  drawingBoardLoader,
  loadColdDrawing,
  measureViewport,
  parseDrawingJson,
  prepareDrawingScene,
  readDrawingText,
  useDrawingBoard,
  type DrawingBoardLoader,
  type DrawingBoardState,
  type DrawingSource,
} from './drawingLoader';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const makeSource = (overrides?: Partial<DrawingSource>): DrawingSource => ({
  saver: {
    save: vi.fn<() => Promise<boolean>>(async () => true),
    pending: vi.fn<(path: string) => boolean>(() => false),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  },
  unwritten: new Set<string>(),
  read: vi.fn<(path: string) => Promise<string>>(async () => '{"elements":[]}'),
  ...overrides,
});

/** Minimal DOM container sufficient for React 19 `createRoot` + `act` hook tests in Node. */
function installDom() {
  const prev = {
    act: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    HTMLIFrameElement: (globalThis as Record<string, unknown>).HTMLIFrameElement,
  };
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  class FakeIFrame {}
  (globalThis as Record<string, unknown>).HTMLIFrameElement = FakeIFrame;
  type FakeNode = {
    nodeType: number;
    nodeName: string;
    tagName: string;
    ownerDocument: unknown;
    childNodes: FakeNode[];
    parentNode: FakeNode | null;
    style: Record<string, string>;
    nodeValue?: string;
    addEventListener: () => void;
    removeEventListener: () => void;
    attachEvent: () => void;
    detachEvent: () => void;
    appendChild: (c: FakeNode) => FakeNode;
    removeChild: (c: FakeNode) => FakeNode;
    insertBefore: (c: FakeNode, ref: FakeNode | null) => FakeNode;
  };
  const makeNode = (tag: string, doc: unknown): FakeNode => {
    const n: FakeNode = {
      nodeType: tag === '#text' ? 3 : 1,
      nodeName: tag.toUpperCase(),
      tagName: tag.toUpperCase(),
      ownerDocument: doc,
      childNodes: [],
      parentNode: null,
      style: {},
      addEventListener() {},
      removeEventListener() {},
      attachEvent() {},
      detachEvent() {},
      appendChild(c) {
        c.parentNode = n;
        n.childNodes.push(c);
        return c;
      },
      removeChild(c) {
        const i = n.childNodes.indexOf(c);
        if (i >= 0) n.childNodes.splice(i, 1);
        c.parentNode = null;
        return c;
      },
      insertBefore(c, ref) {
        c.parentNode = n;
        const i = ref ? n.childNodes.indexOf(ref) : -1;
        if (i >= 0) n.childNodes.splice(i, 0, c);
        else n.childNodes.push(c);
        return c;
      },
    };
    return n;
  };
  const doc: Record<string, unknown> = {
    nodeType: 9,
    nodeName: '#document',
    defaultView: globalThis,
    activeElement: null,
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag: string) => makeNode(tag, doc),
    createTextNode: (t: string) => Object.assign(makeNode('#text', doc), { nodeValue: t }),
    createComment: (t: string) =>
      Object.assign(makeNode('#comment', doc), { nodeType: 8, nodeValue: t }),
  };
  doc.documentElement = makeNode('html', doc);
  doc.body = makeNode('body', doc);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: globalThis });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  Object.defineProperty(globalThis, 'Node', {
    configurable: true,
    value: {
      ELEMENT_NODE: 1,
      TEXT_NODE: 3,
      COMMENT_NODE: 8,
      DOCUMENT_NODE: 9,
      DOCUMENT_FRAGMENT_NODE: 11,
    },
  });
  return {
    container: (doc.createElement as (tag: string) => FakeNode)('div') as unknown as Element,
    cleanup() {
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prev.act;
      (globalThis as Record<string, unknown>).HTMLIFrameElement = prev.HTMLIFrameElement;
      Object.defineProperty(globalThis, 'window', { configurable: true, value: prev.window });
      Object.defineProperty(globalThis, 'document', { configurable: true, value: prev.document });
      Object.defineProperty(globalThis, 'Node', { configurable: true, value: prev.Node });
    },
  };
}

test('NEURON_RESTORED is a global Symbol keyed by NEURON_RESTORED_KEY', () => {
  expect(typeof NEURON_RESTORED).toBe('symbol');
  expect(NEURON_RESTORED).toBe(Symbol.for(NEURON_RESTORED_KEY));
  expect(NEURON_RESTORED_KEY).toBe('neuron.excalidraw.restored');
});

test('the board loader stays idle until asked, then caches the module for warm opens', async () => {
  const Board = () => null;
  const pending = deferred<{ default: typeof Board }>();
  const load = vi.fn<() => Promise<{ default: typeof Board }>>(() => pending.promise);
  const loader = drawingBoardLoader(load);

  expect(load).not.toHaveBeenCalled();
  expect(loader.current()).toBeUndefined();

  const first = loader.loadBoard();
  const second = loader.loadBoard();
  expect(load).toHaveBeenCalledTimes(1);

  pending.resolve({ default: Board });
  expect(await first).toBe(Board);
  expect(await second).toBe(Board);
  expect(loader.current()).toBe(Board);
  expect(await loader.loadBoard()).toBe(Board);
  expect(load).toHaveBeenCalledTimes(1);
});

test('a failed board load can be retried on the next open', async () => {
  const Board = () => null;
  const load = vi
    .fn<() => Promise<{ default: typeof Board }>>()
    .mockRejectedValueOnce(new Error('chunk failed'))
    .mockResolvedValueOnce({ default: Board });
  const loader = drawingBoardLoader(load);

  await expect(loader.loadBoard()).rejects.toThrow('chunk failed');
  expect(loader.current()).toBeUndefined();
  expect(await loader.loadBoard()).toBe(Board);
  expect(loader.current()).toBe(Board);
});

test('a clean Drawing starts reading in parallel with saver.save()', async () => {
  const saving = deferred<boolean>();
  const reading = deferred<string>();
  const source = makeSource({
    saver: {
      save: vi.fn<() => Promise<boolean>>(() => saving.promise),
      pending: vi.fn<(path: string) => boolean>(() => false),
      unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
    },
    read: vi.fn<(path: string) => Promise<string>>(() => reading.promise),
  });

  const result = readDrawingText('Sketch.excalidraw', source);
  expect(source.saver.save).toHaveBeenCalledTimes(1);
  // Read starts immediately without waiting for save() to resolve.
  expect(source.read).toHaveBeenCalledWith('Sketch.excalidraw');

  reading.resolve('{"type":"excalidraw"}');
  saving.resolve(true);
  expect(await result).toBe('{"type":"excalidraw"}');
});

test('a Drawing with pending saves waits for saver.save() before reading disk', async () => {
  const saving = deferred<boolean>();
  const source = makeSource({
    saver: {
      save: vi.fn<() => Promise<boolean>>(() => saving.promise),
      pending: vi.fn<(path: string) => boolean>(() => true),
      unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
    },
    read: vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}'),
  });

  const result = readDrawingText('Sketch.excalidraw', source);
  expect(source.saver.save).toHaveBeenCalledTimes(1);
  expect(source.read).not.toHaveBeenCalled();

  saving.resolve(true);
  expect(await result).toBe('{"from":"disk"}');
  expect(source.read).toHaveBeenCalledTimes(1);
});

test('a Drawing whose failed save kept changes returns those changes instead of disk', async () => {
  const saving = deferred<boolean>();
  const source = makeSource({
    saver: {
      save: vi.fn<() => Promise<boolean>>(() => saving.promise),
      pending: vi.fn<(path: string) => boolean>(() => true),
      unsaved: vi.fn<(path: string) => string | undefined>(() => '{"from":"kept"}'),
    },
    read: vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}'),
  });

  const result = readDrawingText('Sketch.excalidraw', source);
  saving.resolve(false);
  expect(await result).toBe('{"from":"kept"}');
  expect(source.read).not.toHaveBeenCalled();
});

test('a clean Drawing that acquires unsaved changes while saver.save() is in flight returns post-save unsaved text', async () => {
  const saving = deferred<boolean>();
  let kept: string | undefined;
  const source = makeSource({
    saver: {
      save: vi.fn<() => Promise<boolean>>(() => saving.promise),
      pending: vi.fn<(path: string) => boolean>(() => false),
      unsaved: vi.fn<(path: string) => string | undefined>(() => kept),
    },
    read: vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}'),
  });

  const result = readDrawingText('Sketch.excalidraw', source);
  // While save() is running, an edit fails and remains in saver.unsaved(path).
  kept = '{"from":"post-save-unsaved"}';
  saving.resolve(false);
  expect(await result).toBe('{"from":"post-save-unsaved"}');
});

test('a new unwritten Drawing starts blank without reading disk', async () => {
  const source = makeSource({
    unwritten: new Set(['Untitled.excalidraw']),
    read: vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}'),
  });

  const text = await readDrawingText('Untitled.excalidraw', source);
  expect(text).toBe(BLANK_DRAWING);
  expect(source.read).not.toHaveBeenCalled();
});

test('a read failure that lands before saver.save() settles rejects cleanly', async () => {
  const saving = deferred<boolean>();
  const reading = deferred<string>();
  const source = makeSource({
    saver: {
      save: vi.fn<() => Promise<boolean>>(() => saving.promise),
      pending: vi.fn<(path: string) => boolean>(() => false),
      unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
    },
    read: vi.fn<(path: string) => Promise<string>>(() => reading.promise),
  });

  const result = readDrawingText('Missing.excalidraw', source);
  reading.reject(new Error('ENOENT'));
  // Let microtasks flush before save resolves so an unguarded rejection would surface.
  await Promise.resolve();
  saving.resolve(true);
  await expect(result).rejects.toThrow('ENOENT');
});

test('loadColdDrawing returns an error result when loadBoard rejects and succeeds on retry', async () => {
  const Board = () => null;
  const load = vi
    .fn<() => Promise<{ default: typeof Board }>>()
    .mockRejectedValueOnce(new Error('network error'))
    .mockResolvedValueOnce({ default: Board });
  const loader = drawingBoardLoader(load);
  const source = makeSource();

  const first = await loadColdDrawing('Plan.excalidraw', loader, source);
  expect(first).toEqual({ ok: false });

  // Reopening retries cleanly and returns both the loaded board and prefetched text.
  const second = await loadColdDrawing('Plan.excalidraw', loader, source);
  expect(second).toEqual({ ok: true, Component: Board, text: '{"elements":[]}' });
});

test('loadColdDrawing maps a Drawing read failure to text: null while still returning the loaded board', async () => {
  const Board = () => null;
  const loader = drawingBoardLoader(async () => ({ default: Board }));
  const source = makeSource({
    read: vi.fn<(path: string) => Promise<string>>(async () => {
      throw new Error('EACCES');
    }),
  });

  const result = await loadColdDrawing('Broken.excalidraw', loader, source);
  expect(result).toEqual({ ok: true, Component: Board, text: null });
});

test('measureViewport ignores null or zero-sized elements and returns positive dimensions', () => {
  expect(measureViewport(null)).toBeUndefined();
  expect(
    measureViewport({ getBoundingClientRect: () => ({ width: 0, height: 500 }) } as Element),
  ).toBeUndefined();
  expect(
    measureViewport({ getBoundingClientRect: () => ({ width: 834, height: 710 }) } as Element),
  ).toEqual({ width: 834, height: 710 });
});

test('parseDrawingJson validates top-level object, elements array items, and appState object', () => {
  expect(parseDrawingJson('not json')).toBeNull();
  expect(parseDrawingJson('[]')).toBeNull();
  expect(parseDrawingJson('{"elements":"bad"}')).toBeNull();
  expect(parseDrawingJson('{"elements":[null]}')).toBeNull();
  expect(parseDrawingJson('{"elements":[[]]}')).toBeNull();
  expect(parseDrawingJson('{"elements":[123]}')).toBeNull();
  expect(parseDrawingJson('{"appState":null}')).toBeNull();
  expect(parseDrawingJson('{"appState":[]}')).toBeNull();
  expect(parseDrawingJson('{"appState":"bad"}')).toBeNull();
  expect(parseDrawingJson('\uFEFF{"elements":[{"id":"1"}],"appState":{}}')).toEqual({
    elements: [{ id: '1' }],
    appState: {},
  });
});

test('prepareDrawingScene validates input, handles early returns, and cannot be spoofed by __neuronRestored in JSON', () => {
  const restore = vi.fn<
    (
      scene: Record<string, unknown>,
    ) => { elements: unknown[]; appState: Record<string, unknown> } & Record<string, unknown>
  >((scene) => ({
    ...scene,
    elements: scene.elements as unknown[],
    appState: (scene.appState as Record<string, unknown>) ?? {},
  }));
  const fitBounds = vi.fn<() => { scrollX: number; scrollY: number; zoom: { value: number } }>(
    () => ({ scrollX: 12, scrollY: 34, zoom: { value: 1.5 } }),
  );
  const ops = {
    restore,
    nonDeleted: (els: unknown) =>
      (els as Array<{ isDeleted?: boolean }>).filter((e) => !e.isDeleted),
    fitBounds,
  };

  expect(prepareDrawingScene('not json', { width: 800, height: 600 }, ops)).toBeNull();
  expect(
    prepareDrawingScene('{"elements":"corrupt"}', { width: 800, height: 600 }, ops),
  ).toBeNull();
  expect(prepareDrawingScene('{"elements":[null]}', { width: 800, height: 600 }, ops)).toBeNull();
  expect(
    prepareDrawingScene('{"elements":[],"appState":"bad"}', { width: 800, height: 600 }, ops),
  ).toBeNull();

  // Untrusted JSON carrying `"__neuronRestored": true` cannot spoof the Symbol sentinel on empty-elements early return.
  const spoofedEmpty = prepareDrawingScene(
    '{"__neuronRestored":true,"elements":[]}',
    { width: 800, height: 600 },
    ops,
  );
  expect(spoofedEmpty).not.toBeNull();
  expect(spoofedEmpty!.fitted).toBe(false);
  expect((spoofedEmpty!.data as Record<PropertyKey, unknown>)[NEURON_RESTORED]).toBeUndefined();
  expect(restore).not.toHaveBeenCalled();

  // Missing elements takes the same empty early return.
  const missingElements = prepareDrawingScene('{}', { width: 800, height: 600 }, ops);
  expect(missingElements!.fitted).toBe(false);
  expect(restore).not.toHaveBeenCalled();

  // Missing viewport restores and stamps NEURON_RESTORED without fitting bounds.
  const noViewport = prepareDrawingScene('{"elements":[{"id":"1"}]}', undefined, ops);
  expect(noViewport!.fitted).toBe(false);
  expect(restore).toHaveBeenCalledTimes(1);
  expect(fitBounds).not.toHaveBeenCalled();
  expect((noViewport!.data as Record<PropertyKey, unknown>)[NEURON_RESTORED]).toBe(true);

  // All-deleted elements restores and stamps NEURON_RESTORED without fitting bounds.
  restore.mockClear();
  const allDeleted = prepareDrawingScene(
    '{"elements":[{"id":"1","isDeleted":true}]}',
    { width: 800, height: 600 },
    ops,
  );
  expect(allDeleted!.fitted).toBe(false);
  expect(restore).toHaveBeenCalledTimes(1);
  expect(fitBounds).not.toHaveBeenCalled();
  expect((allDeleted!.data as Record<PropertyKey, unknown>)[NEURON_RESTORED]).toBe(true);

  // Throwing restore or fitBounds is caught cleanly and yields null.
  expect(
    prepareDrawingScene(
      '{"elements":[{"id":"1"}]}',
      { width: 800, height: 600 },
      {
        ...ops,
        restore: () => {
          throw new TypeError('bad element');
        },
      },
    ),
  ).toBeNull();
  expect(
    prepareDrawingScene(
      '{"elements":[{"id":"1"}]}',
      { width: 800, height: 600 },
      {
        ...ops,
        fitBounds: () => {
          throw new RangeError('bad bounds');
        },
      },
    ),
  ).toBeNull();

  // Valid scene (even with spoofed string key) runs restore(), pre-fits viewport, and stamps NEURON_RESTORED Symbol.
  restore.mockClear();
  fitBounds.mockClear();
  const ok = prepareDrawingScene(
    '{"__neuronRestored":true,"elements":[{"id":"1","type":"rectangle"}],"appState":{"viewBackgroundColor":"#ffffff"}}',
    { width: 800, height: 600 },
    ops,
  );
  expect(ok).not.toBeNull();
  expect(restore).toHaveBeenCalledTimes(1);
  expect(fitBounds).toHaveBeenCalledTimes(1);
  expect(ok!.fitted).toBe(true);
  expect(ok!.own).toBe('#ffffff');
  expect((ok!.data as Record<PropertyKey, unknown>)[NEURON_RESTORED]).toBe(true);
  expect(ok!.data.appState).toMatchObject({
    width: 800,
    height: 600,
    viewBackgroundColor: 'transparent',
    scrollX: 12,
    scrollY: 34,
    zoom: { value: 1.5 },
  });
});

describe('useDrawingBoard', () => {
  let dom: ReturnType<typeof installDom> | null = null;
  afterEach(() => {
    dom?.cleanup();
    dom = null;
  });

  function mount<T>(
    loader: DrawingBoardLoader<T>,
    source: DrawingSource,
    options?: { strict?: boolean },
  ) {
    dom = installDom();
    const host = {
      current: {
        getBoundingClientRect: () => ({ width: 900, height: 700 }),
      } as unknown as HTMLElement,
    };
    let latest: DrawingBoardState<T> = { status: 'idle' };
    const seen: DrawingBoardState<T>[] = [];
    function Harness({ drawing, tick: _tick }: { drawing: string | null; tick: number }) {
      const state = useDrawingBoard(drawing, loader, source, host);
      latest = state;
      seen.push(state);
      return null;
    }
    const root = createRoot(dom.container);
    let tick = 0;
    const render = async (drawing: string | null) => {
      const el = React.createElement(Harness, { drawing, tick: tick++ });
      await React.act(async () => {
        root.render(options?.strict ? React.createElement(StrictMode, null, el) : el);
      });
    };
    const unmount = async () => {
      await React.act(async () => {
        root.unmount();
      });
    };
    return {
      render,
      unmount,
      latest: () => latest,
      seen,
    };
  }

  test('cold loads chunk + text in parallel, exposes one-shot initialRead, and releases raw JSON when consumed', async () => {
    const Board = () => null;
    const chunk = deferred<{ default: typeof Board }>();
    const text = deferred<string>();
    const loader = drawingBoardLoader(() => chunk.promise);
    const source = makeSource({
      read: vi.fn<(path: string) => Promise<string>>(() => text.promise),
    });
    const h = mount(loader, source);

    await h.render(null);
    expect(h.latest()).toEqual({ status: 'idle' });

    await h.render('Plan.excalidraw');
    expect(h.latest()).toEqual({ status: 'loading' });
    expect(source.read).toHaveBeenCalledTimes(1);

    await React.act(async () => {
      chunk.resolve({ default: Board });
      text.resolve('{"elements":[{"id":"1"}]}');
    });

    const state = h.latest();
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') throw new Error('expected ready');
    expect(state.Component).toBe(Board);
    expect(state.initialRead?.path).toBe('Plan.excalidraw');
    expect(state.initialRead?.peek()).toEqual({
      path: 'Plan.excalidraw',
      text: '{"elements":[{"id":"1"}]}',
      viewport: { width: 900, height: 700 },
    });

    // Releasing drops the raw JSON string immediately so App retains 0 bytes.
    state.initialRead?.release();
    expect(state.initialRead?.peek()).toBeUndefined();
    await h.unmount();
  });

  test('stays in loading across unrelated re-renders when loadBoard resolves before readDrawingText (no duplicate read)', async () => {
    const Board = () => null;
    const chunk = deferred<{ default: typeof Board }>();
    const text = deferred<string>();
    const loader = drawingBoardLoader(() => chunk.promise);
    const read = vi.fn<(path: string) => Promise<string>>(() => text.promise);
    const source = makeSource({ read });
    const h = mount(loader, source);

    await h.render('Plan.excalidraw');
    expect(h.latest()).toEqual({ status: 'loading' });

    // Chunk settles BEFORE disk read finishes!
    await React.act(async () => {
      chunk.resolve({ default: Board });
    });
    expect(loader.current()).toBe(Board);

    // Unrelated parent re-render must NOT fall through to loader.current() with initialRead: undefined.
    await h.render('Plan.excalidraw');
    expect(h.latest()).toEqual({ status: 'loading' });
    expect(read).toHaveBeenCalledTimes(1);

    // Once text settles, transitions cleanly to ready with prefetched initialRead and still only 1 read.
    await React.act(async () => {
      text.resolve('{"elements":[]}');
    });
    const state = h.latest();
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') throw new Error('expected ready');
    expect(state.initialRead?.peek()?.text).toBe('{"elements":[]}');
    expect(read).toHaveBeenCalledTimes(1);
    await h.unmount();
  });

  test('reports error when chunk load fails and retries cleanly on reopen', async () => {
    const Board = () => null;
    const load = vi
      .fn<() => Promise<{ default: typeof Board }>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ default: Board });
    const loader = drawingBoardLoader(load);
    const source = makeSource();
    const h = mount(loader, source);

    await h.render('Plan.excalidraw');
    expect(h.latest()).toEqual({ status: 'error' });

    await h.render(null);
    expect(h.latest()).toEqual({ status: 'idle' });

    await h.render('Plan.excalidraw');
    const state = h.latest();
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') throw new Error('expected ready');
    expect(state.Component).toBe(Board);
    expect(load).toHaveBeenCalledTimes(2);
    await h.unmount();
  });

  test('warm open returns ready immediately on render without invoking read', async () => {
    const Board = () => null;
    const loader = drawingBoardLoader(async () => ({ default: Board }));
    await loader.loadBoard();
    const source = makeSource();
    const h = mount(loader, source);

    await h.render('Warm.excalidraw');
    expect(h.seen).toEqual([{ status: 'ready', Component: Board, initialRead: undefined }]);
    expect(source.read).not.toHaveBeenCalled();
    await h.unmount();
  });

  test('rapid A -> B -> A switch ignores stale loads and settles on the latest path', async () => {
    const Board = () => null;
    const chunk = deferred<{ default: typeof Board }>();
    const reads = new Map<string, ReturnType<typeof deferred<string>>[]>();
    const read = vi.fn<(path: string) => Promise<string>>((path: string) => {
      const d = deferred<string>();
      const list = reads.get(path) ?? [];
      list.push(d);
      reads.set(path, list);
      return d.promise;
    });
    const loader = drawingBoardLoader(() => chunk.promise);
    const source = makeSource({ read });
    const h = mount(loader, source);

    await h.render('A.excalidraw');
    await h.render('B.excalidraw');
    await h.render('A.excalidraw');

    // Stale A #1 and B settle first; latest A #2 settles last.
    await React.act(async () => {
      chunk.resolve({ default: Board });
      reads.get('A.excalidraw')![0]!.resolve('{"stale":"A1"}');
      reads.get('B.excalidraw')![0]!.resolve('{"stale":"B"}');
    });
    expect(h.latest()).toEqual({ status: 'loading' });

    await React.act(async () => {
      reads.get('A.excalidraw')![1]!.resolve('{"fresh":"A2"}');
    });
    const state = h.latest();
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') throw new Error('expected ready');
    expect(state.initialRead?.peek()?.text).toBe('{"fresh":"A2"}');
    await h.unmount();
  });

  test('unmounting mid-load cancels safely without updating state or retaining JSON', async () => {
    const Board = () => null;
    const chunk = deferred<{ default: typeof Board }>();
    const text = deferred<string>();
    const loader = drawingBoardLoader(() => chunk.promise);
    const source = makeSource({
      read: vi.fn<(path: string) => Promise<string>>(() => text.promise),
    });
    const h = mount(loader, source);

    await h.render('Plan.excalidraw');
    expect(h.latest()).toEqual({ status: 'loading' });
    const rendersBeforeUnmount = h.seen.length;

    await h.unmount();
    await React.act(async () => {
      chunk.resolve({ default: Board });
      text.resolve('{"elements":[]}');
    });
    expect(h.seen.length).toBe(rendersBeforeUnmount);
  });

  test('under StrictMode, cold-load initialRead survives double-render peek until released', async () => {
    const Board = () => null;
    const loader = drawingBoardLoader(async () => ({ default: Board }));
    const source = makeSource({
      read: vi.fn<(path: string) => Promise<string>>(async () => '{"strict":true}'),
    });
    const h = mount(loader, source, { strict: true });

    await h.render('Strict.excalidraw');
    const state = h.latest();
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') throw new Error('expected ready');
    // Multiple peeks during StrictMode double-render both see the prefetched text.
    expect(state.initialRead?.peek()?.text).toBe('{"strict":true}');
    expect(state.initialRead?.peek()?.text).toBe('{"strict":true}');
    state.initialRead?.release();
    expect(state.initialRead?.peek()).toBeUndefined();
    await h.unmount();
  });
});
