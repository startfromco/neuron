import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { notebookThemes } from './themes';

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
