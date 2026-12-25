import type { Copy } from './notebook';

/** What `attachFiles` made of the files chosen: the page's answer, and the copies it made. */
type Made = { names: string[]; failed: string[]; copies: Copy[] };

type Choice<Page, Gone> = {
  page: Page;
  copies: Promise<Copy[]>;
  discard: (copies: readonly Copy[]) => Promise<Gone>;
  /** Set once the choice is let go, when nothing said later counts: resolves with its copies deleted. */
  dropped?: Promise<Gone>;
};

/**
 * The files each page chose for a Task, kept until it says whether a Task took them. A page that goes
 * before it has said so (closed, reloaded or on another Notebook) can no longer say it, so the copies
 * made for it are deleted. `Gone` is what deleting them answers.
 */
export function chosenFiles<Page, Gone = void>() {
  const waiting = new Map<number, Choice<Page, Gone>>();
  let ids = 0;
  /** Lets go of one choice at once and deletes its copies; it is kept till they are gone, for `gone` to wait for. */
  const drop = (id: number, choice: Choice<Page, Gone>) =>
    (choice.dropped ??= choice.copies.then(choice.discard).finally(() => void waiting.delete(id)));
  return {
    /**
     * Asks with `ask` and makes the files chosen Attachments with `attach`, whose copies `discard`
     * deletes. Answers what `attach` did, without the copies; null when cancelled or the page is gone.
     */
    async choose<M extends Made>(
      page: Page,
      ask: () => Promise<string[] | undefined>,
      attach: (chosen: string[]) => Promise<M>,
      discard: Choice<Page, Gone>['discard'],
    ): Promise<(Omit<M, 'copies'> & { id: number }) | null> {
      const id = ids++;
      const choice: Choice<Page, Gone> = { page, copies: Promise.resolve([]), discard };
      waiting.set(id, choice);
      try {
        const chosen = await ask();
        if (!chosen || choice.dropped) {
          waiting.delete(id);
          return null;
        }
        const making = attach(chosen);
        choice.copies = making.then(
          ({ copies }) => copies,
          () => [],
        );
        const { copies: _, ...made } = await making;
        return choice.dropped ? null : { ...made, id };
      } catch (error) {
        waiting.delete(id);
        throw error;
      }
    },
    /** A Task of `page` took the files of choice `id`, or none did and their copies go: answers with what `discard` did. */
    async settle(page: Page, id: number, taken: boolean): Promise<Gone | undefined> {
      const choice = waiting.get(id);
      if (choice?.page !== page || choice.dropped) return undefined;
      if (!taken) return drop(id, choice);
      waiting.delete(id);
      return undefined;
    },
    /**
     * `page` is gone: the copies no Task is known to have taken go, those still being made too. Only
     * for a page that can say no more: one that still can may have put the names in a Todo.
     */
    async gone(page: Page) {
      await Promise.all(
        [...waiting].map(([id, choice]) => choice.page === page && drop(id, choice)),
      );
    },
  };
}

/** What tells that a window's page goes: its WebContents. */
type Contents = {
  on(event: 'did-navigate' | 'render-process-gone', listener: () => void): unknown;
};
/**
 * Calls `gone` each time the page `contents` shows can say no more: it crashed, or another took its
 * place. While a reload is only starting the page still runs, and may be telling that a Task took
 * its files; all it said is heard before `did-navigate`.
 */
export function onPageGone(contents: Contents, gone: () => void) {
  contents.on('did-navigate', gone);
  contents.on('render-process-gone', gone);
}
