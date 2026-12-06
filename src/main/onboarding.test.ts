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

test('the survey counts the Notes and lists the folders it will add, writing nothing', async () => {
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
    adds: ['.neuron', '.attachment', '.archive'],
    onlineOnly: false,
    avatar: '',
    theme: 'default',
    themes: [],
  });
  expect(await tree()).toEqual(before);
});

test('an empty folder surveys as a new Notebook with no Notes', async () => {
  expect(await survey(folder)).toMatchObject({
    notes: 0,
    adds: ['.neuron', '.attachment', '.archive', '.trash'],
  });
  expect(await tree()).toEqual([]);
});

test('a folder that was a Notebook on another Mac shows its own Avatar, Theme and folder names', async () => {
  await mkdir(join(folder, '.neuron', 'themes'), { recursive: true });
  await writeFile(
    join(folder, '.neuron', 'settings.json'),
    JSON.stringify({ avatar: '🌱', theme: 'sepia', trashFolder: '_bin_' }),
  );
  await writeFile(join(folder, '.neuron', 'themes', 'sepia.json'), '{}');

  expect(await survey(folder)).toMatchObject({
    adds: ['.attachment', '.archive', '_bin_'],
    avatar: '🌱',
    theme: 'sepia',
    themes: ['sepia'],
  });
});

test('confirming writes the choice to .neuron/settings.json and adds the special folders', async () => {
  await writeFile(join(folder, 'Inbox.md'), '# Inbox');

  await confirm(folder, { avatar: 'ab', theme: 'default', copy: null });

  const written = JSON.parse(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8'));
  expect(written).toMatchObject({ version: 1, avatar: 'ab', theme: 'default' });
  expect((await readdir(folder)).sort()).toEqual([
    '.archive',
    '.attachment',
    '.neuron',
    '.trash',
    'Inbox.md',
  ]);
});

test('confirming keeps a settings file Neuron cannot write safely, and adds no folders it might name', async () => {
  await mkdir(join(folder, '.neuron'));
  await writeFile(join(folder, '.neuron', 'settings.json'), '{ broken');

  await confirm(folder, { avatar: 'x', theme: 'default', copy: null });

  expect(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8')).toBe('{ broken');
  expect(await readdir(folder)).toEqual(['.neuron']); // the file may name other folders
});

test('copying another Notebook’s Settings takes all but its Avatar, and brings its Theme file', async () => {
  const other = await mkdtemp(join(tmpdir(), 'neuron-onboarding-other-'));
  try {
    await mkdir(join(other, '.neuron', 'themes'), { recursive: true });
    await writeFile(
      join(other, '.neuron', 'settings.json'),
      JSON.stringify({ avatar: 'O', theme: 'sepia', textSize: 18, trashFolder: '_bin_' }),
    );
    await writeFile(join(other, '.neuron', 'themes', 'sepia.json'), '{"name":"Sepia"}');

    await confirm(folder, { avatar: 'N', theme: 'default', copy: other });

    const written = JSON.parse(await readFile(join(folder, '.neuron', 'settings.json'), 'utf8'));
    expect(written).toMatchObject({
      avatar: 'N',
      theme: 'sepia',
      textSize: 18,
      trashFolder: '_bin_',
    });
    expect(await readFile(join(folder, '.neuron', 'themes', 'sepia.json'), 'utf8')).toBe(
      '{"name":"Sepia"}',
    );
    expect(await readdir(folder)).toContain('_bin_');
  } finally {
    await rm(other, { recursive: true, force: true });
  }
});
