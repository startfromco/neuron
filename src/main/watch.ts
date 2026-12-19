import { createHash } from 'node:crypto';
import { kindOf } from '../shared/notebook';

/** What changed outside Neuron in one batch of file events, by the paths of Notes and Drawings. */
export type Changes = {
  /** Notes and Drawings added or changed. */
  changed: string[];
  removed: string[];
  /** Notes and Drawings that disappeared as a file with identical contents appeared (spec section 23). */
  moved: { from: string; to: string }[];
  /** Notes and Drawings Neuron knew that went online-only (spec section 16): out of Search, never read. */
  online: string[];
  /** Settings and Theme files under `.neuron/` whose contents changed. */
  settings: string[];
};

/** What a Note's or Drawing's contents are compared by. */
export const contentHash = (text: string) => createHash('sha1').update(text).digest('base64');

/** How long the events must go quiet before the detector looks: a swap is two events close together. */
const QUIET = 100;

type Disk = {
  /** A file's text, or null when it is gone or not a file. */
  read: (path: string) => Promise<string | null>;
  /** The Notes and Drawings on disk anywhere under a Folder; none when it is not one. */
  linkablesUnder: (dir: string) => Promise<string[]>;
  /** Which of `paths` are online-only: reading one would download it. */
  online: (paths: string[]) => Promise<Set<string>>;
};
type Known = {
  /** The hash of a Note's or Drawing's contents as Neuron last saw them, or undefined for one it has not seen. */
  hashOf: (path: string) => string | undefined;
  /** The hashes of what Neuron is writing to a Note or Drawing now, before `hashOf` has them. */
  writing: (path: string) => readonly string[];
  /** The Notes and Drawings Neuron has seen under a Folder. */
  under: (dir: string) => string[];
};

/**
 * Turns file events into Changes (spec section 16). A Note or Drawing counts as changed when its contents differ
 * from what Neuron last saw, not because an event fired, so Dropbox's repeated events and Neuron's own
 * saves (in `known`, from before each write) report nothing. Events are paths inside the Notebook, `/`-separated.
 */
export function changeDetector(
  disk: Disk,
  known: Known,
  report: (changes: Changes) => Promise<void>,
) {
  const pending = new Set<string>();
  const settingsSeen = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();

  async function look(events: string[]) {
    const linkables = new Set<string>();
    const settings: string[] = [];
    for (const path of events) {
      if (path.startsWith('.neuron/')) {
        const text = await disk.read(path);
        const hash = text === null ? undefined : contentHash(text);
        if (hash !== settingsSeen.get(path)) settings.push(path);
        if (hash === undefined) settingsSeen.delete(path);
        else settingsSeen.set(path, hash);
      } else if (path.split('/').some((part) => part.startsWith('.'))) continue;
      else if (kindOf(path)) linkables.add(path);
      // A Folder added, removed or renamed reports only itself: look at every Note and Drawing in it, before and after.
      else
        for (const item of [...known.under(path), ...(await disk.linkablesUnder(path))])
          linkables.add(item);
    }

    const added: { path: string; hash: string }[] = [];
    const changes: Changes = { changed: [], removed: [], moved: [], online: [], settings };
    const gone = new Map<string, string>(); // path → its hash before
    const online = await disk.online([...linkables]);
    for (const path of linkables) {
      const was = known.hashOf(path);
      if (online.has(path)) {
        if (was !== undefined) changes.online.push(path);
        continue;
      }
      const writing = known.writing(path);
      const text = await disk.read(path);
      const hash = text === null ? undefined : contentHash(text);
      if (hash === was) continue;
      // Neuron's own save, read before it was recorded or recorded while this read.
      const own = (h: string) =>
        writing.includes(h) || h === known.hashOf(path) || known.writing(path).includes(h);
      if (hash !== undefined && own(hash)) continue;
      if (text === null) gone.set(path, was!);
      else if (was === undefined) added.push({ path, hash: hash! });
      else changes.changed.push(path);
    }
    for (const note of added) {
      const from = [...gone].find(([, hash]) => hash === note.hash)?.[0];
      if (from === undefined) changes.changed.push(note.path);
      else {
        gone.delete(from);
        changes.moved.push({ from, to: note.path });
      }
    }
    changes.removed = [...gone.keys()];
    if (Object.values(changes).some((list) => list.length)) await report(changes);
  }

  /** Looks at the paths evented so far; batches run one after another. */
  function flush() {
    clearTimeout(timer);
    const events = [...pending];
    pending.clear();
    // A batch that failed (a file unreadable mid-swap) does not stop the next.
    return (queue = queue.catch(() => {}).then(() => look(events)));
  }

  return {
    event(path: string) {
      pending.add(path);
      clearTimeout(timer);
      timer = setTimeout(() => void flush().catch(() => {}), QUIET);
    },
    flush,
  };
}
