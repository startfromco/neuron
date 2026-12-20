import { watch } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { coloursOf, STOCK, themeOf } from '../shared/theme';
import { settingsIn } from './onboarding';

/** A Notebook's Theme files, `.neuron/themes/<name>.json`, as text by name. */
export function notebookThemes(notebook: string) {
  const neuron = join(notebook, '.neuron');
  const dir = join(neuron, 'themes');

  async function read(): Promise<Record<string, string>> {
    const names = await readdir(dir).catch(() => []);
    const files: Record<string, string> = {};
    for (const name of names.filter((n) => n.endsWith('.json'))) {
      const text = await readFile(join(dir, name), 'utf8').catch(() => undefined);
      if (text !== undefined) files[name.slice(0, -'.json'.length)] = text;
    }
    return files;
  }

  return {
    read,

    /** Calls `changed` each time a Theme file is added, saved or removed. Returns a function that stops it. */
    watch(changed: (files: Record<string, string>) => void) {
      // `.neuron`, not `themes`: the themes folder may not exist yet. Read once a save's events settle.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const watcher = watch(neuron, { recursive: true }, (_event, name) => {
        if (!name?.startsWith('themes')) return;
        clearTimeout(timer);
        timer = setTimeout(() => void read().then(changed), 50);
      });
      return () => {
        clearTimeout(timer);
        watcher.close();
      };
    },
  };
}

/**
 * The canvas a window on `notebook` shows before its page draws: its Theme's, so a light Notebook
 * never opens dark. Carbon's with no Notebook. `dark` is the Mac's, for a Theme file with both lists.
 * Reads only: creates nothing in the folder.
 */
export async function firstCanvas(notebook: string | null, dark: boolean) {
  if (!notebook) return coloursOf(STOCK, dark).colours.canvas;
  const [{ theme }, files] = await Promise.all([
    settingsIn(notebook),
    notebookThemes(notebook).read(),
  ]);
  return coloursOf(themeOf(theme, files).theme, dark).colours.canvas;
}
