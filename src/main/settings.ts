import { watch } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  earlierTheme,
  readSettings,
  VERSION,
  type Loaded,
  type Settings,
} from '../shared/settings';

/** Each settings file's latest save: a save reads, changes and replaces the whole file, so the next waits. */
const saving = new Map<string, Promise<void>>();

/**
 * A Notebook's `.neuron/settings.json`. Only that exact name is read, so Conflicted copies beside
 * it are ignored; when two Macs save at once the last save wins.
 */
export function notebookSettings(notebook: string) {
  const dir = join(notebook, '.neuron');
  const file = join(dir, 'settings.json');

  // No file reads as none; one that is there but cannot be read reads as invalid, so it is never overwritten.
  const text = () =>
    readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) =>
      error.code === 'ENOENT' ? undefined : '',
    );

  /**
   * Reads the file and creates `.neuron` and the special folders it names, if missing. A file that
   * cannot be read names no folders: the defaults it runs on are not made on disk.
   */
  async function load(): Promise<Loaded> {
    const loaded = readSettings(await text());
    const { attachmentFolder, archiveFolder, trashFolder } = loaded.settings;
    const named =
      loaded.problem === 'invalid' ? [] : [attachmentFolder, archiveFolder, trashFolder];
    for (const name of ['.neuron', ...named])
      await mkdir(join(notebook, name), { recursive: true });
    return loaded;
  }

  async function write(changes: Partial<Settings>): Promise<Loaded> {
    const current = await text();
    const { problem } = readSettings(current);
    if (problem) throw new Error(`Settings not saved: the file is ${problem}`);
    const raw = current === undefined ? { version: VERSION } : JSON.parse(current);
    await mkdir(dir, { recursive: true });
    const temp = join(dir, '.settings.json.saving');
    // A file from before the built-in Themes had names takes the name it shows under, once.
    const theme = current === undefined ? undefined : earlierTheme(raw);
    const next = { ...raw, ...(theme && { theme }), ...changes };
    await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
    await rename(temp, file);
    return load();
  }

  return {
    load,

    /**
     * Writes `changes` over the file's keys, keeping every other key. Refuses a file it cannot read
     * safely. Saves made at once land one after another, in the order made.
     */
    save(changes: Partial<Settings>): Promise<Loaded> {
      const saved = (saving.get(file) ?? Promise.resolve()).then(() => write(changes));
      const settled = saved.then(
        () => {},
        () => {},
      );
      saving.set(file, settled);
      // The last save forgets itself once done, so the map holds only Notebooks mid-save.
      void settled.then(() => saving.get(file) === settled && saving.delete(file));
      return saved;
    },

    /** Calls `changed` each time the file is saved, by Neuron, by hand or by sync. Returns a function that stops it. */
    watch(changed: (loaded: Loaded) => void) {
      // Watch the folder, not the file: editors and sync replace the file, which ends a file watch.
      // A save may arrive as several events, the first on a half-written file: read once they settle.
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Reads can finish out of order: only the latest is passed on, so an older one never lands last.
      let reads = 0;
      const watcher = watch(dir, (_event, name) => {
        if (name !== 'settings.json') return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const read = ++reads;
          void load().then(
            (loaded) => read === reads && changed(loaded),
            () => {},
          );
        }, 50);
      });
      return () => {
        clearTimeout(timer);
        watcher.close();
      };
    },
  };
}
