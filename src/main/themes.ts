import { watch } from 'node:fs';
import { mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { coloursOf, isBuiltIn, isReserved, sampleOf, STOCK, themeOf } from '../shared/theme';
import { withColour, type ThemeEdit } from '../shared/themeFile';
import { inTurn } from './in-turn';
import { settingsIn } from './onboarding';
import { replaceFile } from './replace-file';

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

    /**
     * Changes one colour of a Theme file that is there, keeping the rest of the file, and answers
     * with every Theme file. Changes made at once land one after another, in the order made.
     */
    setColour: ({ name, ...edit }: ThemeEdit): Promise<Record<string, string>> =>
      inTurn(dir, async () => {
        const files = await read();
        // Only a name the folder listed, so a name can never be a path out of it.
        const text = Object.hasOwn(files, name) && !isBuiltIn(name) ? files[name] : undefined;
        const next = text === undefined ? null : withColour(text, edit);
        if (next === null)
          throw new Error('the Theme file is missing, broken or from a newer Neuron');
        await replaceFile(join(dir, `${name}.json`), next, join(dir, '.theme.saving'));
        return { ...files, [name]: next };
      }),

    /** The themes folder, made if it is not there: where the Save dialog for a sample opens. */
    async makeFolder() {
      await mkdir(dir, { recursive: true });
      return dir;
    },

    /**
     * Saves the built-in Theme `builtIn` as a Theme file to edit, at the path `file` the person chose.
     * Answers null, or why it is refused: Neuron would ignore a file of that name in the themes folder.
     */
    async saveSample(builtIn: string, file: string): Promise<string | null> {
      const name = basename(file).replace(/\.json$/i, '');
      const [chosen, themes] = await Promise.all([realpath(dirname(file)), realpath(dir)]);
      if (chosen === themes) {
        if (isReserved(name))
          return `Neuron ignores a Theme file called “${name}”. Give it another name.`;
        if (!file.endsWith('.json'))
          return 'Neuron reads only Theme files whose name ends in .json.';
      }
      return inTurn(dir, async () => {
        await replaceFile(file, sampleOf(builtIn, name));
        return null;
      });
    },

    /** Calls `changed` each time a Theme file is added, saved or removed. Returns a function that stops it. */
    watch(changed: (files: Record<string, string>) => void) {
      // `.neuron`, not `themes`: the themes folder may not exist yet. Read once a save's events settle.
      let timer: ReturnType<typeof setTimeout> | undefined;
      let stopped = false;
      const watcher = watch(neuron, { recursive: true }, (_event, name) => {
        if (!name?.startsWith('themes')) return;
        clearTimeout(timer);
        // In turn with the saves, so files read before a save never reach the window after its answer.
        timer = setTimeout(
          () =>
            void inTurn(dir, async () => {
              const files = await read();
              if (!stopped) changed(files);
            }),
          50,
        );
      });
      return () => {
        stopped = true;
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
