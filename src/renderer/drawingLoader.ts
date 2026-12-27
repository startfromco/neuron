/**
 * Loads the Drawing board chunk and reads a Drawing's text without `React.lazy` / `<Suspense>`,
 * avoiding React 19's 300 ms Suspense fallback throttle on the first Drawing of a session (#132)
 * while still never loading Excalidraw at launch.
 */
import { BLANK_DRAWING } from '../shared/notebook';
import type { autosave } from './autosave';

type DrawingSaver = Pick<ReturnType<typeof autosave>, 'save' | 'pending' | 'unsaved'>;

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

/**
 * Reads a Drawing's text after any save still due (or returns changes a failed save kept, or a
 * blank scene for a new unwritten Drawing). When `path` has no pending save of its own, starts
 * reading in parallel with `saver.save()` so disk I/O overlaps with loading the board chunk.
 */
export function readDrawingText(
  path: string,
  saver: DrawingSaver,
  unwritten: ReadonlySet<string>,
  read: (path: string) => Promise<string>,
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
