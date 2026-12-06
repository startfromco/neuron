import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import type { Folder, Item } from '../shared/notebook';

const byName = (a: Item, b: Item) =>
  a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1;

/** The whole Notebook as Folders and Notes. Dot folders are never entered, at any depth. */
export async function readTree(notebook: string, path = ''): Promise<Folder> {
  const entries = await readdir(join(notebook, path), { withFileTypes: true });
  const children = await Promise.all(
    entries.map(async (entry): Promise<Item | undefined> => {
      const child = path ? `${path}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !entry.name.startsWith('.')) return readTree(notebook, child);
      if (entry.isFile() && entry.name.endsWith('.md')) {
        const { mtimeMs } = await stat(join(notebook, child));
        return { kind: 'note', name: basename(entry.name, '.md'), path: child, modified: mtimeMs };
      }
    }),
  );
  return {
    kind: 'folder',
    name: basename(path),
    path,
    children: children.filter((item) => item !== undefined).sort(byName),
  };
}

/** A Note's text. `path` comes from the renderer, so anything outside the Notebook or not a Note is refused. */
export async function readNote(notebook: string, path: string): Promise<string> {
  const file = resolve(notebook, path);
  if (!path.endsWith('.md') || relative(notebook, file).split(sep)[0] === '..')
    throw new Error(`Not a Note in this Notebook: ${path}`);
  return readFile(file, 'utf8');
}
