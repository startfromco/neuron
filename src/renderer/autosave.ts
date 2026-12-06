import type { Text } from '@codemirror/state';
import { movedPath } from '../shared/links';

const PAUSE = 1000;

/**
 * Autosave (spec section 16): writes a Note one second after typing stops, or at once on `save()`.
 * Writes only text that differs from what is on disk; a failed write keeps the text and is retried
 * on the next edit or save. A Note whose file changed on disk since it was read or written is not
 * written: `write` resolves false and `onChangedOnDisk` takes it to the conflict path.
 */
export function autosave(
  write: (path: string, text: string, expected?: string) => Promise<boolean>,
  onFailed: (failed: boolean) => void,
  onChangedOnDisk: (path: string) => void,
) {
  const onDisk = new Map<string, Text>();
  const unsaved = new Map<string, Text>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve(true);
  let failed = false;

  async function writeAll() {
    let ok = true;
    for (const [path, doc] of unsaved) {
      const was = onDisk.get(path);
      try {
        if (!was || !doc.eq(was))
          if (!(await write(path, doc.toString(), was?.toString()))) {
            onChangedOnDisk(path);
            continue;
          }
        onDisk.set(path, doc);
        // A newer edit may have come in while writing; it stays for the next save.
        if (unsaved.get(path) === doc) unsaved.delete(path);
      } catch {
        ok = false;
      }
    }
    if (failed !== !ok) onFailed((failed = !ok));
    return ok;
  }

  /** Writes every unsaved Note now. Saves run one after another. Resolves false if any failed. */
  function save() {
    clearTimeout(timer);
    return (queue = queue.then(writeAll));
  }

  return {
    /** The text as read from disk, the baseline for "really changed". Unsaved text it replaces is dropped. */
    opened(path: string, doc: Text) {
      onDisk.set(path, doc);
      unsaved.delete(path);
    },
    /** The text last read or written, or undefined for a Note not opened. */
    saved: (path: string) => onDisk.get(path),
    edited(path: string, doc: Text) {
      unsaved.set(path, doc);
      clearTimeout(timer);
      timer = setTimeout(() => void save(), PAUSE);
    },
    save,
    /** Saves now, then runs `run` with no save in between: a rename cannot race a write to the old path. */
    exclusive<T>(run: () => Promise<T>): Promise<T> {
      const done = save().then(run);
      queue = done.then(
        () => true,
        () => true,
      );
      return done;
    },
    /** `from` was renamed or moved to `to`, by Neuron or outside it: what is kept for it and everything under it moves too. */
    moved(from: string, to: string) {
      for (const map of [onDisk, unsaved])
        for (const [path, doc] of [...map]) {
          const now = movedPath(path, from, to);
          if (now === path) continue;
          map.delete(path);
          map.set(now, doc);
        }
    },
  };
}
