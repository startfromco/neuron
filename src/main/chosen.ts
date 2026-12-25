import type { Copy } from './notebook';

/** What `attachFiles` made of the files chosen: the page's answer, and the copies it made. */
type Made = { names: string[]; failed: string[]; copies: Copy[] };
type Discard = (copies: readonly Copy[]) => Promise<void>;

/**
 * The files each page chose for a Task, kept until it says whether a Task took them. A page that goes
 * before it has said so (closed, reloaded or on another Notebook) can no longer say it, so the copies
 * made for it are deleted.
 */
export function chosenFiles<Page>() {
  const waiting = new Map<number, { page: Page; copies: Promise<Copy[]>; discard: Discard }>();
  let ids = 0;
  /** Lets go of one choice at once, so that nothing said later counts, and deletes its copies. */
  const drop = async (id: number) => {
    const choice = waiting.get(id);
    waiting.delete(id);
    if (choice) await choice.discard(await choice.copies);
  };
  return {
    /**
     * Asks with `ask` and makes the files chosen Attachments with `attach`, whose copies `discard`
     * deletes; null when cancelled or the page is gone.
     */
    async choose(
      page: Page,
      ask: () => Promise<string[] | undefined>,
      attach: (chosen: string[]) => Promise<Made>,
      discard: Discard,
    ) {
      const id = ids++;
      const choice = { page, copies: Promise.resolve<Copy[]>([]), discard };
      waiting.set(id, choice);
      try {
        const chosen = await ask();
        if (!chosen || !waiting.has(id)) {
          waiting.delete(id);
          return null;
        }
        const making = attach(chosen);
        choice.copies = making.then(
          ({ copies }) => copies,
          () => [],
        );
        const { names, failed } = await making;
        return waiting.has(id) ? { id, names, failed } : null;
      } catch (error) {
        waiting.delete(id);
        throw error;
      }
    },
    /** A Task of `page` took the files of choice `id`, or none did and their copies go. */
    async settle(page: Page, id: number, taken: boolean) {
      if (waiting.get(id)?.page !== page) return;
      if (taken) waiting.delete(id);
      else await drop(id);
    },
    /** `page` is gone: the copies no Task is known to have taken go, those still being made too. */
    async gone(page: Page) {
      const ids = [...waiting].flatMap(([id, choice]) => (choice.page === page ? [id] : []));
      await Promise.all(ids.map(drop));
    },
  };
}
