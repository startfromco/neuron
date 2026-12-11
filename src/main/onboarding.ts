import { existsSync } from 'node:fs';
import { constants, copyFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { notesIn } from '../shared/links';
import { onlineIn, type Choice, type Survey } from '../shared/notebook';
import { readSettings, VERSION } from '../shared/settings';
import { readTree } from './notebook';
import { notebookSettings } from './settings';

/** The Settings in a folder's `.neuron/settings.json`, read without creating anything. */
export const settingsIn = async (folder: string) =>
  readSettings(
    await readFile(join(folder, '.neuron', 'settings.json'), 'utf8').catch(() => undefined),
  ).settings;

/** What Onboarding shows of the chosen folder: what Neuron finds there and would add. Writes nothing. */
export async function survey(folder: string): Promise<Omit<Survey, 'notebooks'>> {
  const settings = await settingsIn(folder);
  const special: Survey['special'] = [
    settings.attachmentFolder,
    settings.archiveFolder,
    settings.trashFolder,
  ];
  const tree = await readTree(folder, special);
  return {
    folder,
    notes: notesIn(tree).length,
    adds: ['.neuron', ...special].filter((name) => !existsSync(join(folder, name))),
    onlineOnly: onlineIn(tree).length > 0,
    special,
    appearance: settings.appearance,
  };
}

/**
 * Add Notebook: writes the chosen Appearance, over every Setting but the Avatar of the Notebook at
 * `copy` (its Theme file too), and adds the special folders. The folder's own Avatar is kept.
 */
export async function confirm(folder: string, { appearance, copy }: Choice) {
  const copied = copy ? await settingsIn(copy) : undefined;
  // The Theme names a file in `.neuron/themes`, never a path.
  if (copy && copied && copied.theme !== 'default' && !/[/\\]/.test(copied.theme)) {
    const themes = join(folder, '.neuron', 'themes');
    await mkdir(themes, { recursive: true });
    const file = `${copied.theme}.json`;
    // A Theme file the folder has already is kept; one the other Notebook lacks falls back to the stock Theme.
    await copyFile(
      join(copy, '.neuron', 'themes', file),
      join(themes, file),
      constants.COPYFILE_EXCL,
    ).catch(() => {});
  }
  const settings = notebookSettings(folder);
  // A settings file Neuron cannot write safely is left as it is; the Notebook runs on it as usual.
  const { avatar: _, ...rest } = copied ?? {};
  await settings.save({ ...rest, appearance, version: VERSION }).catch(() => settings.load());
}
