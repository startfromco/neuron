import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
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

const pad = (n: number) => String(n).padStart(2, '0');

/** Local date and time with the timezone offset, ISO 8601: `2026-12-06T14:03:00+05:30`. */
function localIso(d: Date) {
  const offset = -d.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${zone}`;
}

/**
 * Writes a new Note in `folder` (the root by default), making the Folder if need be, with its `created` date, and returns its path.
 * `title` and `folder` come from the renderer: a Title that is empty, hidden or holds `/ : # ^ [ ] |` is refused,
 * as is a Folder outside the Notebook, and an existing file is never overwritten.
 */
export async function createNote(notebook: string, title: string, folder = ''): Promise<string> {
  const name = title.trim();
  if (!name || name.startsWith('.') || /[/:#^[\]|]/.test(name))
    throw new Error(`Not a Title: ${title}`);
  const path = folder ? `${folder}/${name}.md` : `${name}.md`;
  const file = noteFile(notebook, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `---\ncreated: ${localIso(new Date())}\n---\n`, { flag: 'wx' });
  return path;
}
