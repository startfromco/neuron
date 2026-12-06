import { watch } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readSettings, VERSION, type Loaded, type Settings } from '../shared/settings';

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

  return {
    load,

    /** Writes `changes` over the file's keys, keeping every other key. Refuses a file it cannot read safely. */
    async save(changes: Partial<Settings>): Promise<Loaded> {
      const current = await text();
      const { problem } = readSettings(current);
      if (problem) throw new Error(`Settings not saved: the file is ${problem}`);
      const raw = current === undefined ? { version: VERSION } : JSON.parse(current);
      await mkdir(dir, { recursive: true });
      const temp = join(dir, '.settings.json.saving');
      await writeFile(temp, `${JSON.stringify({ ...raw, ...changes }, null, 2)}\n`);
      await rename(temp, file);
      return load();
    },

    /** Calls `changed` each time the file is saved, by Neuron, by hand or by sync. Returns a function that stops it. */
    watch(changed: (loaded: Loaded) => void) {
      // Watch the folder, not the file: editors and sync replace the file, which ends a file watch.
      // A save may arrive as several events, the first on a half-written file: read once they settle.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const watcher = watch(dir, (_event, name) => {
        if (name !== 'settings.json') return;
        clearTimeout(timer);
        timer = setTimeout(() => void load().then(changed, () => {}), 50);
      });
      return () => {
        clearTimeout(timer);
        watcher.close();
      };
    },
  };
}
