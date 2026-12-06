import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { constants, copyFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { notesIn } from '../shared/links';
import type { Choice, Survey } from '../shared/notebook';
import { readSettings, VERSION } from '../shared/settings';
import { readTree } from './notebook';
import { notebookSettings } from './settings';
import { notebookThemes } from './themes';

/** The Settings in a folder's `.neuron/settings.json`, read without creating anything. */
export const settingsIn = async (folder: string) =>
  readSettings(
    await readFile(join(folder, '.neuron', 'settings.json'), 'utf8').catch(() => undefined),
  ).settings;

/**
 * Whether any file in the folder is online-only: Dropbox marks those with the macOS `dataless`
 * flag, which `find` reads without downloading anything. Dot folders are skipped. #60 can share it.
 */
export async function onlineOnly(folder: string) {
  const { stdout } = await promisify(execFile)('/usr/bin/find', [
    folder,
    ...['-mindepth', '1', '-name', '.*', '-prune', '-o'],
    ...['-flags', '+dataless', '-print', '-quit'],
  ]).catch(() => ({ stdout: '' })); // an unreadable folder: no suggestion
  return stdout !== '';
}

/** Onboarding's second step: what Neuron finds in the folder and would add. Writes nothing. */
export async function survey(folder: string): Promise<Omit<Survey, 'notebooks'>> {
  const settings = await settingsIn(folder);
  const special = [settings.attachmentFolder, settings.archiveFolder, settings.trashFolder];
  const [tree, themes, online] = await Promise.all([
    readTree(folder, special),
    notebookThemes(folder).read(),
    onlineOnly(folder),
  ]);
  return {
    folder,
    notes: notesIn(tree).length,
    adds: ['.neuron', ...special].filter((name) => !existsSync(join(folder, name))),
    onlineOnly: online,
    avatar: settings.avatar,
    theme: settings.theme,
    themes: Object.keys(themes).sort(),
  };
}

/**
 * Onboarding's last step: writes the Avatar with the chosen Theme, or with every Setting of the
 * Notebook at `copy` (its Theme file too), and adds the special folders.
 */
export async function confirm(folder: string, { avatar, theme, copy }: Choice) {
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
  await settings
    .save({ ...(copied ?? { theme }), avatar, version: VERSION })
    .catch(() => settings.load());
}
