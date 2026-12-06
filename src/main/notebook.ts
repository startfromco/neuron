import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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

/** Whether the absolute path `file` is inside the Notebook. */
export function inNotebook(notebook: string, file: string) {
  const path = relative(notebook, resolve(file));
  return path.split(sep)[0] !== '..' && !isAbsolute(path);
}

/** The file of a Note. `path` comes from the renderer, so anything outside the Notebook or not a Note is refused. */
function noteFile(notebook: string, path: string) {
  const file = resolve(notebook, path);
  if (!path.endsWith('.md') || !inNotebook(notebook, file))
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

/** Spec section 4: opening a Notebook creates whichever special folders are missing. `.obsidian` is left alone. */
export async function openNotebook(notebook: string) {
  const attachments = await attachmentFolder(notebook, '');
  // Obsidian's own attachment folder appears when first used, not before.
  const folders = [
    '.neuron',
    '.archive',
    '.trash',
    ...(attachments === '.attachment' ? [attachments] : []),
  ];
  await Promise.all(folders.map((f) => mkdir(join(notebook, f), { recursive: true })));
}

/**
 * Where an Attachment pasted or dropped into the Note at `from` goes: Obsidian's `attachmentFolderPath` when
 * `.obsidian/app.json` has one (`/` the root, `./x` beside the Note), else `.attachment`.
 */
export async function attachmentFolder(notebook: string, from: string): Promise<string> {
  // shortcut: the folder-name Setting (#49) is not read yet; it goes before Obsidian's.
  const setting = await readFile(join(notebook, '.obsidian/app.json'), 'utf8')
    .then((text) => (JSON.parse(text) as { attachmentFolderPath?: unknown }).attachmentFolderPath)
    .catch(() => undefined);
  if (typeof setting !== 'string' || !setting) return '.attachment';
  const here = from.slice(0, from.lastIndexOf('/') + 1);
  const folder = setting.startsWith('./') ? here + setting.slice(2) : setting;
  return folder.replace(/^\/+|\/+$/g, '');
}

/**
 * Writes an Attachment flat into the attachment folder and returns its path. `name` comes from the renderer:
 * anything but a plain filename that is not a Note is refused. On a clash a number is added: `photo 1.png`.
 */
export async function saveAttachment(
  notebook: string,
  from: string,
  name: string,
  bytes: Uint8Array,
): Promise<string> {
  if (!name || name.startsWith('.') || /[/\\]/.test(name) || name.endsWith('.md'))
    throw new Error(`Not an Attachment name: ${name}`);
  const folder = await attachmentFolder(notebook, from);
  if (!inNotebook(notebook, join(notebook, folder)))
    throw new Error(`Outside the Notebook: ${folder}`);
  await mkdir(join(notebook, folder), { recursive: true });
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  // An Embed finds its file by name anywhere, so a name taken in any Folder is a clash.
  // shortcut: walks the whole Notebook per save; keep a name index if saving many files at once is slow.
  const taken = new Set((await readFiles(notebook)).map((p) => basename(p).toLowerCase()));
  for (let n = 0; ; n++) {
    const path = join(folder, n ? `${stem} ${n}${ext}` : name);
    if (taken.has(basename(path).toLowerCase())) continue;
    try {
      await writeFile(join(notebook, path), bytes, { flag: 'wx' });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/** Every file in the Notebook that is not a Note: in its Folders and its attachment folder, by path. */
export async function readFiles(notebook: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (path: string) => {
    const entries = await readdir(join(notebook, path), { withFileTypes: true }).catch(() => []);
    await Promise.all(
      entries.map(async (entry) => {
        const child = path ? `${path}/${entry.name}` : entry.name;
        if (entry.isDirectory() && !entry.name.startsWith('.')) await walk(child);
        else if (entry.isFile() && !entry.name.startsWith('.') && !entry.name.endsWith('.md'))
          out.push(child);
      }),
    );
  };
  const attachments = await attachmentFolder(notebook, '');
  await walk('');
  if (attachments.split('/').some((part) => part.startsWith('.'))) await walk(attachments);
  return out;
}
