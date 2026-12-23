import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import carbon from '../shared/themes/carbon.json';
import paper from '../shared/themes/paper.json';
import sapphire from '../shared/themes/sapphire.json';
import { firstCanvas, notebookThemes } from './themes';

let notebook: string;
const put = async (name: string, text: string) => {
  await mkdir(join(notebook, '.neuron', 'themes'), { recursive: true });
  await writeFile(join(notebook, '.neuron', 'themes', name), text);
};

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-themes-'));
  await mkdir(join(notebook, '.neuron'));
});

afterEach(async () => {
  await rm(notebook, { recursive: true, force: true });
});

test('a Notebook with no themes folder has no Theme files', async () => {
  expect(await notebookThemes(notebook).read()).toEqual({});
});

test('each .json file in .neuron/themes is a Theme file, by name', async () => {
  await put('Sepia.json', '{"version":1}');
  await put('notes.txt', 'not a theme');
  expect(await notebookThemes(notebook).read()).toEqual({ Sepia: '{"version":1}' });
});

test('a Theme file saved by hand is reported without a restart', async () => {
  const themes = notebookThemes(notebook);
  const changed = new Promise<Record<string, string>>((done) => {
    const stop = themes.watch((files) => {
      if (files.Night !== 'b') return;
      stop();
      done(files);
    });
  });
  // FSEvents may miss a save made the instant the watch starts, so save again until one is seen.
  const saving = setInterval(() => void put('Night.json', 'b'), 200);
  await put('Night.json', 'b');
  expect(await changed.finally(() => clearInterval(saving))).toEqual({ Night: 'b' });
});

const settings = (value: object) =>
  writeFile(join(notebook, '.neuron', 'settings.json'), JSON.stringify(value));

test('a window’s first canvas is its Notebook’s Theme’s, so a light Notebook never opens dark', async () => {
  expect(await firstCanvas(null, false)).toBe(carbon.dark.canvas); // no Notebook: Carbon
  expect(await firstCanvas(notebook, false)).toBe(carbon.dark.canvas); // no Settings yet: Carbon
  await settings({ theme: 'paper' });
  expect(await firstCanvas(notebook, true)).toBe(paper.light.canvas);
  await settings({ theme: 'sapphire' });
  expect(await firstCanvas(notebook, false)).toBe(sapphire.dark.canvas);
  await settings({ appearance: 'light' }); // a file from before the built-in Themes
  expect(await firstCanvas(notebook, true)).toBe(paper.light.canvas);
});

test('a Theme file’s first canvas follows the Mac where it has both lists; a missing file’s is Carbon’s', async () => {
  await settings({ theme: 'Sepia' });
  expect(await firstCanvas(notebook, false)).toBe(carbon.dark.canvas);
  await put(
    'Sepia.json',
    JSON.stringify({ light: { canvas: '#f4ecd8' }, dark: { canvas: '#2b2620' } }),
  );
  expect(await firstCanvas(notebook, false)).toBe('#f4ecd8');
  expect(await firstCanvas(notebook, true)).toBe('#2b2620');
});
