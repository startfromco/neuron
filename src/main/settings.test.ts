import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { notebookSettings } from './settings';

let notebook: string;
const file = () => join(notebook, '.neuron', 'settings.json');
const put = async (text: string, name = 'settings.json') => {
  await mkdir(join(notebook, '.neuron'), { recursive: true });
  await writeFile(join(notebook, '.neuron', name), text);
};

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-settings-'));
});

afterEach(async () => {
  await rm(notebook, { recursive: true, force: true });
});

test('with no file, loading runs on defaults, creates the special folders and writes no file', async () => {
  const { settings, problem } = await notebookSettings(notebook).load();
  expect([settings.textSize, problem]).toEqual([15, null]);
  expect((await readdir(notebook)).sort()).toEqual([
    '.archive',
    '.attachment',
    '.neuron',
    '.trash',
  ]);
  expect(await readdir(join(notebook, '.neuron'))).toEqual([]);
});

test('a renamed special folder is created; the old one and its contents stay put', async () => {
  await mkdir(join(notebook, '.trash'));
  await writeFile(join(notebook, '.trash', 'Old.md'), 'old');
  await put(JSON.stringify({ trashFolder: '_trash_' }));
  await notebookSettings(notebook).load();
  expect(await readdir(join(notebook, '_trash_'))).toEqual([]);
  expect(await readdir(join(notebook, '.trash'))).toEqual(['Old.md']);
});

test('saving keeps unknown keys and the hand-written values it does not change', async () => {
  await put(JSON.stringify({ textSize: 18, plugin: { colour: 'red' } }));
  const saved = await notebookSettings(notebook).save({ editorWidth: 800 });
  expect(saved.settings).toMatchObject({ textSize: 18, editorWidth: 800 });
  expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({
    textSize: 18,
    plugin: { colour: 'red' },
    editorWidth: 800,
  });
});

test('a file from before the built-in Themes had names takes the name it shows under at the next save, and only then', async () => {
  await put(JSON.stringify({ appearance: 'light', theme: 'default' }));
  const settings = notebookSettings(notebook);
  expect((await settings.load()).settings.theme).toBe('paper');
  expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({
    appearance: 'light',
    theme: 'default',
  });

  await settings.save({ zoom: 110 });
  expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({
    appearance: 'light',
    theme: 'paper',
    zoom: 110,
  });
  // A Theme chosen in the same save is the one written.
  await put(JSON.stringify({ appearance: 'light' }));
  await settings.save({ theme: 'pencil' });
  expect(JSON.parse(await readFile(file(), 'utf8')).theme).toBe('pencil');
});

test('saves made at once land in the order made, each keeping the others', async () => {
  await put(JSON.stringify({ textSize: 18 }));
  const saves = [
    notebookSettings(notebook).save({ tabListWidth: 300 }),
    notebookSettings(notebook).save({ editorWidth: 800 }),
    notebookSettings(notebook).save({ tabListWidth: 240 }),
  ];
  const settled = await Promise.all(saves);
  expect(settled.map((loaded) => loaded.settings.tabListWidth)).toEqual([300, 300, 240]);
  expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({
    textSize: 18,
    tabListWidth: 240,
    editorWidth: 800,
  });
});

test('saving with no file writes one holding the change and the version', async () => {
  await notebookSettings(notebook).save({ avatar: 'N' });
  expect(JSON.parse(await readFile(file(), 'utf8'))).toEqual({ version: 1, avatar: 'N' });
});

test('a file that is not valid JSON, or from a newer Neuron, is never overwritten', async () => {
  for (const text of ['{ "textSize": ', JSON.stringify({ version: 9, textSize: 18 })]) {
    await put(text);
    await expect(notebookSettings(notebook).save({ textSize: 20 })).rejects.toThrow(
      'Settings not saved',
    );
    expect(await readFile(file(), 'utf8')).toBe(text);
  }
});

test('a file that cannot be read creates none of the default special folders', async () => {
  await put('{ "trashFolder": "_bin_", ');
  expect((await notebookSettings(notebook).load()).problem).toBe('invalid');
  await rm(file());
  await mkdir(file()); // there, but not readable as a file
  expect((await notebookSettings(notebook).load()).problem).toBe('invalid');
  expect(await readdir(notebook)).toEqual(['.neuron']);
});

test('Conflicted copies inside .neuron are ignored', async () => {
  await put(JSON.stringify({ textSize: 18 }));
  await put(JSON.stringify({ textSize: 30 }), "settings (Dev's conflicted copy 2026-12-06).json");
  expect((await notebookSettings(notebook).load()).settings.textSize).toBe(18);
});

test('a change saved by hand is reported without a restart', async () => {
  const settings = notebookSettings(notebook);
  await settings.load();
  const changed = new Promise<number>((done) => {
    const stop = settings.watch(({ settings: s }) => {
      if (s.textSize !== 21) return;
      stop();
      done(s.textSize);
    });
  });
  // FSEvents may miss a save made the instant the watch starts, so save again until one is seen.
  const saving = setInterval(() => void put(JSON.stringify({ textSize: 21 })), 200);
  await put(JSON.stringify({ textSize: 21 }));
  expect(await changed.finally(() => clearInterval(saving))).toBe(21);
});
