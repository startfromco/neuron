import { createHash } from 'node:crypto';
import { kindOf } from '../shared/notebook';
import { fold } from '../shared/resolver';

/** What changed outside Neuron in one batch of file events, by the paths of Notes and Drawings. */
export type Changes = {
  /** Notes and Drawings added or changed. */
  changed: string[];
  removed: string[];
  /**
   * Notes and Drawings that disappeared as a file with identical contents appeared (spec section 23),
   * and online-only ones renamed by case only, whose `to` is in `online` too: never read.
   */
  moved: { from: string; to: string }[];
  /** Notes and Drawings that went or appeared online-only (spec section 16): never read, their downloads are fetched. */
  online: string[];
  /** Folders that appeared or disappeared (a rename is both), empty or not. */
  folders: string[];
};

/** What `Known.hashOf` gives for a Note or Drawing Neuron knows as online-only: no hash equals it. */
export const ONLINE_ONLY = 'online-only';

/** What a Note's or Drawing's contents are compared by. */
export const contentHash = (text: string) => createHash('sha1').update(text).digest('base64');

/**
 * Whether the detector looks at events at `path`: not in a dot folder, which holds no Notes Neuron
 * shows (Neuron's own `.neuron`, whose Settings and Themes it watches itself, and the default
 * Special folders included).
 */
export const watched = (path: string) => !path.split('/').some((part) => part.startsWith('.'));

/** How long the events must go quiet before the detector looks: a swap is two events close together. */
const QUIET = 100;

type Disk = {
  /** A file's text, or null when it is gone or not a file. */
  read: (path: string) => Promise<string | null>;
  /** The Notes and Drawings on disk anywhere under a Folder; null when it is not one, or gone. */
  linkablesUnder: (dir: string) => Promise<string[] | null>;
  /** Which of `paths` are online-only: reading one would download it. */
  online: (paths: string[]) => Promise<Set<string>>;
  /** When a file was last modified, as `stat` gives it, never reading it; null when it is gone or not a file. */
  modified?: (path: string) => Promise<number | null>;
  /** The path on disk of what `path` opens when it differs in case, so nothing is at `path` itself; else null. */
  otherCaseOf: (path: string) => Promise<string | null>;
};
type Known = {
  /** The hash of a Note's or Drawing's contents as Neuron last saw them, `ONLINE_ONLY` for one it knows is online-only, or undefined for one it has not seen. */
  hashOf: (path: string) => string | undefined;
  /** The hashes of what Neuron is writing to a Note or Drawing now, before `hashOf` has them. */
  writing: (path: string) => readonly string[];
  /** When a Note was modified as Neuron last saw its contents (`hashOf`); undefined when it cannot tell. */
  seenModified?: (path: string) => number | undefined;
  /**
   * Whether Neuron itself moved or wrote the Note at `path` since the detector last looked at it,
   * so its first look may take a modified time unchanged since (`seenModified`) for the contents
   * Neuron saw. Asking forgets it: a later look reads the file.
   */
  ownUnlooked?: (path: string) => boolean;
  /** The Notes and Drawings Neuron has seen under a Folder. */
  under: (dir: string) => string[];
  /** Whether Neuron lists an item at `path`, though it may not have seen its contents: a Drawing's it sees once opened. */
  listed?: (path: string) => boolean;
  /** Whether Neuron lists a Folder at `path`, undefined when it cannot tell; without it, whether it has seen anything under it. */
  folder?: (path: string) => boolean | undefined;
  /** How many of Neuron's own actions (a move, an archive, an undo) have begun. */
  ownBegun?: () => number;
  /** Resolves once none of Neuron's own actions is under way: the index knows what each did. */
  ownDone?: () => Promise<void>;
};

/**
 * Turns file events into Changes (spec section 16). A Note or Drawing counts as changed when its contents differ
 * from what Neuron last saw, not because an event fired, so Dropbox's repeated events and Neuron's own
 * saves (in `known`, from before each write) report nothing. Events are paths inside the Notebook, `/`-separated.
 */
export function changeDetector(
  disk: Disk,
  known: Known,
  /** Gets the changes, and the text of each changed Note and Drawing as read to compare it, so nothing reads it again. */
  report: (changes: Changes, texts: ReadonlyMap<string, string>) => Promise<void>,
) {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();

  /** The paths evented and not looked at yet, now taken to be. */
  function evented() {
    const events = new Set(pending);
    pending.clear();
    return events;
  }

  /**
   * Compares what the events touched once none of Neuron's own actions is under way, so a file it is
   * moving, or that the index has yet to be told of, is never taken for an outside change; again if one
   * began while it compared. What it finds gone may have moved, with the event of its new path still
   * to come (a move just after a save): it looks once more after a quiet time, with the events since.
   */
  async function look(events: Set<string>) {
    const waitedFor = new Set<string>();
    for (;;) {
      await known.ownDone?.();
      const begun = known.ownBegun?.();
      const { changes, texts } = await compare([...events]);
      if (known.ownBegun?.() !== begun) continue;
      if (changes.removed.some((path) => !waitedFor.has(path))) {
        for (const path of changes.removed) waitedFor.add(path);
        await new Promise((resolve) => setTimeout(resolve, QUIET));
        for (const path of evented()) events.add(path);
        continue;
      }
      if (Object.values(changes).some((list) => list.length)) await report(changes, texts);
      return;
    }
  }

  /**
   * The paths to look at for `events`, and those of them (`misnamed`) that open an item only because the
   * disk ignores case, as its old name does after a rename that changed only case (#268): nothing is
   * at such a path, and the item is looked at under its name on disk, whether or not that had an event.
   */
  async function named(events: string[]) {
    const paths = events.filter(watched);
    const names = await Promise.all(paths.map((path) => disk.otherCaseOf(path)));
    const misnamed = new Set(paths.filter((_, i) => names[i] !== null));
    // An accent may be stored one way in the event and another in the name: that is the same path.
    const having = new Set(paths.map((path) => path.normalize('NFC')));
    for (const name of names) {
      if (name === null || having.has(name.normalize('NFC'))) continue;
      having.add(name.normalize('NFC'));
      paths.push(name);
    }
    return { paths, misnamed };
  }

  async function compare(events: string[]) {
    const linkables = new Set<string>();
    const folders: string[] = [];
    const { paths, misnamed } = await named(events);
    for (const path of paths) {
      const now = misnamed.has(path) ? null : await disk.linkablesUnder(path);
      // A Folder may be named as a Note is (`v1.md`), so the name alone does not tell.
      if (kindOf(path) && now === null && !known.folder?.(path)) linkables.add(path);
      // A Folder added, removed or renamed reports only itself: look at every Note and Drawing in it, before and after.
      else {
        const before = known.under(path);
        if (misnamed.has(path)) for (const item of before) misnamed.add(item);
        for (const item of [...before, ...(now ?? [])]) linkables.add(item);
        const was = known.folder ? known.folder(path) : before.length > 0;
        // One Neuron cannot tell about is reported either way: walking or removing it again is harmless.
        if (was === undefined || was !== (now !== null)) folders.push(path);
      }
    }

    const added: { path: string; hash: string }[] = [];
    const changes: Changes = { changed: [], removed: [], moved: [], online: [], folders };
    const texts = new Map<string, string>();
    const gone = new Map<string, string | undefined>(); // path → its hash before, if seen
    const online = await disk.online([...linkables].filter((path) => !misnamed.has(path)));
    const onlineAt = new Map([...online].map((path) => [fold(path), path]));
    for (const path of linkables) {
      const was = known.hashOf(path);
      if (online.has(path)) {
        if (was !== ONLINE_ONLY) changes.online.push(path);
        continue;
      }
      // Moved or saved by Neuron and unmodified since, so it holds what Neuron saw: not read. Only
      // on the first look after it: another program can replace the contents and keep the modified
      // time (`cp -p`, `rsync -t`, a restore), so a later look reads the file.
      const left = known.ownUnlooked?.(path); // asked of every path, so a moved-from one is forgotten too
      if (misnamed.has(path)) {
        if (was === undefined && !known.listed?.(path)) continue;
        // Online-only, its contents cannot tell where it went, but its name does.
        const to = onlineAt.get(fold(path));
        if (to !== undefined && known.hashOf(to) === undefined)
          changes.moved.push({ from: path, to });
        else gone.set(path, was);
        continue;
      }
      const seenAt = was === undefined || !left ? undefined : known.seenModified?.(path);
      if (seenAt !== undefined && (await disk.modified?.(path)) === seenAt) continue;
      const writing = known.writing(path);
      const text = await disk.read(path);
      const hash = text === null ? undefined : contentHash(text);
      if (hash === was) {
        // Not read, and never seen: gone if it was listed, unless it is there and only cannot be read.
        if (text === null && known.listed?.(path) && (await disk.modified?.(path)) == null)
          gone.set(path, was);
        continue;
      }
      // Neuron's own save, read before it was recorded or recorded while this read.
      const own = (h: string) =>
        writing.includes(h) || h === known.hashOf(path) || known.writing(path).includes(h);
      if (hash !== undefined && own(hash)) continue;
      if (text !== null) texts.set(path, text);
      if (text === null) gone.set(path, was);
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
    return { changes, texts };
  }

  /** Looks at the paths evented so far; batches run one after another. */
  function flush() {
    clearTimeout(timer);
    // A batch that failed (a file unreadable mid-swap) does not stop the next. Its events are taken
    // at its turn, as the look before it may take them in.
    return (queue = queue.catch(() => {}).then(() => look(evented())));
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
