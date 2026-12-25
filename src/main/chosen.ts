import type { Copy } from './notebook';

/** What `attachFiles` made of the files chosen: the page's answer, and the copies it made. */
type Made = { names: string[]; failed: string[]; copies: Copy[] };
type Discard = (copies: readonly Copy[]) => Promise<void>;

type Choice<Page> = {
  page: Page;
  copies: Promise<Copy[]>;
  discard: Discard;
  /** Set once the choice is let go, when nothing said later counts: resolves with its copies deleted. */
  dropped?: Promise<void>;
};

/**
 * The files each page chose for a Task, kept until it says whether a Task took them. A page that goes
 * before it has said so (closed, reloaded or on another Notebook) can no longer say it, so the copies
 * made for it are deleted.
 */
export function chosenFiles<Page>() {
  const waiting = new Map<number, Choice<Page>>();
  let ids = 0;
  /** Lets go of one choice at once and deletes its copies; it is kept till they are gone, for `gone` to wait for. */
  const drop = (id: number, choice: Choice<Page>) =>
    (choice.dropped ??= choice.copies.then(choice.discard).finally(() => void waiting.delete(id)));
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
      const choice: Choice<Page> = { page, copies: Promise.resolve([]), discard };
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
        const { names, failed } = await making;
        return choice.dropped ? null : { id, names, failed };
      } catch (error) {
        waiting.delete(id);
        throw error;
      }
    },
    /** A Task of `page` took the files of choice `id`, or none did and their copies go. */
    async settle(page: Page, id: number, taken: boolean) {
      const choice = waiting.get(id);
      if (choice?.page !== page || choice.dropped) return;
      if (taken) waiting.delete(id);
      else await drop(id, choice);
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
