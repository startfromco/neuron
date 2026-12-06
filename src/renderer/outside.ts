import { Transaction, type EditorState, type Text, type TransactionSpec } from '@codemirror/state';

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
  return {
    conflict: saved && !state.doc.eq(saved) && doc !== disk ? doc : null,
    spec: {
      changes: { from: start, to: doc.length - end, insert: disk.slice(start, disk.length - end) },
      annotations: Transaction.addToHistory.of(false),
      filter: false, // past the guard on the Frontmatter
    },
  };
}
