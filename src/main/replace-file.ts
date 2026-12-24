import { open, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/**
 * Writes `file` beside itself, as `temp`, then renames over it, so sync, an agent or a crash never
 * leaves or sees half a file. Returns the file's modified time, as a walk of the Notebook reads it,
 * without reading it back.
 */
export async function replaceFile(
  file: string,
  text: string,
  // A dot file with another extension, so the Explorer never lists it.
  temp = join(dirname(file), `.${basename(file)}.saving`),
): Promise<number> {
  const handle = await open(temp, 'w');
  let modified: number;
  try {
    await handle.writeFile(text);
    ({ mtimeMs: modified } = await handle.stat()); // a rename keeps it
  } finally {
    await handle.close();
  }
  try {
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }); // `file` may be locked: leave nothing beside it
    throw error;
  }
  return modified;
}
