import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import carbon from '../shared/themes/carbon.json';
import paper from '../shared/themes/paper.json';
import sapphire from '../shared/themes/sapphire.json';
import { themeOf } from '../shared/theme';
import { inTurn } from './in-turn';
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

const themesDir = () => join(notebook, '.neuron', 'themes');

test('colours changed at once all land, and what an agent wrote beside them is kept', async () => {
  const themes = notebookThemes(notebook);
  await put('Mine.json', '{"version":1,"note":"kept","dark":{"error":"#cccccc"}}');
  const edit = { name: 'Mine', scheme: 'dark' } as const;
  const [, last] = await Promise.all([
    themes.setColour({ ...edit, role: 'canvas', colour: '#101010' }),
    // Another caller for the same Notebook, as main makes one for each call.
    notebookThemes(notebook).setColour({ ...edit, role: 'text', colour: '#eeeeee' }),
  ]);
  const files = await themes.read();
  expect(JSON.parse(files.Mine!)).toEqual({
    version: 1,
    note: 'kept',
    dark: { error: '#cccccc', canvas: '#101010', text: '#eeeeee' },
  });
  expect(last).toEqual(files);
  expect(await readdir(themesDir())).toEqual(['Mine.json']); // nothing left behind
});

test('a colour is refused for a file that is missing, broken, newer, built in or outside the folder', async () => {
  const themes = notebookThemes(notebook);
  const held = {
    'Bad.json': '{ not json',
    'Newer.json': '{"version":2,"dark":{}}',
    'Carbon.json': '{"version":1,"dark":{}}',
  };
  for (const [name, text] of Object.entries(held)) await put(name, text);
  await settings({ dark: {} });
  await writeFile(join(notebook, 'Outside.json'), '{"dark":{}}');
  const names = ['Gone', 'Bad', 'Newer', 'Carbon', '../settings', '../../Outside', '__proto__', ''];
  for (const name of [...names, join(notebook, 'Outside')])
    await expect(
      themes.setColour({ name, scheme: 'dark', role: 'canvas', colour: '#101010' }),
      `${name}`,
    ).rejects.toThrow('the Theme file is missing, broken or from a newer Neuron');
  for (const [name, text] of Object.entries(held))
    expect(await readFile(join(themesDir(), name), 'utf8')).toBe(text);
  expect(await readFile(join(notebook, '.neuron', 'settings.json'), 'utf8')).toBe('{"dark":{}}');
  expect(await readFile(join(notebook, 'Outside.json'), 'utf8')).toBe('{"dark":{}}');
  expect((await readdir(notebook)).sort()).toEqual(['.neuron', 'Outside.json']);
  expect((await readdir(themesDir())).sort()).toEqual(Object.keys(held).sort());
  // A refused change does not hold up the next one.
  await put('Mine.json', '{"version":1,"dark":{}}');
  const files = await themes.setColour({
    name: 'Mine',
    scheme: 'dark',
    role: 'canvas',
    colour: '#101010',
  });
  expect(JSON.parse(files.Mine!).dark).toEqual({ canvas: '#101010' });
});

test('a change from outside waits for a save under way, so older files never land after its answer', async () => {
  await put('Mine.json', 'a');
  let done = () => {};
  const saving = inTurn(themesDir(), () => new Promise<void>((ok) => (done = ok)));
  const heard: Record<string, string>[] = [];
  let hear = () => {};
  const first = new Promise<void>((ok) => (hear = ok));
  const stop = notebookThemes(notebook).watch((files) => (heard.push(files), hear()));
  // As above: saved again and again, since FSEvents may miss the first.
  for (let i = 0; i < 4; i++) {
    await put('Mine.json', `outside ${i}`);
    await new Promise((ok) => setTimeout(ok, 150));
  }
  expect(heard).toEqual([]);
  await put('Mine.json', 'saved');
  done();
  await saving;
  await first;
  stop();
  expect(heard[0]).toEqual({ Mine: 'saved' });
});

const unheard = () => {};

test('a sample is the built-in Theme as shipped under the name chosen, and its colours can be changed', async () => {
  const themes = notebookThemes(notebook);
  await themes.makeFolder(); // a Notebook that has no themes folder yet
  expect(await themes.saveSample('sapphire', join(themesDir(), 'Dusk.json'), unheard)).toBeNull();
  expect(await readdir(themesDir())).toEqual(['Dusk.json']); // nothing left behind
  const files = await themes.read();
  // Every colour that can be vibrant is there to change: the one Sapphire leaves out as it shows.
  const vibrant = { dark: { ...sapphire.vibrant.dark, codeComment: sapphire.dark.textMuted } };
  expect(JSON.parse(files.Dusk!)).toEqual({ ...sapphire, name: 'Dusk', vibrant });
  expect(themeOf('Dusk', files)).toMatchObject({ problem: null, faults: [] });
  await themes.setColour({ name: 'Dusk', scheme: 'dark', role: 'canvas', colour: '#101010' });
  expect(JSON.parse((await themes.read()).Dusk!).dark.canvas).toBe('#101010');
});

test('a sample is refused, saying why, under a name Neuron ignores in the themes folder, and only there', async () => {
  const themes = notebookThemes(notebook);
  await themes.makeFolder();
  // The folder by another path, as the Save dialog may give it.
  await symlink(themesDir(), join(notebook, 'linked'));
  for (const file of ['neon.json', 'Neon.json', 'CARBON.json', 'default.json'])
    for (const folder of [themesDir(), join(notebook, 'linked')])
      expect(await themes.saveSample('neon', join(folder, file), unheard), `${file}`).toContain(
        'another name',
      );
  for (const file of ['Mine.txt', 'Mine', 'Mine.JSON'])
    expect(await themes.saveSample('neon', join(themesDir(), file), unheard), `${file}`).toContain(
      '.json',
    );
  expect(await readdir(themesDir())).toEqual([]);
  expect(await themes.saveSample('neon', join(notebook, 'neon.json'), unheard)).toBeNull();
  expect(JSON.parse(await readFile(join(notebook, 'neon.json'), 'utf8')).name).toBe('neon');
});

test('a sample that cannot be saved leaves the file already there as it was', async () => {
  const themes = notebookThemes(notebook);
  await put('Mine.json', 'mine');
  await chmod(themesDir(), 0o555);
  try {
    await expect(
      themes.saveSample('neon', join(themesDir(), 'Mine.json'), unheard),
    ).rejects.toThrow('EACCES');
  } finally {
    await chmod(themesDir(), 0o755);
  }
  expect(await themes.read()).toEqual({ Mine: 'mine' });
  // Refused only as it takes its place: a folder has the name.
  await mkdir(join(themesDir(), 'Folder.json'));
  await expect(
    themes.saveSample('neon', join(themesDir(), 'Folder.json'), unheard),
  ).rejects.toThrow('EISDIR');
  expect((await readdir(themesDir())).sort()).toEqual(['Folder.json', 'Mine.json']);
});

test('a sample tells of the Theme files before the next change is made, so its list is never older than that change', async () => {
  const themes = notebookThemes(notebook);
  await themes.makeFolder();
  let done = () => {};
  const saving = inTurn(themesDir(), () => new Promise<void>((ok) => (done = ok)));
  const heard: string[] = [];
  const sample = themes.saveSample('neon', join(themesDir(), 'Dusk.json'), (files) =>
    heard.push(...Object.keys(files)),
  );
  await new Promise((ok) => setTimeout(ok, 100)); // the sample is waiting its turn
  const next = inTurn(themesDir(), async () => heard.push('the next change'));
  done();
  await Promise.all([saving, sample, next]);
  expect(heard).toEqual(['Dusk', 'the next change']);
});

test('a sample saved over a file of the same name in another case is judged by the name that file keeps', async () => {
  const themes = notebookThemes(notebook);
  await put('default.json', 'old');
  await put('Mine.JSON', 'old');
  await put('dusk.json', 'old');
  const save = (file: string) => themes.saveSample('neon', join(themesDir(), file), unheard);
  expect(await save('Default.json')).toContain('“default”');
  expect(await save('Mine.json')).toContain('.json');
  expect(await themes.read()).toEqual({ default: 'old', dusk: 'old' });
  expect(await save('Dusk.json')).toBeNull();
  expect(JSON.parse((await themes.read()).dusk!).name).toBe('dusk');
  await rm(join(themesDir(), 'default.json'));
  expect(await save('Default.json')).toBeNull();
  expect(Object.keys(await themes.read())).toContain('Default');
});
