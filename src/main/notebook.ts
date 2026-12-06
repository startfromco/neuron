import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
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

/** The file of a Note. `path` comes from the renderer, so anything outside the Notebook or not a Note is refused. */
function noteFile(notebook: string, path: string) {
  const file = resolve(notebook, path);
  if (!path.endsWith('.md') || relative(notebook, file).split(sep)[0] === '..')
    throw new Error(`Not a Note in this Notebook: ${path}`);
  return file;
}

/** A Note's text. */
export async function readNote(notebook: string, path: string): Promise<string> {
  return readFile(noteFile(notebook, path), 'utf8');
}

/** Writes a Note beside itself, then renames over it, so sync or an agent never sees half a Note. */
export async function writeNote(notebook: string, path: string, text: string): Promise<void> {
  const file = noteFile(notebook, path);
  // A dot file that is not `.md`, so the Explorer never lists it.
  const temp = join(dirname(file), `.${basename(file)}.saving`);
  await writeFile(temp, text);
  await rename(temp, file);
}

/** Makes an empty Note, and its Folders; a Note already at `path` is left as it is. */
export async function createNote(notebook: string, path: string): Promise<void> {
  const file = noteFile(notebook, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, '', { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
}
