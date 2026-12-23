import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Rectangle } from 'electron';
import type { ExplorerState, Folder, Tabs } from '../shared/notebook';
import { replaceFile } from './replace-file.ts'; // the bench loads this file in Node, which needs the extension

/** Where this Mac keeps one Notebook's own files under `support`: its remembered state and Search index. */
export const stateDir = (support: string, notebook: string) =>
  join(support, 'Notebooks', createHash('sha256').update(notebook).digest('hex').slice(0, 16));

/** Writes JSON then renames it into place, so a crash mid-write never leaves half a file. */
export async function writeJson(dir: string, name: string, value: unknown) {
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `${name}.${randomUUID()}.tmp`); // unique: two writes of one file may overlap
  await replaceFile(join(dir, name), JSON.stringify(value), temp);
}

/**
 * The Explorer's state for one Notebook, kept on this Mac under `support`
 * (`~/Library/Application Support/Neuron`) and never synced.
 */
export function explorerState(support: string, notebook: string) {
  const dir = stateDir(support, notebook);

  async function read<T>(name: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(join(dir, name), 'utf8')) as T;
    } catch {
      return fallback; // missing or broken: the next rescan rewrites it
    }
  }

  const write = (name: string, value: unknown) => writeJson(dir, name, value);

  return {
    load: async (): Promise<ExplorerState> => ({
      tree: await read<Folder | null>('tree.json', null),
      unfolded: await read<string[]>('unfolded.json', []),
      ...(await read<Tabs>('tabs.json', { tabs: [], selected: null })),
      width: await read<number>('width.json', 0.5),
    }),
    saveTree: (tree: Folder) => write('tree.json', tree),
    saveUnfolded: (paths: string[]) => write('unfolded.json', paths),
    saveTabs: (tabs: Tabs) => write('tabs.json', tabs),
    /** The first Pane's share of the window's width when split. */
    saveWidth: (width: number) => write('width.json', width),
    /** The window's size and position, in its normal state. */
    loadBounds: () => read<Rectangle | null>('window.json', null),
    saveBounds: (bounds: Rectangle) => write('window.json', bounds),
  };
}
