import { link, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { Folder, Item } from '../shared/notebook';

const byName = (a: Item, b: Item) =>
  a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'folder' ? -1 : 1;

/**
 * The whole Notebook as Folders and Notes. Dot folders are never entered, at any depth, nor the
 * `hidden` folders at the root: the special folders under the names Settings give them.
 */
export async function readTree(
  notebook: string,
  hidden: string[] = [],
  path = '',
): Promise<Folder> {
  const entries = await readdir(join(notebook, path), { withFileTypes: true });
  const children = await Promise.all(
    entries.map(async (entry): Promise<Item | undefined> => {
      const child = path ? `${path}/${entry.name}` : entry.name;
      const skip = entry.name.startsWith('.') || (!path && hidden.includes(entry.name));
      if (entry.isDirectory() && !skip) return readTree(notebook, [], child);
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

/**
 * Saves `text` beside the Note at `path` as `<Title> (conflicted copy 2026-12-06).md` (spec section 16)
 * and returns its path. A copy already there is never overwritten: the next one is numbered.
 */
export async function writeConflictedCopy(
  notebook: string,
  path: string,
  text: string,
  day = new Date(),
): Promise<string> {
  noteFile(notebook, path);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  for (let n = 1; ; n++) {
    const copy = `${path.slice(0, -'.md'.length)} (conflicted copy ${date}${n > 1 ? ` ${n}` : ''}).md`;
    try {
      await writeFile(noteFile(notebook, copy), text, { flag: 'wx' });
      return copy;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}
