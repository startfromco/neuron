import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Note } from '../shared/notebook';

/** Every Note in the Notebook at any depth, sorted by Title. Dot folders are never entered. */
export async function listNotes(notebook: string): Promise<Note[]> {
  const notes: Note[] = [];
  async function walk(folder: string) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith('.')) await walk(path);
      else if (entry.isFile() && entry.name.endsWith('.md'))
        notes.push({ path, title: basename(entry.name, '.md') });
    }
  }
  await walk(notebook);
  return notes.sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
}
