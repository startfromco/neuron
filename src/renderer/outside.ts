import { Transaction, type EditorState, type Text, type TransactionSpec } from '@codemirror/state';
import { kindOf, titleOf } from '../shared/notebook';
import type { autosave } from './autosave';

/** The quiet line for the Notes, Drawings and Todos at `paths`, whose text changed outside Neuron and now shows as it is on disk (spec section 16). */
export function updatedNotice(paths: readonly string[]): string {
  if (paths.length === 1) return `Changed elsewhere: “${titleOf(paths[0]!)}” is up to date.`;
  const kinds = new Set(paths.map(kindOf));
  const names = (
    [
      ['note', 'Notes'],
      ['drawing', 'Drawings'],
      ['todo', 'Todos'],
    ] as const
  ).flatMap(([kind, name]) => (kinds.has(kind) ? [name] : []));
  const what = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `Changed elsewhere: ${paths.length} ${what} are up to date.`;
}

/**
 * What an Open note does when its file changed on disk to `disk` (spec section 16), given the text
 * last read or written (`saved`). Null when there is nothing new: Neuron's own save. Otherwise `spec`
 * swaps in the disk version, changing only the part that differs so the cursor and scroll stay put,
 * and `conflict` is the unsaved typing it replaces, to keep as a Conflicted copy.
 */
export function diskChanged(
  state: EditorState,
  saved: Text | undefined,
  disk: string,
): { conflict: string | null; spec: TransactionSpec } | null {
  if (saved?.toString() === disk) return null;
  const doc = state.doc.toString();
  let start = 0;
  while (start < doc.length && start < disk.length && doc[start] === disk[start]) start++;
  let end = 0;
  while (
    end < doc.length - start &&
    end < disk.length - start &&
    doc[doc.length - 1 - end] === disk[disk.length - 1 - end]
  )
    end++;
  const changes = state.changes({
    from: start,
    to: doc.length - end,
    insert: disk.slice(start, disk.length - end),
  });
  return {
    conflict: saved && !state.doc.eq(saved) && doc !== disk ? doc : null,
    spec: {
      changes,
      // A cursor at the very start stays in the body, not in front of Frontmatter the disk version gained.
      selection: state.selection.map(changes, 1),
      annotations: Transaction.addToHistory.of(false),
      filter: false, // past the guard on the Frontmatter
    },
  };
}

/**
 * What the Drawing board does when its file now reads `disk` (spec section 26): nothing when that is
 * what Neuron last read or wrote. Otherwise it reloads, keeping the scene as a Conflicted copy first
 * when it has changes not yet written or is `busy` with a stroke in progress.
 */
export function drawingDiskChanged(
  saver: ReturnType<typeof autosave>,
  path: string,
  disk: string,
  busy: boolean,
): 'reload' | 'conflict' | null {
  if (saver.text(path) === disk) return null;
  return busy || saver.pending(path) ? 'conflict' : 'reload';
}

/**
 * A Drawing or Todo no longer on screen whose save was refused, or whose file changed, with changes still
 * unsaved (spec section 26): they are kept as a Conflicted copy through `keep`, as the board would,
 * and the file stays as it is on disk. Returns the copy's path, or null when nothing was kept; a
 * copy that fails leaves the changes unsaved rather than lose them.
 */
export async function leftJsonChanged(
  saver: ReturnType<typeof autosave>,
  path: string,
  read: (path: string) => Promise<string>,
  keep: (path: string, text: string) => Promise<string>,
): Promise<string | null> {
  const unsaved = saver.unsaved(path);
  if (unsaved === undefined) return null;
  const disk = await read(path).catch(() => null);
  if (disk === null || drawingDiskChanged(saver, path, disk, false) !== 'conflict') return null;
  const copy = await keep(path, unsaved).catch(() => null);
  if (copy === null) return null;
  saver.opened(path, { key: '', toString: () => disk });
  saver.left(path);
  return copy;
}
