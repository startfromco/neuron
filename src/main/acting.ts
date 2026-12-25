import type { Listings } from '../shared/changes';
import type { Done, Moved } from '../shared/notebook';
import type { NotebookIndex } from './notebook-index';
import { stillMoved, why, type Links, type MovedAll } from './rename';

/** What an action asks of the Notebook index. */
type Index = Pick<NotebookIndex, 'ownWrites' | 'moved' | 'lostTrack'>;
type OwnWrites = ReturnType<NotebookIndex['ownWrites']>;
/** No change to any listing: the answer of an action the index could not follow, read again instead. */
const UNCHANGED: Listings = {
  notebook: { removed: [], put: [] },
  archive: { removed: [], put: [], folder: '' },
  trash: { removed: [], put: [], folder: '' },
};
/** An action: its moves made, and how to undo them. */
export type Action = (links: Links) => Promise<MovedAll>;

/**
 * Neuron's own actions that move or write (spec section 3), each Notebook keeping its last one's
 * undo for Command+Z in the Explorer, once. `tell` hears each answer, for the other windows on the
 * Notebook.
 */
export function actions<By>(tell: (notebook: string, done: Done, by: By) => void) {
  /** Each Notebook's last action: its writes are marked as Neuron's own from before each is written, as the action's were. */
  const undos = new Map<string, { run: () => Promise<Moved[]>; marks: OwnWrites }>();

  /**
   * Tells the index what moved and was written, ending the marks once it knows; answers with what
   * that changed. An index that could not follow it walks again when next asked, and the windows read
   * their listings again: what moved still moved.
   */
  async function answer(
    index: Index,
    notebook: string,
    by: By,
    moved: Moved[],
    marks: OwnWrites,
  ): Promise<Done> {
    let done: Done;
    try {
      done = { moved, listings: await index.moved(moved) };
    } catch {
      index.lostTrack();
      done = { moved, listings: UNCHANGED, reread: true };
    } finally {
      marks.end();
    }
    tell(notebook, done, by);
    return done;
  }

  return {
    /**
     * Runs `run`, keeping its undo. The index follows what moved and what was written, each write
     * known as Neuron's own from before it reached the disk; the answer is what that changed in the
     * listings, so the window walks nothing. A failure answers with what stayed moved and the reason,
     * for the quiet line.
     */
    async act(index: Index, notebook: string, by: By, run: Action): Promise<Done> {
      const marks = index.ownWrites();
      let done: Awaited<ReturnType<Action>>;
      try {
        done = await run(marks.links);
      } catch (error) {
        return {
          ...(await answer(index, notebook, by, stillMoved(error), marks)),
          error: why(error),
        };
      }
      undos.set(notebook, { run: done.undo, marks });
      const { moved, skipped } = done;
      return {
        ...(await answer(index, notebook, by, moved, marks)),
        ...(skipped ? { skipped } : {}),
      };
    },

    /** Undoes the Notebook's last action, once; null when there is none. */
    async undo(index: Index, notebook: string, by: By): Promise<Done | null> {
      const undo = undos.get(notebook);
      if (!undo) return null;
      undos.delete(notebook);
      undo.marks.again();
      let moved: Moved[];
      try {
        moved = await undo.run();
      } catch (error) {
        // What an undo partly done moved back.
        return {
          ...(await answer(index, notebook, by, stillMoved(error), undo.marks)),
          error: why(error),
        };
      }
      return answer(index, notebook, by, moved, undo.marks);
    },

    /** Forgets the Notebook's last action: what it would undo is gone. */
    forget: (notebook: string) => void undos.delete(notebook),
  };
}
