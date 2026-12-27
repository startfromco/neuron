import { expect, test, vi } from 'vitest';
import { BLANK_DRAWING, NEURON_RESTORED } from '../shared/notebook';
import {
  drawingBoardLoader,
  loadColdDrawing,
  measureViewport,
  prepareDrawingScene,
  readDrawingText,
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
  const saver = {
    save: vi.fn<() => Promise<boolean>>(() => saving.promise),
    pending: vi.fn<(path: string) => boolean>(() => false),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  };
  const read = vi.fn<(path: string) => Promise<string>>(() => reading.promise);

  const result = readDrawingText('Sketch.excalidraw', saver, new Set(), read);
  expect(saver.save).toHaveBeenCalledTimes(1);
  // Read starts immediately without waiting for save() to resolve.
  expect(read).toHaveBeenCalledWith('Sketch.excalidraw');

  reading.resolve('{"type":"excalidraw"}');
  saving.resolve(true);
  expect(await result).toBe('{"type":"excalidraw"}');
});

test('a Drawing with pending saves waits for saver.save() before reading disk', async () => {
  const saving = deferred<boolean>();
  const saver = {
    save: vi.fn<() => Promise<boolean>>(() => saving.promise),
    pending: vi.fn<(path: string) => boolean>(() => true),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  };
  const read = vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}');

  const result = readDrawingText('Sketch.excalidraw', saver, new Set(), read);
  expect(saver.save).toHaveBeenCalledTimes(1);
  expect(read).not.toHaveBeenCalled();

  saving.resolve(true);
  expect(await result).toBe('{"from":"disk"}');
  expect(read).toHaveBeenCalledTimes(1);
});

test('a Drawing whose failed save kept changes returns those changes instead of disk', async () => {
  const saving = deferred<boolean>();
  const saver = {
    save: vi.fn<() => Promise<boolean>>(() => saving.promise),
    pending: vi.fn<(path: string) => boolean>(() => true),
    unsaved: vi.fn<(path: string) => string | undefined>(() => '{"from":"kept"}'),
  };
  const read = vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}');

  const result = readDrawingText('Sketch.excalidraw', saver, new Set(), read);
  saving.resolve(false);
  expect(await result).toBe('{"from":"kept"}');
  expect(read).not.toHaveBeenCalled();
});

test('a new unwritten Drawing starts blank without reading disk', async () => {
  const saver = {
    save: vi.fn<() => Promise<boolean>>(async () => true),
    pending: vi.fn<(path: string) => boolean>(() => false),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  };
  const read = vi.fn<(path: string) => Promise<string>>(async () => '{"from":"disk"}');

  const text = await readDrawingText(
    'Untitled.excalidraw',
    saver,
    new Set(['Untitled.excalidraw']),
    read,
  );
  expect(text).toBe(BLANK_DRAWING);
  expect(read).not.toHaveBeenCalled();
});

test('a read failure that lands before saver.save() settles rejects cleanly', async () => {
  const saving = deferred<boolean>();
  const reading = deferred<string>();
  const saver = {
    save: vi.fn<() => Promise<boolean>>(() => saving.promise),
    pending: vi.fn<(path: string) => boolean>(() => false),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  };
  const read = vi.fn<(path: string) => Promise<string>>(() => reading.promise);

  const result = readDrawingText('Missing.excalidraw', saver, new Set(), read);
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
  const saver = {
    save: vi.fn<() => Promise<boolean>>(async () => true),
    pending: vi.fn<(path: string) => boolean>(() => false),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  };
  const read = vi.fn<(path: string) => Promise<string>>(async () => '{"elements":[]}');

  const first = await loadColdDrawing('Plan.excalidraw', loader, saver, new Set(), read);
  expect(first).toEqual({ ok: false });

  // Reopening retries cleanly and returns both the loaded board and prefetched text.
  const second = await loadColdDrawing('Plan.excalidraw', loader, saver, new Set(), read);
  expect(second).toEqual({ ok: true, Component: Board, text: '{"elements":[]}' });
});

test('loadColdDrawing maps a Drawing read failure to text: null while still returning the loaded board', async () => {
  const Board = () => null;
  const loader = drawingBoardLoader(async () => ({ default: Board }));
  const saver = {
    save: vi.fn<() => Promise<boolean>>(async () => true),
    pending: vi.fn<(path: string) => boolean>(() => false),
    unsaved: vi.fn<(path: string) => string | undefined>(() => undefined),
  };
  const read = vi.fn<(path: string) => Promise<string>>(async () => {
    throw new Error('EACCES');
  });

  const result = await loadColdDrawing('Broken.excalidraw', loader, saver, new Set(), read);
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

test('prepareDrawingScene returns null for malformed JSON/elements/appState or throwing restore/fit instead of crashing', () => {
  const ops = {
    restore: (scene: Record<string, unknown>) => ({
      ...scene,
      elements: scene.elements as unknown[],
      appState: (scene.appState as Record<string, unknown>) ?? {},
    }),
    nonDeleted: (els: unknown) =>
      (els as Array<{ isDeleted?: boolean }>).filter((e) => !e.isDeleted),
    fitBounds: () => ({ scrollX: 12, scrollY: 34, zoom: { value: 1.5 } }),
  };

  expect(prepareDrawingScene('not json', { width: 800, height: 600 }, ops)).toBeNull();
  expect(
    prepareDrawingScene('{"elements":"corrupt"}', { width: 800, height: 600 }, ops),
  ).toBeNull();
  expect(prepareDrawingScene('{"elements":[null]}', { width: 800, height: 600 }, ops)).toBeNull();
  expect(
    prepareDrawingScene('{"elements":[],"appState":"bad"}', { width: 800, height: 600 }, ops),
  ).toBeNull();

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

  // Valid scene pre-fits viewport and stamps the shared NEURON_RESTORED flag.
  const ok = prepareDrawingScene(
    '{"elements":[{"id":"1","type":"rectangle"}],"appState":{"viewBackgroundColor":"#ffffff"}}',
    { width: 800, height: 600 },
    ops,
  );
  expect(ok).not.toBeNull();
  expect(ok!.fitted).toBe(true);
  expect(ok!.own).toBe('#ffffff');
  expect((ok!.data as Record<string, unknown>)[NEURON_RESTORED]).toBe(true);
  expect(ok!.data.appState).toMatchObject({
    width: 800,
    height: 600,
    viewBackgroundColor: 'transparent',
    scrollX: 12,
    scrollY: 34,
    zoom: { value: 1.5 },
  });
});
