import { stat } from 'node:fs/promises';
import type { ListedNotebook } from '../shared/notebook';
import type { registry } from './registry';

const folderThere = (folder: string) =>
  stat(folder).then(
    (found) => found.isDirectory(),
    () => false,
  );

/**
 * The rows of the Right sidebar's Notebooks, from what was last seen of each folder: asking for them
 * reads nothing and waits on no drive. `look` goes and sees, each Notebook on its own, so one whose
 * drive does not answer holds back no other: until it does, it is not listed. `changed` is called
 * whenever a look found something new.
 */
export function listedNotebooks({
  notebooks,
  avatarOf,
  changed,
}: {
  notebooks: ReturnType<typeof registry>;
  /** Reads a Notebook's Avatar Setting. */
  avatarOf: (notebook: string) => Promise<string>;
  changed: () => void;
}) {
  const seen = new Map<string, { there: boolean; avatar: string }>();
  /** The look under way at each Notebook, and those to look at once more after it. */
  const looking = new Map<string, Promise<void>>();
  const again = new Set<string>();

  const sees = (notebook: string, there: boolean, avatar: string) => {
    const was = seen.get(notebook);
    seen.set(notebook, { there, avatar });
    if ((was?.there ?? false) !== there || (was?.avatar ?? '') !== avatar) changed();
  };
  async function lookOnce(notebook: string) {
    const there = await folderThere(notebook);
    sees(notebook, there, seen.get(notebook)?.avatar ?? '');
    if (there) sees(notebook, there, await avatarOf(notebook));
  }
  function lookAt(notebook: string) {
    const under = looking.get(notebook);
    if (under) {
      again.add(notebook);
      return under;
    }
    const look = (async () => {
      do {
        again.delete(notebook);
        await lookOnce(notebook).catch(() => {}); // as last seen
      } while (again.has(notebook));
      looking.delete(notebook);
    })();
    looking.set(notebook, look);
    return look;
  }

  return {
    /** Looks at every Registered Notebook's folder and Avatar; resolves once all have answered. */
    look: async () => {
      await Promise.all((await notebooks.load()).notebooks.map(lookAt));
    },
    /** The rows of the window showing `showing`, whose own Avatar the window knows better. */
    list: async (showing: string): Promise<ListedNotebook[]> =>
      (await notebooks.listed(showing, (notebook) => seen.get(notebook)?.there ?? false)).map(
        (row) => ({ ...row, avatar: seen.get(row.path)?.avatar ?? '' }),
      ),
  };
}
