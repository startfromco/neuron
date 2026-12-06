import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExplorerState, Folder, Tabs } from '../shared/notebook';

/**
 * The Explorer's state for one Notebook, kept on this Mac under `support`
 * (`~/Library/Application Support/Neuron`) and never synced.
 */
export function explorerState(support: string, notebook: string) {
  const dir = join(
    support,
    'Notebooks',
    createHash('sha256').update(notebook).digest('hex').slice(0, 16),
  );

  async function read<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(join(dir, name), 'utf8')) as T;
    } catch {
      return fallback; // missing or broken: the next rescan rewrites it
    }
  }

  // Write then rename, so a crash mid-write never leaves half a file.
  async function write(name: string, value: unknown) {
    await mkdir(dir, { recursive: true });
    const temp = join(dir, `${name}.tmp`);
    await writeFile(temp, JSON.stringify(value));
    await rename(temp, join(dir, name));
  }

  return {
    load: async (): Promise<ExplorerState> => ({
      tree: await read<Folder | null>('tree.json', null),
      unfolded: await read<string[]>('unfolded.json', []),
      ...(await read<Tabs>('tabs.json', { tabs: [], selected: null })),
    }),
    saveTree: (tree: Folder) => write('tree.json', tree),
    saveUnfolded: (paths: string[]) => write('unfolded.json', paths),
    saveTabs: (tabs: Tabs) => write('tabs.json', tabs),
  };
}
