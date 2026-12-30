import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  constants,
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FileChanges } from '../shared/changes';
import { textHash } from '../shared/hash';
import {
  BLANK_DRAWING,
  byName,
  EXTENSIONS,
  isIn,
  isJson,
  isTodo,
  kindOf,
  parentOf,
  titleOf,
  type Folder,
  type Item,
} from '../shared/notebook';
import { fold, nameKey, resolverOf } from '../shared/resolver';
import { DEFAULTS, sameFolder, type Settings, type Specials } from '../shared/settings';
import { BLANK_TODO, isAttachmentName } from '../shared/todo';
import { replaceFile } from './replace-file';

/**
 * The whole Notebook as Folders and Notes. Dot folders are never entered, at any depth, nor the
 * `hidden` folders at the root: the special folders under the names Settings give them. Read from
 * the root, online-only Notes are marked; nothing is read from them.
 */
export async function readTree(
  notebook: string,
  hidden: string[] = [],
  path = '',
): Promise<Folder> {
  const [tree, online] = await Promise.all([
    walkTree(notebook, hidden, path),
    path ? new Set<string>() : dataless(notebook),
  ]);
  if (online.size) markOnline(tree, online);
  return tree;
}

/** The attachment folder's files (not Notes) and Folders, each file named with its extension; null when there is none. */
export async function readAttachments(notebook: string, setting?: string): Promise<Folder | null> {
  const folder = await attachmentFolder(notebook, '', setting);
  return walkTree(notebook, [], folder, true).catch(() => null);
}

/** Notes and Folders, or with `files` the files that are not Notes, Attachments listed as Note-shaped rows. */
async function walkTree(
  notebook: string,
  hidden: string[],
  path: string,
  files = false,
): Promise<Folder> {
  const entries = await readdir(join(notebook, path), { withFileTypes: true });
  const children = await Promise.all(
    entries.map(async (entry): Promise<Item | undefined> => {
      const child = path ? `${path}/${entry.name}` : entry.name;
      const skip = entry.name.startsWith('.') || (!path && hidden.includes(entry.name));
      if (entry.isDirectory() && !skip) return walkTree(notebook, [], child, files);
      if (!entry.isFile()) return;
      const kind = files
        ? entry.name.startsWith('.') || entry.name.endsWith('.md')
          ? null
          : 'note'
        : kindOf(entry.name);
      if (kind) {
        const { mtimeMs } = await stat(join(notebook, child)); // stat never downloads a file
        const name = files ? entry.name : titleOf(entry.name);
        return { kind, name, path: child, modified: mtimeMs };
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

function markOnline(folder: Folder, online: ReadonlySet<string>) {
  for (const item of folder.children)
    if (item.kind === 'folder') markOnline(item, online);
    else if (online.has(item.path)) item.online = true;
}

/** Runs `find` in the Notebook for online-only files and gives their paths. */
function findDataless(notebook: string, where: string[], which: string[]): Promise<Set<string>> {
  return new Promise((done) =>
    execFile(
      '/usr/bin/find',
      [...where, '-type', 'f', '-flags', '+dataless', ...which, '-print0'],
      { cwd: notebook, maxBuffer: 64 * 1024 * 1024 },
      // A path that is gone fails `find` but the rest are still listed.
      (_error, out) =>
        done(
          new Set(
            (out ?? '')
              .split('\0')
              .filter(Boolean)
              .map((p) => p.slice(2)),
          ),
        ),
    ),
  );
}

/**
 * The online-only Notes, Drawings and Todos, by path: in `paths`, or anywhere outside dot folders when left
 * out. Cloud sync marks such a file with the macOS `dataless` flag, which Node's stat does not give
 * but `find` reads without downloading anything (spec section 16).
 */
export async function dataless(notebook: string, paths?: readonly string[]): Promise<Set<string>> {
  if (paths?.length === 0) return new Set();
  // Well under macOS's 1 MB argument limit, which also counts the environment.
  let bytes = 0;
  const cut = paths?.findIndex((p) => (bytes += Buffer.byteLength(p) + 3) > 256 * 1024) ?? -1;
  if (paths && cut > 0) {
    const [head, rest] = await Promise.all([
      dataless(notebook, paths.slice(0, cut)),
      dataless(notebook, paths.slice(cut)),
    ]);
    return new Set([...head, ...rest]);
  }
  return findDataless(
    notebook,
    paths
      ? [...paths.map((p) => `./${p}`), '-maxdepth', '0'] // `./` so a name starting `-` is not an option
      : ['.', '-mindepth', '1', '-name', '.*', '-prune', '-o'],
    ['(', '-name', '*.md', '-o', '-name', '*.excalidraw', '-o', '-name', '*.todo', ')'],
  );
}

/**
 * Every online-only file in the Notebook, of any kind: outside dot folders, and inside `folders`,
 * the special folders by the names Settings give them. Neuron downloads them all (spec section 16).
 */
export function datalessIn(
  notebook: string,
  folders: readonly string[] = [],
): Promise<Set<string>> {
  return findDataless(
    notebook,
    // A special folder is a dot folder unless renamed: pruned from `.`, so it is walked on its own.
    ['.', ...folders.map((f) => `./${f}`), '-mindepth', '1', '-name', '.*', '-prune', '-o'],
    [],
  );
}

/**
 * Downloads the online-only file at the absolute path `file` by reading it, and resolves true once
 * it is on this Mac. In a process of its own: a read waits on the cloud for as long as the download
 * takes, and Node has four threads for all of main's file work, so a few such reads in main would
 * hold up every open.
 */
export async function download(file: string, stop?: AbortSignal): Promise<boolean> {
  const size = await stat(file).then(
    (found) => found.size,
    () => 0,
  );
  return new Promise((done) => {
    const child = spawn('/bin/cat', [file], {
      stdio: 'ignore',
      timeout: downloadLimit(size),
      signal: stop, // the Notebook was closed: nothing waits for it
    });
    child.once('error', () => done(false));
    child.once('exit', (code) => done(code === 0));
  });
}

/**
 * How long, in ms, a download of `size` bytes may take before it is given up as stuck and tried
 * again later: two minutes, and a second more for every 64 KB, so a large Attachment on a slow
 * link is never cut off part way.
 */
export const downloadLimit = (size: number) => 120_000 + Math.ceil(size / 64);

/** How a file is on disk, without reading it: `online` when cloud sync holds its contents and this Mac none. */
export async function stamp(file: string) {
  const { mtimeMs, size, blocks } = await stat(file);
  // An online-only file has a size but takes no room on disk. `find` reads the flag itself; this is at hand on every open.
  return { modified: mtimeMs, size, online: size > 0 && blocks === 0 };
}

/** Whether the absolute path `file` is inside the Notebook. */
export function inNotebook(notebook: string, file: string) {
  const path = relative(notebook, resolve(file));
  return path.split(sep)[0] !== '..' && !isAbsolute(path);
}

/** The file or Folder at `path`. `path` comes from the renderer, so anything outside the Notebook is refused. */
export function itemFile(notebook: string, path: string) {
  const file = resolve(notebook, path);
  if (!inNotebook(notebook, file)) throw new Error(`Not in this Notebook: ${path}`);
  return file;
}

/** The file of a Note. `path` comes from the renderer, so anything outside the Notebook or not a Note is refused. */
export function noteFile(notebook: string, path: string) {
  const file = resolve(notebook, path);
  if (!path.endsWith('.md') || !inNotebook(notebook, file))
    throw new Error(`Not a Note in this Notebook: ${path}`);
  return file;
}

/** The two kinds of file kept as JSON, as a message names them. */
const NAMED = { drawing: 'Drawing', todo: 'Todo' } as const;
type JsonKind = keyof typeof NAMED;
/** The kind of JSON file `path` names by its extension: a Todo, else a Drawing. */
const jsonKind = (path: string): JsonKind => (isTodo(path) ? 'todo' : 'drawing');

function fileOfKind(kind: JsonKind, notebook: string, path: string) {
  const file = resolve(notebook, path);
  if (kindOf(path) !== kind || !inNotebook(notebook, file))
    throw new Error(`Not a ${NAMED[kind]} in this Notebook: ${path}`);
  return file;
}

/** The file of a Drawing. `path` comes from the renderer, so anything outside the Notebook or not a Drawing is refused. */
export const drawingFile = (notebook: string, path: string) =>
  fileOfKind('drawing', notebook, path);
/** The file of a Todo, refused as `drawingFile` refuses. */
export const todoFile = (notebook: string, path: string) => fileOfKind('todo', notebook, path);
/** The file of a Drawing or a Todo, whichever its extension says; anything else is refused as not a Drawing. */
export const jsonFile = (notebook: string, path: string) =>
  fileOfKind(jsonKind(path), notebook, path);

/** A Drawing's or Todo's JSON text. */
export async function readJson(notebook: string, path: string): Promise<string> {
  return readFile(jsonFile(notebook, path), 'utf8');
}

/** Replaces a Drawing's or Todo's file with `text` in one step, refusing an outside change since `expected`, as `writeNote` does. */
export async function writeJson(
  notebook: string,
  path: string,
  text: string,
  expected?: string,
  current?: () => Promise<string | null>,
): Promise<number | false> {
  const file = jsonFile(notebook, path);
  if (!(await unchanged(file, expected, current))) return false;
  return replaceFile(file, text);
}

/**
 * Whether `file` still holds the text `expected` is the `textHash` of (any line breaks), is gone, or
 * nothing is expected. `current` gives what it holds now, null when gone, for a caller that can say
 * without reading it here: reading an online-only file waits on the cloud (spec section 16).
 */
async function unchanged(
  file: string,
  expected: string | undefined,
  current: () => Promise<string | null> = () => readFile(file, 'utf8').catch(() => null),
) {
  if (expected === undefined) return true;
  const disk = await current();
  // shortcut: a change landing between this read and the rename is still replaced; a window of microseconds.
  return disk === null || (await textHash(disk)) === expected;
}

/** A blank Drawing's or an empty Todo's text, whichever `path` names. */
export const blankOf = (path: string) => (isTodo(path) ? BLANK_TODO : BLANK_DRAWING);

/** Writes a blank Drawing or an empty Todo at `path`, making its Folders, and returns `path`. Never replaces a file: one there fails with EEXIST. */
export async function createBlank(notebook: string, path: string): Promise<string> {
  const file = jsonFile(notebook, path);
  check(notebook, parentOf(path), titleOf(path));
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, blankOf(path), { flag: 'wx' });
  return path;
}

type SpecialFolders = Pick<Settings, 'attachmentFolder' | 'archiveFolder' | 'trashFolder'>;

/** The name of the attachment, archive or trash folder the absolute `file` is inside, if any. */
function specialOf(notebook: string, file: string, folders: SpecialFolders) {
  const top = relative(notebook, file).split(sep)[0]!;
  return (
    [
      ['Attachments', folders.attachmentFolder],
      ['Archive', folders.archiveFolder],
      ['Trash', folders.trashFolder],
    ] as const
  ).find(([, folder]) => sameFolder(top, folder))?.[0];
}

/**
 * Why the absolute `file` cannot be a new Drawing, or with `kind` a new Todo, or null when it can:
 * outside the Notebook, a name New Note would refuse, inside the attachment, archive or trash folder
 * Settings name, or an existing file.
 */
export async function newFileProblem(
  notebook: string,
  file: string,
  folders: SpecialFolders,
  kind: JsonKind = 'drawing',
): Promise<string | null> {
  if (!inNotebook(notebook, file)) return 'Choose a place inside the Notebook.';
  if (kindOf(file) !== kind) return `A ${NAMED[kind]}’s name ends in ${EXTENSIONS[kind]}.`;
  if (badName(titleOf(file))) return 'A name can’t start with . or hold / : # ^ [ ] |.';
  const special = specialOf(notebook, file, folders);
  if (special) return `A new ${NAMED[kind]} can’t go in the ${special} folder.`;
  if (await lstat(file).catch(() => null)) return `“${basename(file)}” already exists.`;
  return null;
}

/** A Note's text. */
export async function readNote(notebook: string, path: string): Promise<string> {
  return readFile(noteFile(notebook, path), 'utf8');
}

/**
 * Writes a Note beside itself, then renames over it, so sync or an agent never sees half a Note, and
 * returns its modified time. With `expected`, the `textHash` of the text this Note last read or wrote,
 * it writes nothing and returns false when the file on disk now holds something else: a change made
 * outside Neuron is never overwritten (spec section 16). A file that is gone is written back.
 */
export async function writeNote(
  notebook: string,
  path: string,
  text: string,
  expected?: string,
  current?: () => Promise<string | null>,
): Promise<number | false> {
  const file = noteFile(notebook, path);
  if (!(await unchanged(file, expected, current))) return false;
  return replaceFile(file, text);
}

const badName = (name: string) => !name || name.startsWith('.') || /[/:#^[\]|]/.test(name);

/** `folder` and `name` come from the renderer: a name that is empty, hidden or holds `/ : # ^ [ ] |`, or a Folder outside the Notebook, is refused. */
function check(notebook: string, folder: string, name: string) {
  if (badName(name)) throw new Error(`Not a name: ${name}`);
  if (!inNotebook(notebook, resolve(notebook, folder)))
    throw new Error(`Not in this Notebook: ${folder}`);
}

/** Tries `name`, then `name 2`, `name 3`… in `folder` until `make` finds none there; from `name n` when `n` is given. */
async function firstFree(
  notebook: string,
  folder: string,
  name: string,
  make: (file: string) => Promise<unknown>,
  n = 1,
) {
  for (; ; n++) {
    const path = (folder ? `${folder}/` : '') + (n === 1 ? name : `${name} ${n}`);
    try {
      await make(join(notebook, path));
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/**
 * Writes a new `title` + `ext` with `text` in `folder`, making the Folder if need be, and returns its
 * path; a name taken gets " 2", or the number after `n`. Written beside itself and linked into place,
 * so it appears whole and never replaces a file.
 */
async function createWhole(
  notebook: string,
  folder: string,
  title: string,
  ext: string,
  text: string,
  n?: number,
) {
  title = title.trim();
  check(notebook, folder, title);
  await mkdir(join(notebook, folder), { recursive: true }); // a Broken link may name Folders not made yet
  const temp = join(notebook, folder, `.${title}.creating`);
  await writeFile(temp, text);
  try {
    return (await firstFree(notebook, folder, title, (file) => link(temp, file + ext), n)) + ext;
  } finally {
    // Another file takes the temp name before it goes: with the linked one deleted there, macOS sends
    // no event when the new file is deleted later, and Neuron would go on listing it.
    await replaceFile(temp, '').catch(() => {});
    await unlink(temp);
  }
}

/** Writes a new Note with `text` in `folder` and returns its path. */
export const createNote = (notebook: string, folder: string, title: string, text: string) =>
  createWhole(notebook, folder, title, EXTENSIONS.note, text);

/** The first write of a New Drawing or New Todo, `text` what it holds: at `path`, or when that is taken by now the next number, "Untitled 3" after "Untitled 2". */
export async function newJson(notebook: string, path: string, text: string) {
  jsonFile(notebook, path); // refuses what is not a Drawing or Todo in this Notebook
  // Only the number Neuron gave is counted on from: one typed in a Title is part of it.
  const n = /^Untitled (\d+)$/.exec(titleOf(path))?.[1];
  const title = n ? 'Untitled' : titleOf(path);
  const ext = EXTENSIONS[jsonKind(path)];
  return createWhole(notebook, parentOf(path), title, ext, text, Number(n ?? 1));
}

/** Makes a new Folder and returns its path. */
export async function createFolder(notebook: string, parent: string, name: string) {
  name = name.trim();
  check(notebook, parent, name);
  return firstFree(notebook, parent, name, (dir) => mkdir(dir));
}

/**
 * The path on disk of the item `path` opens, when that differs from `path` in case; else null, as when
 * nothing is there. A Mac's disk ignores case, so an item's old name still opens it once a rename
 * changed only its case (#268). A difference in how an accent is stored does not count, as some disks
 * list an accent one way and resolve it the other. Never reads the file.
 */
export async function otherCaseOf(notebook: string, path: string): Promise<string | null> {
  const real = await realpath(join(notebook, path)).catch(() => null);
  if (real === null) return null;
  const there = real.split(sep).slice(-path.split('/').length).join('/');
  const other = fold(there) === fold(path) && there.normalize('NFC') !== path.normalize('NFC');
  return other ? there : null;
}

/** Renames the Note, Drawing, Todo or Folder at `path` to `name` in `parent` (its own Folder unless given) and returns its new path; a clash gets " 2" before the extension. The name it has, with its accents stored another way, changes nothing. Never replaces anything. */
export async function renameItem(
  notebook: string,
  path: string,
  name: string,
  parent = parentOf(path),
) {
  const kind = kindOf(path);
  const note = kind === 'note';
  const ext = kind ? EXTENSIONS[kind] : '';
  name = name.trim();
  if (kind !== 'note' && kind && name.endsWith(ext)) name = name.slice(0, -ext.length); // nameOf keeps a Drawing's or Todo's extension
  const from = note ? noteFile(notebook, path) : resolve(notebook, path);
  if (!note && (!path || !inNotebook(notebook, from)))
    throw new Error(`Not in this Notebook: ${path}`);
  if (!note && (parent === path || parent.startsWith(`${path}/`)))
    throw new Error(`A Folder cannot go into itself: ${path}`);
  check(notebook, parent, name);
  await lstat(from); // a missing source fails here, not as a clash
  if (join(parent, name + ext).normalize('NFC') === path.normalize('NFC')) return path;
  const free = await firstFree(notebook, parent, name, async (file) => {
    const to = file + ext;
    // A change of case only is the same file on a Mac's disk, not a clash.
    // shortcut: something made at `to` between this check and the rename is replaced; fine for one user.
    if (fold(to) !== fold(from) && (await lstat(to).catch(() => null)))
      throw Object.assign(new Error(`Exists: ${to}`), { code: 'EEXIST' });
    await rename(from, to);
  });
  return free + ext;
}

/**
 * Saves `text` beside the Note at `path` as `<Title> (conflicted copy 2026-12-06).md` (spec section 16),
 * or beside the Drawing as `<Title> (conflicted copy 2026-12-06).excalidraw` (section 26), or the Todo as
 * `<Title> (conflicted copy 2026-12-06).todo` (section 27), and returns its path. A copy already there is never overwritten: the next one is numbered.
 */
export async function writeConflictedCopy(
  notebook: string,
  path: string,
  text: string,
  day = new Date(),
): Promise<string> {
  const json = isJson(path);
  const ext = EXTENSIONS[json ? jsonKind(path) : 'note'];
  const fileOf = (p: string) => (json ? jsonFile : noteFile)(notebook, p);
  fileOf(path);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  for (let n = 1; ; n++) {
    const copy = `${path.slice(0, -ext.length)} (conflicted copy ${date}${n > 1 ? ` ${n}` : ''})${ext}`;
    try {
      await writeFile(fileOf(copy), text, { flag: 'wx' });
      return copy;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/**
 * Where an Attachment pasted or dropped into the Note at `from` goes: the folder-name `setting` when it is not
 * the default, else Obsidian's `attachmentFolderPath` when `.obsidian/app.json` has one (`/` the root, `./x`
 * beside the Note), else `.attachment`.
 */
export async function attachmentFolder(
  notebook: string,
  from: string,
  setting = DEFAULTS.attachmentFolder,
): Promise<string> {
  // shortcut: a Setting written as `.attachment` reads as unset, so Obsidian's still wins; tell them apart if asked.
  if (setting !== DEFAULTS.attachmentFolder) return setting;
  const obsidian = await readFile(join(notebook, '.obsidian/app.json'), 'utf8')
    .then((text) => (JSON.parse(text) as { attachmentFolderPath?: unknown }).attachmentFolderPath)
    .catch(() => undefined);
  if (typeof obsidian !== 'string' || !obsidian) return DEFAULTS.attachmentFolder;
  const here = from.slice(0, from.lastIndexOf('/') + 1);
  const folder = obsidian.startsWith('./') ? here + obsidian.slice(2) : obsidian;
  return folder.replace(/^\/+|\/+$/g, '');
}

/**
 * Writes an Attachment flat into the attachment folder and returns its path. `name` comes from the renderer:
 * anything but a plain filename that is not a Note is refused. On a clash a number is added: `photo 1.png`.
 */
export function saveAttachment(
  notebook: string,
  from: string,
  name: string,
  bytes: Uint8Array,
  setting?: string,
): Promise<string> {
  return newAttachment(notebook, from, name, setting, (file) =>
    writeFile(file, bytes, { flag: 'wx' }),
  );
}

/** Makes a new Attachment as `saveAttachment` says; `write` puts it at a path, failing on one that is taken. */
async function newAttachment(
  notebook: string,
  from: string,
  name: string,
  setting: string | undefined,
  write: (file: string) => Promise<void>,
): Promise<string> {
  if (!name || name.startsWith('.') || /[/\\]/.test(name) || name.endsWith('.md'))
    throw new Error(`Not an Attachment name: ${name}`);
  const folder = await attachmentFolder(notebook, from, setting);
  if (!inNotebook(notebook, join(notebook, folder)))
    throw new Error(`Outside the Notebook: ${folder}`);
  await mkdir(join(notebook, folder), { recursive: true });
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  // An Embed finds its file by name anywhere, so a name taken in any Folder is a clash.
  // shortcut: walks the whole Notebook per save; keep a name index if saving many files at once is slow.
  const taken = new Set((await readFiles(notebook, setting)).map((p) => nameKey(p)));
  for (let n = 0; ; n++) {
    const path = join(folder, n ? `${stem} ${n}${ext}` : name);
    if (taken.has(nameKey(path))) continue;
    try {
      await write(join(notebook, path));
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/**
 * Makes the files at the absolute paths `chosen` Attachments a Task of the Todo at `from` can name.
 * One already in the Notebook stays where it is, as long as its name finds it from there and it is
 * not put away in the Archive or the Trash; any other is copied into the attachment folder. Gives the
 * names, where each is, the other files that share a name with one (`alike`), the names of the files that could not be (a Folder, a Note, a Drawing, a
 * Todo, or one that cannot be read), and the copies made, for `discardCopies` when no Task takes them.
 */
export async function attachFiles(
  notebook: string,
  from: string,
  chosen: readonly string[],
  { attachmentFolder: setting, archiveFolder, trashFolder }: Partial<Specials> = {},
): Promise<{
  names: string[];
  paths: string[];
  alike: string[];
  failed: string[];
  copies: Copy[];
}> {
  const paths: string[] = [];
  const failed: string[] = [];
  const copies: Copy[] = [];
  const files = await readFiles(notebook, setting);
  const { file } = resolverOf([], { files });
  /** The file in the Notebook the name `name` finds, when that is the file `real` and it is not put away. */
  const inPlace = async (name: string, real: string) => {
    const found = file(name, from);
    if (found === null) return null;
    if ([archiveFolder, trashFolder].some((folder) => folder && isIn(folder, found))) return null;
    // By where each really is: the attachment folder may be a link to one kept elsewhere.
    return (await realpath(join(notebook, found)).catch(() => null)) === real ? found : null;
  };
  // One at a time: two chosen from different Folders may share a name.
  for (const path of chosen) {
    const name = basename(path);
    try {
      if (!isAttachmentName(name)) throw new Error(`Not an Attachment name: ${name}`);
      const real = await realpath(path);
      if (!(await stat(real)).isFile()) throw new Error(`Not a file: ${name}`);
      let at = await inPlace(name, real);
      if (at === null) {
        at = await newAttachment(notebook, from, name, setting, (to) =>
          copyFile(real, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE),
        );
        copies.push({ path: at, made: await madeOf(join(notebook, at)) });
      }
      paths.push(at);
    } catch {
      failed.push(name);
    }
  }
  // As on disk, whose case and accents may be spelled another way.
  const taken = new Set(paths.map(nameKey));
  const alike = files.filter((path) => taken.has(nameKey(path)) && !paths.includes(path));
  return { names: paths.map((path) => basename(path)), paths, alike, failed, copies };
}

/** Which file is at an absolute path and when it was last written: another for a file replaced or changed. */
async function madeOf(file: string) {
  const { ino, size, mtimeMs } = await lstat(file);
  return `${ino} ${size} ${mtimeMs}`;
}

/** A file `attachFiles` copied into the attachment folder, and which file that was. */
export type Copy = { path: string; made: string };

/** Deletes `copies`, which no Task took; one changed or replaced since it was made stays. The originals are not touched. Gives the paths no file is at any more. */
export async function discardCopies(notebook: string, copies: readonly Copy[]): Promise<string[]> {
  const gone: string[] = [];
  for (const { path, made } of copies) {
    const file = join(notebook, path);
    // shortcut: one that cannot be looked at or deleted stays, as every copy did before.
    if ((await madeOf(file).catch(() => null)) === made) await unlink(file).catch(() => {});
    if (!existsSync(file)) gone.push(path);
  }
  return gone;
}

/** What Attachments added at `added` (`alike` being the other files of their names), or gone from `removed`, changed among the Notebook's files, for the window's listing. */
export async function fileChanges(
  notebook: string,
  {
    added = [],
    removed = [],
    alike,
  }: { added?: readonly string[]; removed?: string[]; alike?: string[] },
  setting?: string,
): Promise<FileChanges> {
  const rows = added.map(async (path) => {
    const file = await stat(join(notebook, path)).catch(() => null); // gone again already
    return file && { kind: 'note' as const, name: basename(path), path, modified: file.mtimeMs };
  });
  return {
    folder: await attachmentFolder(notebook, '', setting),
    removed,
    alike,
    put: (await Promise.all(rows)).filter((row) => row !== null),
  };
}

/** Every file in the Notebook that is not a Note: in its Folders and its attachment folder, by path. */
export async function readFiles(notebook: string, setting?: string): Promise<string[]> {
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
  const attachments = await attachmentFolder(notebook, '', setting);
  await walk('');
  if (attachments.split('/').some((part) => part.startsWith('.'))) await walk(attachments);
  return out;
}
