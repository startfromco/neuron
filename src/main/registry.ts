import { readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stateDir, writeJson } from './explorer-state';

export type Registry = {
  /** The Registered Notebooks' folders, in the order they were added. */
  notebooks: string[];
  /** The Notebooks whose windows were open, reopened at launch. */
  open: string[];
  /** The Notebooks in the order they were last shown in, the latest first. */
  recent: string[];
};

/** How many Notebooks the Right sidebar lists, the one showing included. */
const LISTED = 3;
const unique = (notebooks: string[]) => [...new Set(notebooks)];
const isThere = (folder: string) =>
  stat(folder).then(
    (found) => found.isDirectory(),
    () => false,
  );

/** This Mac's list of Registered Notebooks, kept in `support/notebooks.json`. */
export function registry(support: string) {
  let data: Promise<Registry> | undefined;
  let saving = Promise.resolve();

  const load = () =>
    (data ??= readFile(join(support, 'notebooks.json'), 'utf8')
      .then((text) => {
        const saved = JSON.parse(text) as Registry;
        // A file from before the order was kept has no `recent`.
        const recent = Array.isArray(saved.recent) ? saved.recent : [];
        return { ...saved, recent: recent.filter((n) => typeof n === 'string') };
      })
      .catch(() => ({ notebooks: [], open: [], recent: [] })));

  // One write at a time, so the last change is the one on disk.
  async function change(edit: (r: Registry) => void) {
    edit(await load());
    const copy = structuredClone(await load());
    saving = saving.then(() => writeJson(support, 'notebooks.json', copy));
    await saving;
  }

  return {
    load,
    add: (notebook: string) =>
      change((r) => {
        if (!r.notebooks.includes(notebook)) r.notebooks.push(notebook);
      }),
    setOpen: (notebooks: string[]) => change((r) => void (r.open = notebooks)),
    /** Windows show these now: they go ahead of the rest, several at once in the order they were in. */
    showed: (notebooks: string[]) =>
      change((r) => {
        const order = unique([...r.recent, ...notebooks]);
        const now = new Set(notebooks);
        r.recent = [...order.filter((n) => now.has(n)), ...order.filter((n) => !now.has(n))];
      }),
    /**
     * The Right sidebar's Notebooks: the one `showing`, then the two shown last before it whose folders
     * are there. One never seen shown, as after an update from a Neuron that kept no order, comes after
     * those, in the order added.
     */
    async lastShown(showing: string): Promise<{ path: string; name: string; label: string }[]> {
      const { notebooks, recent } = await load();
      const known = unique([...notebooks, showing]);
      const names = labels(known);
      const listed = [showing];
      for (const n of unique([...recent, ...notebooks])) {
        if (listed.length === LISTED) break;
        if (n !== showing && notebooks.includes(n) && (await isThere(n))) listed.push(n);
      }
      return listed.map((path) => ({
        path,
        name: basename(path),
        label: names[known.indexOf(path)]!,
      }));
    },
    /** Forgets the Notebook and its remembered state; its folder is untouched. */
    async remove(notebook: string) {
      await change((r) => {
        r.notebooks = r.notebooks.filter((n) => n !== notebook);
        r.open = r.open.filter((n) => n !== notebook);
        r.recent = r.recent.filter((n) => n !== notebook);
      });
      await rm(stateDir(support, notebook), { recursive: true, force: true });
    },
    /** Points a moved Notebook at its new folder, keeping its remembered state. */
    async locate(from: string, to: string) {
      await rename(stateDir(support, from), stateDir(support, to)).catch(() => {}); // none saved yet
      await change((r) => {
        // Each once: `to` may be the folder of another Registered Notebook.
        const moved = (list: string[]) => unique(list.map((n) => (n === from ? to : n)));
        r.notebooks = moved(r.notebooks);
        r.open = moved(r.open);
        r.recent = moved(r.recent);
      });
    },
  };
}

/** Each Notebook's name in the menu: its folder's name, with its path when another shares it. */
export function labels(notebooks: string[]) {
  const names = notebooks.map((n) => basename(n));
  return notebooks.map((n, i) =>
    names.indexOf(names[i]!) === names.lastIndexOf(names[i]!) ? names[i]! : `${names[i]} — ${n}`,
  );
}
