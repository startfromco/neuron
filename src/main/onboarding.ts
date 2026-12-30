import { constants, copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { notesIn } from '../shared/links';
import type { Choice, Folder, Survey } from '../shared/notebook';
import { readSettings, VERSION } from '../shared/settings';
import { isBuiltIn } from '../shared/theme';
import { datalessIn, readTree } from './notebook';
import { notebookSettings } from './settings';

/** The Settings in a folder's `.neuron/settings.json`, read without creating anything. */
export const settingsIn = async (folder: string) =>
  readSettings(
    await readFile(join(folder, '.neuron', 'settings.json'), 'utf8').catch(() => undefined),
  ).settings;

// The Theme names a file in `.neuron/themes`, never a path.
const themeFileOf = (folder: string, theme: string) =>
  isBuiltIn(theme) || /[/\\]/.test(theme)
    ? undefined
    : join(folder, '.neuron', 'themes', `${theme}.json`);

/** The Special folder names and look a folder's Settings prefill Onboarding with. */
const prefill = async (folder: string) => {
  const settings = await settingsIn(folder);
  const special: Survey['special'] = [
    settings.attachmentFolder,
    settings.archiveFolder,
    settings.trashFolder,
  ];
  const file = themeFileOf(folder, settings.theme);
  const themeFile = file && (await readFile(file, 'utf8').catch(() => undefined));
  const { theme, vibrantColours } = settings;
  return { special, theme, vibrantColours, ...(themeFile !== undefined && { themeFile }) };
};

/**
 * What Onboarding shows of the chosen folder: what Neuron finds there and would add, and the
 * prefill of each Notebook in `notebooks` it can copy Settings from. Writes nothing.
 */
export async function survey(
  folder: string,
  notebooks: { path: string; label: string }[] = [],
): Promise<Survey> {
  const { special, ...look } = await prefill(folder);
  const tree = await readTree(folder, special);
  const roots = (await readdir(folder, { withFileTypes: true })).filter((e) => e.isDirectory());
  const notesInFolder = Object.fromEntries(
    await Promise.all(
      roots.map(async ({ name }) => {
        // Dot and special folders are not in the tree, so they are read on their own.
        const read = tree.children.find((c): c is Folder => c.kind === 'folder' && c.name === name);
        return [name, notesIn(read ?? (await readTree(folder, [], name))).length] as const;
      }),
    ),
  );
  return {
    folder,
    notes: notesIn(tree).length,
    notesInFolder,
    onlineOnly: (await datalessIn(folder, special)).size > 0,
    special,
    ...look,
    notebooks: await Promise.all(
      notebooks.map(async (n) => ({ ...n, ...(await prefill(n.path)) })),
    ),
  };
}

/**
 * Onboarding's last step: writes the chosen Special folder names and Theme, over every Setting but the
 * Avatar of the Notebook at `copy` (its Theme file too), and adds the Special folders. The folder's
 * own Avatar is kept.
 */
export async function confirm(folder: string, { special, theme, copy }: Choice) {
  const copied = copy ? await settingsIn(copy) : undefined;
  const from = copy && copied && themeFileOf(copy, copied.theme);
  if (from) {
    const to = themeFileOf(folder, copied.theme)!;
    await mkdir(join(to, '..'), { recursive: true });
    // A Theme file the folder has already is kept; one the other Notebook lacks shows Carbon.
    await copyFile(from, to, constants.COPYFILE_EXCL).catch(() => {});
  }
  const settings = notebookSettings(folder);
  // A settings file Neuron cannot write safely is left as it is; the Notebook runs on it as usual.
  const { avatar: _, ...rest } = copied ?? {};
  const [attachmentFolder, archiveFolder, trashFolder] = special;
  await settings
    .save({ ...rest, attachmentFolder, archiveFolder, trashFolder, theme, version: VERSION })
    .catch(() => settings.load());
}
