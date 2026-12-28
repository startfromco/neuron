/**
 * Loads the Drawing board chunk and reads a Drawing's text without `React.lazy` / `<Suspense>`,
 * avoiding React 19's 300 ms Suspense fallback throttle on the first Drawing of a session (#132)
 * while still never loading Excalidraw at launch.
 */
import { useEffect, useState, type RefObject } from 'react';
import { BLANK_DRAWING, objectOf } from '../shared/notebook';
import type { autosave } from './autosave';
import { ownBackground, shownBackground } from './boardLook';

/** Global Symbol key stamped on pre-restored Excalidraw `initialData` so untrusted JSON can never spoof it. */
export const NEURON_RESTORED_KEY = 'neuron.excalidraw.restored' as const;
/** Marker symbol read by the patched Excalidraw runtime (`scripts/excalidrawCanvas.ts`) to skip a duplicate `restore()`. */
export const NEURON_RESTORED = Symbol.for(NEURON_RESTORED_KEY);

type DrawingSaver = Pick<ReturnType<typeof autosave>, 'save' | 'pending' | 'unsaved'>;

/** Everything needed to read a Drawing's text: autosave state, unwritten paths, and disk reader. */
export type DrawingSource = {
  saver: DrawingSaver;
  unwritten: ReadonlySet<string>;
  read: (path: string) => Promise<string>;
};

export type Viewport = { width: number; height: number };

/** Single-use scene text & host size prefetched while the Drawing board chunk loaded. */
export type InitialDrawingRead = {
  path: string;
  text: string | null;
  viewport?: Viewport;
};

/**
 * Consumable box for prefetched Drawing text. `peek()` is safe across React `<StrictMode>`
 * double-renders; `release()` drops the raw JSON string immediately once `DrawingBoard` mounts so
 * `App` retains zero bytes of Drawing JSON.
 */
export type PrefetchedDrawing = {
  readonly path: string;
  peek: () => InitialDrawingRead | undefined;
  release: () => void;
};

function prefetchBox(initial: InitialDrawingRead): PrefetchedDrawing {
  let held: InitialDrawingRead | null = initial;
  return {
    path: initial.path,
    peek: () => held ?? undefined,
    release: () => {
      held = null;
    },
  };
}

/** Measures a host element's positive CSS box, or undefined when not laid out yet. */
export function measureViewport(el: Element | null): Viewport | undefined {
  const rect = el?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0
    ? { width: rect.width, height: rect.height }
    : undefined;
}

/**
 * Loads the Drawing board module on first demand and caches it for every later open.
 * A failed import clears its promise so the next open can try again.
 */
export function drawingBoardLoader<T>(load: () => Promise<{ default: T }>) {
  let loaded: T | undefined;
  let inflight: Promise<T> | undefined;

  return {
    /** The board component once loaded, or undefined before the first Drawing opens. */
    current: () => loaded,
    loadBoard(): Promise<T> {
      if (loaded) return Promise.resolve(loaded);
      inflight ??= load().then(
        ({ default: Board }) => (loaded = Board),
        (error: unknown) => {
          inflight = undefined;
          throw error;
        },
      );
      return inflight;
    },
  };
}

export type DrawingBoardLoader<T> = ReturnType<typeof drawingBoardLoader<T>>;

/**
 * Reads a Drawing's text after any save still due (or returns changes a failed save kept, or a
 * blank scene for a new unwritten Drawing). When `path` has no pending save of its own, starts
 * reading in parallel with `saver.save()` so disk I/O overlaps with loading the board chunk.
 */
export function readDrawingText(
  path: string,
  { saver, unwritten, read }: DrawingSource,
): Promise<string> {
  const saved = saver.save();
  if (unwritten.has(path)) return saved.then(() => saver.unsaved(path) ?? BLANK_DRAWING);
  if (saver.pending(path)) return saved.then(() => saver.unsaved(path) ?? read(path));

  const guarded = read(path).then(
    (text) => ({ ok: true as const, text }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  return saved.then(async () => {
    const kept = saver.unsaved(path);
    if (kept !== undefined) return kept;
    const result = await guarded;
    if (!result.ok) throw result.error;
    return result.text;
  });
}

/**
 * Cold-loads the Drawing board chunk and prefetches `path` in parallel. Returns `{ ok: false }`
 * when the board module itself fails to load (never swallowing the failure), and maps a read
 * failure to `text: null` so the board shows `"This Drawing can’t be read"`.
 */
export async function loadColdDrawing<T>(
  path: string,
  loader: DrawingBoardLoader<T>,
  source: DrawingSource,
): Promise<{ ok: true; Component: T; text: string | null } | { ok: false }> {
  const textPromise = readDrawingText(path, source).then(
    (text) => text,
    () => null,
  );
  try {
    const [Component, text] = await Promise.all([loader.loadBoard(), textPromise]);
    return { ok: true, Component, text };
  } catch {
    return { ok: false };
  }
}

export type DrawingBoardState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; Component: T; initialRead?: PrefetchedDrawing };

/**
 * Coordinates cold-loading Excalidraw with initial scene prefetch and warm opens for `drawing`.
 * On a warm open (`loader.current()` already cached and no cold load in flight), returns `ready`
 * immediately on render with zero extra effect roundtrip; on a cold-load module rejection, returns
 * `error` and retries on reopen.
 */
export function useDrawingBoard<T>(
  drawing: string | null,
  loader: DrawingBoardLoader<T>,
  source: DrawingSource,
  host: RefObject<HTMLElement | null>,
): DrawingBoardState<T> {
  const [cold, setCold] = useState<
    | { path: string; status: 'loading' }
    | { path: string; status: 'error' }
    | { path: string; status: 'ready'; Component: T; initialRead: PrefetchedDrawing }
    | null
  >(() => (drawing !== null && !loader.current() ? { path: drawing, status: 'loading' } : null));

  if (drawing === null) {
    if (cold !== null) setCold(null);
  } else if (cold?.path !== drawing) {
    if (!loader.current()) setCold({ path: drawing, status: 'loading' });
    else if (cold !== null) setCold(null);
  }

  useEffect(() => {
    if (drawing === null || loader.current()) return;
    let live = true;
    let box: PrefetchedDrawing | null = null;
    void loadColdDrawing(drawing, loader, source).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setCold({ path: drawing, status: 'error' });
        return;
      }
      box = prefetchBox({
        path: drawing,
        text: result.text,
        viewport: measureViewport(host.current),
      });
      setCold({
        path: drawing,
        status: 'ready',
        Component: result.Component,
        initialRead: box,
      });
    });
    return () => {
      live = false;
      box?.release();
    };
  }, [drawing, loader, source, host]);

  if (drawing === null) return { status: 'idle' };
  if (cold?.status === 'loading' && cold.path === drawing) return { status: 'loading' };
  const loaded = loader.current();
  if (loaded) {
    return {
      status: 'ready',
      Component: loaded,
      initialRead: cold?.status === 'ready' && cold.path === drawing ? cold.initialRead : undefined,
    };
  }
  if (cold?.status === 'error' && cold.path === drawing) return { status: 'error' };
  return { status: 'loading' };
}

/**
 * Parses a Drawing's JSON text and checks its top-level `elements` and `appState` shapes, or
 * returns `null` if malformed. Shared by initial scene preparation and outside-change reloads.
 */
export function parseDrawingJson<S extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
): S | null {
  const raw = objectOf(text);
  if (!raw) return null;
  if (raw.elements !== undefined && !Array.isArray(raw.elements)) return null;
  if (
    Array.isArray(raw.elements) &&
    raw.elements.some((el) => el === null || typeof el !== 'object' || Array.isArray(el))
  )
    return null;
  if (
    raw.appState !== undefined &&
    (raw.appState === null || typeof raw.appState !== 'object' || Array.isArray(raw.appState))
  )
    return null;
  return raw as S;
}

export type SceneOps<S extends Record<string, unknown>> = {
  restore: (scene: S) => S;
  nonDeleted: (elements: unknown) => readonly unknown[];
  fitBounds: (
    elements: readonly unknown[],
    appState: Record<string, unknown>,
  ) => { scrollX: number; scrollY: number; zoom: unknown };
};

/**
 * Validates and prepares a Drawing's JSON text for Excalidraw: checks `elements` and `appState`
 * shape, runs `restore` and viewport pre-fit inside `try/catch`, and returns `null` on any
 * malformed input so the board renders `"This Drawing can’t be read"` instead of throwing.
 */
export function prepareDrawingScene<S extends Record<string, unknown>>(
  text: string,
  viewport: Viewport | undefined,
  ops: SceneOps<S>,
): { data: S; fitted: boolean; own: string } | null {
  const scene = parseDrawingJson<S>(text);
  if (!scene) return null;

  const rawState = (scene.appState ?? {}) as Record<string, unknown>;
  const own = ownBackground(
    typeof rawState.viewBackgroundColor === 'string' ? rawState.viewBackgroundColor : undefined,
  );
  const viewBackgroundColor = shownBackground(own);
  const size =
    viewport && viewport.width > 0 && viewport.height > 0
      ? { width: viewport.width, height: viewport.height }
      : {};

  if (!Array.isArray(scene.elements) || scene.elements.length === 0) {
    return {
      data: { ...scene, appState: { ...rawState, ...size, viewBackgroundColor } } as S,
      fitted: false,
      own,
    };
  }

  try {
    const restored = ops.restore(scene);
    const restoredState = (restored.appState ?? {}) as Record<string, unknown>;
    const elements = ops.nonDeleted(restored.elements);
    if (!size.width || !elements.length) {
      return {
        data: {
          ...restored,
          appState: { ...restoredState, ...size, viewBackgroundColor },
          [NEURON_RESTORED]: true,
        } as S,
        fitted: false,
        own,
      };
    }
    const fit = ops.fitBounds(elements, {
      ...restoredState,
      ...size,
      offsetTop: 0,
      offsetLeft: 0,
    });
    return {
      data: {
        ...restored,
        appState: {
          ...restoredState,
          ...size,
          viewBackgroundColor,
          scrollX: fit.scrollX,
          scrollY: fit.scrollY,
          zoom: fit.zoom,
        },
        [NEURON_RESTORED]: true,
      } as S,
      fitted: true,
      own,
    };
  } catch {
    return null;
  }
}
