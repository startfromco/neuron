import {
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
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

const outside = (notebook: string, file: string) => relative(notebook, file).split(sep)[0] === '..';

/** The file of a Note. `path` comes from the renderer, so anything outside the Notebook or not a Note is refused. */
function noteFile(notebook: string, path: string) {
  const file = resolve(notebook, path);
  if (!path.endsWith('.md') || outside(notebook, file))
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

/** `folder` and `name` come from the renderer: a name that is empty, hidden or holds `/ : # ^ [ ] |`, or a Folder outside the Notebook, is refused. */
function check(notebook: string, folder: string, name: string) {
  if (!name || name.startsWith('.') || /[/:#^[\]|]/.test(name))
    throw new Error(`Not a name: ${name}`);
  if (outside(notebook, resolve(notebook, folder)))
    throw new Error(`Not in this Notebook: ${folder}`);
}

/** Tries `name`, then `name 2`, `name 3`… in `folder` until `make` finds none there. */
async function firstFree(
  notebook: string,
  folder: string,
  name: string,
  make: (file: string) => Promise<unknown>,
) {
  for (let n = 1; ; n++) {
    const path = (folder ? `${folder}/` : '') + (n === 1 ? name : `${name} ${n}`);
    try {
      await make(join(notebook, path));
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/** Writes a new Note with `text` in `folder`, making the Folder if need be, and returns its path. Written beside itself and linked into place, so it appears whole and never replaces a Note. */
export async function createNote(notebook: string, folder: string, title: string, text: string) {
  title = title.trim();
  check(notebook, folder, title);
  await mkdir(join(notebook, folder), { recursive: true }); // a Broken link may name Folders not made yet
  const temp = join(notebook, folder, `.${title}.creating`);
  await writeFile(temp, text);
  try {
    return await firstFree(notebook, folder, title, (file) => link(temp, `${file}.md`)).then(
      (path) => `${path}.md`,
    );
  } finally {
    await unlink(temp);
  }
}

/** Makes a new Folder and returns its path. */
export async function createFolder(notebook: string, parent: string, name: string) {
  name = name.trim();
  check(notebook, parent, name);
  return firstFree(notebook, parent, name, (dir) => mkdir(dir));
}

/** Renames the Note or Folder at `path` to `name` in its Folder and returns its new path; a clash gets " 2" appended. Never replaces anything. */
export async function renameItem(notebook: string, path: string, name: string) {
  name = name.trim();
  const note = path.endsWith('.md');
  const from = note ? noteFile(notebook, path) : resolve(notebook, path);
  const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')));
  if (!note && (!path || outside(notebook, from))) throw new Error(`Not in this Notebook: ${path}`);
  check(notebook, parent, name);
  await lstat(from); // a missing source fails here, not as a clash
  const free = await firstFree(notebook, parent, name, async (file) => {
    const to = note ? `${file}.md` : file;
    // A change of case only is the same file on a Mac's disk, not a clash.
    // shortcut: something made at `to` between this check and the rename is replaced; fine for one user.
    if (to.toLowerCase() !== from.toLowerCase() && (await lstat(to).catch(() => null)))
      throw Object.assign(new Error(`Exists: ${to}`), { code: 'EEXIST' });
    await rename(from, to);
  });
  return note ? `${free}.md` : free;
}
