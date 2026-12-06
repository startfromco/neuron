import { readFile, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stateDir, writeJson } from './explorer-state';

export type Registry = {
  /** The Registered Notebooks' folders, in the order they were added. */
  notebooks: string[];
  /** The Notebooks whose windows were open, reopened at launch. */
  open: string[];
};

/** This Mac's list of Registered Notebooks, kept in `support/notebooks.json`. */
export function registry(support: string) {
  let data: Promise<Registry> | undefined;
  let saving = Promise.resolve();

  const load = () =>
    (data ??= readFile(join(support, 'notebooks.json'), 'utf8')
      .then((text) => JSON.parse(text) as Registry)
      .catch(() => ({ notebooks: [], open: [] })));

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
    /** Forgets the Notebook and its remembered state; its folder is untouched. */
    async remove(notebook: string) {
      await change((r) => {
        r.notebooks = r.notebooks.filter((n) => n !== notebook);
        r.open = r.open.filter((n) => n !== notebook);
      });
      await rm(stateDir(support, notebook), { recursive: true, force: true });
    },
    /** Points a moved Notebook at its new folder, keeping its remembered state. */
    async locate(from: string, to: string) {
      await rename(stateDir(support, from), stateDir(support, to)).catch(() => {}); // none saved yet
      await change((r) => {
        r.notebooks = r.notebooks.map((n) => (n === from ? to : n));
        r.open = r.open.map((n) => (n === from ? to : n));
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
