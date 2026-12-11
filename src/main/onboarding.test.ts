import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { confirm, survey } from './onboarding';

let folder: string;
const tree = async (dir = folder): Promise<string[]> =>
  (await readdir(dir, { recursive: true })).sort();

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'neuron-onboarding-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

test('the survey counts the Notes and each root folder’s Notes, writing nothing', async () => {
  await mkdir(join(folder, 'Work'));
  await writeFile(join(folder, 'Inbox.md'), '# Inbox');
  await writeFile(join(folder, 'Work', 'Plan.md'), '# Plan');
  await writeFile(join(folder, 'Work', 'photo.png'), '');
  await mkdir(join(folder, '.trash'));
  await writeFile(join(folder, '.trash', 'Old.md'), '');
  const before = await tree();

  const found = await survey(folder);

  expect(found).toMatchObject({
    notes: 2,
    notesInFolder: { Work: 1, '.trash': 1 },
    onlineOnly: false,
    special: ['.attachment', '.archive', '.trash'],
    appearance: 'system',
  });
  expect(found).not.toHaveProperty('avatar');
  expect(await tree()).toEqual(before);
});

test('an empty folder surveys as a new Notebook with no Notes', async () => {
  expect(await survey(folder)).toMatchObject({
    notes: 0,
    notesInFolder: {},
  });
  expect(await tree()).toEqual([]);
});

test('a folder that was a Notebook on another Mac shows its own Appearance and folder names', async () => {
  await mkdir(join(folder, '.neuron'));
  await writeFile(
    join(folder, '.neuron', 'settings.json'),
    JSON.stringify({ appearance: 'dark', trashFolder: '_bin_' }),
  );

  expect(await survey(folder)).toMatchObject({
    special: ['.attachment', '.archive', '_bin_'],
    appearance: 'dark',
  });
});

test('the survey gives each Notebook it can copy from its Special folder names and Appearance', async () => {
  const other = await mkdtemp(join(tmpdir(), 'neuron-onboarding-other-'));
  try {
    await mkdir(join(other, '.neuron'));
    await writeFile(
      join(other, '.neuron', 'settings.json'),
      JSON.stringify({ appearance: 'dark', archiveFolder: 'Old' }),
    );

    const { notebooks } = await survey(folder, [{ path: other, label: 'Other' }]);

    expect(notebooks).toEqual([
      {
        path: other,
        label: 'Other',
        special: ['.attachment', 'Old', '.trash'],
        appearance: 'dark',
      },
    ]);
  } finally {
    await rm(other, { recursive: true, force: true });
  }
});

test('confirming writes the chosen names and Appearance to .neuron/settings.json and adds the Special folders', async () => {
  await writeFile(join(folder, 'Inbox.md'), '# Inbox');

  await confirm(folder, {
    special: ['.attachment', '.archive', '.trash'],
    appearance: 'dark',
    copy: null,
  });

  const written = JSON.parse(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8'));
  expect(written).toEqual({
    version: 1,
    attachmentFolder: '.attachment',
    archiveFolder: '.archive',
    trashFolder: '.trash',
    appearance: 'dark',
  });
  expect((await readdir(folder)).sort()).toEqual([
    '.archive',
    '.attachment',
    '.neuron',
    '.trash',
    'Inbox.md',
  ]);
});

test('confirming writes the chosen Special folder names and adds those folders, using one that exists', async () => {
  await mkdir(join(folder, 'Old'));
  await writeFile(join(folder, 'Old', 'Gone.md'), '');

  await confirm(folder, { special: ['Files', 'Old', 'Bin'], appearance: 'system', copy: null });

  const written = JSON.parse(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8'));
  expect(written).toMatchObject({
    attachmentFolder: 'Files',
    archiveFolder: 'Old',
    trashFolder: 'Bin',
  });
  expect(await tree()).toEqual([
    '.neuron',
    '.neuron/settings.json',
    'Bin',
    'Files',
    'Old',
    'Old/Gone.md',
  ]);
});

test('confirming keeps a settings file Neuron cannot write safely, and adds no folders it might name', async () => {
  await mkdir(join(folder, '.neuron'));
  await writeFile(join(folder, '.neuron', 'settings.json'), '{ broken');

  await confirm(folder, {
    special: ['.attachment', '.archive', '.trash'],
    appearance: 'light',
    copy: null,
  });

  expect(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8')).toBe('{ broken');
  expect(await readdir(folder)).toEqual(['.neuron']); // the file may name other folders
});

test('confirming leaves a folder’s own Avatar and Theme as they are', async () => {
  await mkdir(join(folder, '.neuron'));
  await writeFile(
    join(folder, '.neuron', 'settings.json'),
    JSON.stringify({ avatar: '🌱', theme: 'sepia', appearance: 'dark' }),
  );

  await confirm(folder, {
    special: ['.attachment', '.archive', '.trash'],
    appearance: 'light',
    copy: null,
  });

  const written = JSON.parse(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8'));
  expect(written).toMatchObject({ avatar: '🌱', theme: 'sepia', appearance: 'light' });
});

test('copying another Notebook’s Settings takes all but its Avatar, brings its Theme file, wins over the folder’s own, and the chosen names and Appearance win', async () => {
  const other = await mkdtemp(join(tmpdir(), 'neuron-onboarding-other-'));
  try {
    await mkdir(join(other, '.neuron', 'themes'), { recursive: true });
    await writeFile(
      join(other, '.neuron', 'settings.json'),
      JSON.stringify({
        avatar: 'O',
        theme: 'sepia',
        appearance: 'dark',
        textSize: 18,
        font: 'Georgia',
        editorWidth: 800,
        trashRetentionDays: 7,
        shortcuts: { search: 'Mod+K' },
        archiveFolder: 'Old',
        trashFolder: '_bin_',
      }),
    );
    await writeFile(join(other, '.neuron', 'themes', 'sepia.json'), '{"name":"Sepia"}');
    await mkdir(join(folder, '.neuron'));
    await writeFile(
      join(folder, '.neuron', 'settings.json'),
      JSON.stringify({ avatar: 'N', textSize: 12 }),
    );

    await confirm(folder, {
      special: ['.attachment', '.archive', 'Bin'],
      appearance: 'light',
      copy: other,
    });

    const written = JSON.parse(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8'));
    expect(written).toMatchObject({
      avatar: 'N',
      appearance: 'light',
      theme: 'sepia',
      textSize: 18,
      font: 'Georgia',
      editorWidth: 800,
      trashRetentionDays: 7,
      shortcuts: { search: 'Mod+K' },
      archiveFolder: '.archive',
      trashFolder: 'Bin',
    });
    expect(await readFile(join(folder, '.neuron', 'themes', 'sepia.json'), 'utf8')).toBe(
      '{"name":"Sepia"}',
    );
    expect(await readdir(folder)).toContain('Bin');
  } finally {
    await rm(other, { recursive: true, force: true });
  }
});
