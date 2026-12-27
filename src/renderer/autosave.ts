import { Text } from '@codemirror/state';
import { movedPath } from '../shared/links';

const PAUSE = 1000;

/** A Drawing's scene: compared by `key`, serialized only when it is written. */
type Scene = { key: string; toString(): string };
type Doc = Text | Scene;

const same = (a: Doc, b: Doc) =>
  a instanceof Text ? b instanceof Text && a.eq(b) : !(b instanceof Text) && a.key === b.key;

/**
 * Autosave (spec section 16): writes a Note, or a Drawing (section 26), one second after typing stops, or at once on `save()`.
 * Writes only text that differs from what is on disk; a failed write keeps the text and is retried
 * on the next edit or save. A Note or Drawing whose file changed on disk since it was read or written
 * is not written: `write` resolves false and `onChangedOnDisk` takes it to the conflict path. A path
 * it resolves is where a new Drawing's first write landed: what is kept for the Drawing moves there.
 */
export function autosave(
  write: (path: string, text: string, expected?: string) => Promise<boolean | string>,
  onFailed: (failed: boolean) => void,
  onChangedOnDisk: (path: string) => void,
) {
  const onDisk = new Map<string, Doc>();
  const unsaved = new Map<string, Doc>();
  /** Paths left while a write was still in flight or pending; dropped from `onDisk` once `unsaved` drains. */
  const leaving = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve(true);
  let failed = false;
  /** The write under way: until it lands, its file may hold either text. */
  let writing: { path: string; doc: Doc } | undefined;
  /** The files being read to be changed (`follow`), and how many `exclusive` runs have ended. */
  const followed = new Set<{ path: string }>();
  let runs = 0;

  async function writeAll() {
    let ok = true;
    for (const [path, doc] of unsaved) {
      const was = onDisk.get(path);
      try {
        let at = path;
        if (!was || !same(doc, was)) {
          writing = { path, doc };
          const written = await write(path, doc.toString(), was?.toString());
          at = writing.path;
          if (written === false) {
            onChangedOnDisk(at);
            continue;
          }
          if (typeof written === 'string') moved(at, (at = written));
        }
        onDisk.set(at, doc);
        // A newer edit may have come in while writing; it stays for the next save.
        if (unsaved.get(at) === doc) {
          unsaved.delete(at);
          if (leaving.delete(at)) onDisk.delete(at);
        }
      } catch {
        ok = false;
      } finally {
        writing = undefined;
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

  /** `from` was renamed or moved to `to`, by Neuron or outside it: what is kept for it and everything under it moves too. */
  function moved(from: string, to: string) {
    for (const map of [onDisk, unsaved])
      for (const [path, doc] of [...map]) {
        const now = movedPath(path, from, to);
        if (now === path) continue;
        map.delete(path);
        map.set(now, doc);
      }
    for (const path of [...leaving]) {
      const now = movedPath(path, from, to);
      if (now === path) continue;
      leaving.delete(path);
      leaving.add(now);
    }
    if (writing) writing.path = movedPath(writing.path, from, to);
    for (const file of followed) file.path = movedPath(file.path, from, to);
  }

  /** Whether there are changes not yet written: against what is being written now, if anything is, as an undo made meanwhile is one. */
  function pending(path: string) {
    const doc = unsaved.get(path);
    const was = writing?.path === path && doc !== writing.doc ? writing.doc : onDisk.get(path);
    return !!doc && !(was && same(doc, was));
  }

  return {
    /** The text as read from disk, the baseline for "really changed". Unsaved text it replaces is dropped. */
    opened(path: string, doc: Doc) {
      leaving.delete(path);
      onDisk.set(path, doc);
      unsaved.delete(path);
    },
    /** The text last read or written, or undefined for a Note not opened. */
    saved(path: string) {
      const doc = onDisk.get(path);
      return doc instanceof Text ? doc : undefined;
    },
    /** The text last read or written, Note or Drawing. */
    text: (path: string) => onDisk.get(path)?.toString(),
    /** The changes not yet written, as text, or undefined when there are none. */
    unsaved(path: string) {
      return pending(path) ? unsaved.get(path)!.toString() : undefined;
    },
    /** The paths with changes not yet written. */
    pendingPaths: () => [...unsaved.keys()].filter(pending),
    /** A Note or Drawing was left or closed: once nothing of it is unsaved, its on-disk baseline is let go. */
    left(path: string) {
      if (!unsaved.has(path)) {
        leaving.delete(path);
        onDisk.delete(path);
      } else {
        leaving.add(path);
      }
    },
    /** A Note or Drawing stayed open (or came back): cancel any pending drop of its on-disk baseline. */
    stay(path: string) {
      leaving.delete(path);
    },
    pending,
    edited(path: string, doc: Doc) {
      leaving.delete(path);
      unsaved.set(path, doc);
      clearTimeout(timer);
      timer = setTimeout(() => void save(), PAUSE);
    },
    save,
    /** Saves now, then runs `run` with no save in between: a rename cannot race a write to the old path. */
    exclusive<T>(run: () => Promise<T>): Promise<T> {
      const done = save()
        .then(run)
        .finally(() => runs++);
      queue = done.then(
        () => true,
        () => true,
      );
      return done;
    },
    /**
     * Follows the file at `path` from before it is read until `end`: `path` is where it is by now, and
     * `changed` whether Neuron may have written or moved it since, so that what was read is old.
     */
    follow(path: string) {
      const file = { path };
      followed.add(file);
      const [was, ran] = [onDisk.get(path), runs];
      return {
        get path() {
          return file.path;
        },
        changed: () => file.path !== path || runs !== ran || onDisk.get(path) !== was,
        end: () => void followed.delete(file),
      };
    },
    moved,
  };
}

/** The `appState` a Drawing saves besides its elements: a change to any is a real change. */
type Saved = {
  viewBackgroundColor: string;
  gridSize: number;
  gridStep: number;
  gridModeEnabled: boolean;
};

/**
 * Excalidraw's `onChange` fires on every update, hover and scroll included. This passes only real
 * changes on to `saver`: a new `hashElementsVersion(elements)` or a new saved `appState` key. The
 * first call after `read(text)` is the scene read as `text`, the baseline. `serialize` is called
 * only when the scene is written, and once. Says whether it was a real change.
 */
export function drawingChanges(saver: ReturnType<typeof autosave>, path: string) {
  let key: string | undefined;
  let read = '';
  let baseline: Scene | undefined;
  const changed = (hash: number, state: Saved, serialize: () => string) => {
    const now = [
      hash,
      state.viewBackgroundColor,
      state.gridSize,
      state.gridStep,
      state.gridModeEnabled,
    ].join(' ');
    if (now === key) return false;
    const real = key !== undefined;
    if (!real) {
      const text = read; // the file, so a write checks it is unchanged
      // Shown from changes a failed save kept: they stay unsaved until a retry writes them.
      if (saver.pending(path)) {
        baseline = undefined;
        saver.stay(path);
      } else {
        baseline = { key: now, toString: () => text };
        saver.opened(path, baseline);
      }
    } else {
      baseline = undefined;
      let text: string | undefined;
      saver.edited(path, { key: now, toString: () => (text ??= serialize()) });
    }
    key = now;
    return real;
  };
  /** `text` was read from the file: the next call is its scene. */
  changed.read = (text: string) => {
    read = text;
    key = undefined;
    baseline = undefined;
  };
  /** Called when the Drawing board effect enters (including StrictMode remount): clears leaving and restores a clean baseline. */
  changed.enter = () => {
    saver.stay(path);
    if (baseline && !saver.pending(path) && saver.text(path) === undefined) {
      saver.opened(path, baseline);
    }
  };
  return changed;
}
