import { expect, test } from 'vitest';
import {
  DEFAULTS,
  accepts,
  family,
  isAvatar,
  readSettings,
  specialProblems,
  specialsDiffer,
  zoomed,
  type Settings,
} from './settings';

const defaults = {
  version: 1,
  theme: 'carbon',
  vibrantColours: false,
  font: 'system-ui',
  interfaceFont: '',
  monospaceFont: '',
  textSize: 15,
  quickFontSize: false,
  pinTabs: false,
  tabListWidth: 240,
  showRightSidebar: false,
  rightSidebarWidth: 240,
  zoom: 100,
  editorWidth: 680,
  avatar: '',
  attachmentFolder: '.attachment',
  archiveFolder: '.archive',
  trashFolder: '.trash',
  trashRetentionDays: 30,
  maxTabs: 20,
  shortcuts: {},
  viewIcons: ['Explorer', 'Bookmarks', 'Search'],
  actionIcons: ['New Note', 'New Drawing', 'New Todo'],
};

test('a Notebook with no file runs on the defaults', () => {
  expect(readSettings(undefined)).toEqual({ settings: defaults, problem: null, ignored: [] });
});

test('the file overrides the defaults key by key', () => {
  const text = JSON.stringify({
    textSize: 18,
    trashFolder: '_trash_',
    shortcuts: { Save: 'Mod+J' },
  });
  expect(readSettings(text).settings).toEqual({
    ...defaults,
    textSize: 18,
    trashFolder: '_trash_',
    shortcuts: { Save: 'Mod+J' },
  });
});

test('a file that is not valid JSON runs on the defaults and says so', () => {
  expect(readSettings('{ "textSize": 18,')).toEqual({
    settings: defaults,
    problem: 'invalid',
    ignored: [],
  });
  expect(readSettings('[1, 2]')).toEqual({ settings: defaults, problem: 'invalid', ignored: [] });
});

test('a value of the wrong kind falls back to its default', () => {
  const text = JSON.stringify({
    theme: 7,
    textSize: 'big',
    editorWidth: -1,
    archiveFolder: '../outside',
    trashFolder: '.neuron',
    attachmentFolder: '',
    trashRetentionDays: 1.5,
    shortcuts: { Save: 7, 'Close Note': 'Mod+Q' },
  });
  expect(readSettings(text)).toEqual({
    settings: { ...defaults, shortcuts: { 'Close Note': 'Mod+Q' } },
    problem: null,
    // Each refused value is named, so Settings can say the file disagrees.
    ignored: [
      'theme',
      'textSize',
      'editorWidth',
      'attachmentFolder',
      'archiveFolder',
      'trashFolder',
      'trashRetentionDays',
    ],
  });
});

test('a file from before the built-in Themes had names shows Paper where it said light, Carbon otherwise', () => {
  const theme = (file: object) => readSettings(JSON.stringify(file)).settings.theme;
  expect(theme({ appearance: 'light' })).toBe('paper');
  expect(theme({ theme: 'default', appearance: 'light' })).toBe('paper');
  for (const appearance of ['dark', 'system', undefined])
    for (const named of [{}, { theme: 'default' }])
      expect(theme({ ...named, appearance })).toBe('carbon');
  // A Theme the file names is kept, whatever the old key says.
  expect(theme({ theme: 'sepia', appearance: 'light' })).toBe('sepia');
  expect(theme({ theme: 'pencil', appearance: 'light' })).toBe('pencil');
  expect(theme({ theme: 'Pencil' })).toBe('pencil');
  // The old key is no Setting: it is neither read into the Settings nor reported.
  const read = readSettings(JSON.stringify({ appearance: 'sepia' }));
  expect(read.ignored).toEqual([]);
  expect(read.settings).not.toHaveProperty('appearance');
});

test('a file from a newer Neuron is read for the keys v1 knows, and flagged so it is never written', () => {
  expect(readSettings(JSON.stringify({ version: 2, textSize: 18 }))).toEqual({
    settings: { ...defaults, version: 2, textSize: 18 },
    problem: 'newer',
    ignored: [],
  });
});

test('an Avatar is one or two characters or one emoji, never more', () => {
  for (const avatar of ['', 'N', 'ab', '🌱', '👩🏽‍💻', '🇮🇳']) expect(isAvatar(avatar)).toBe(true);
  for (const avatar of ['abc', '🌱🌱🌱', 7]) expect(isAvatar(avatar)).toBe(false);
});

test('the three Special folder names are each one folder at the root, and differ', () => {
  expect(specialProblems(['.attachment', '.archive', '.trash'])).toEqual([null, null, null]);
  expect(specialProblems(['', 'a/b', '.neuron'])).toEqual([
    'One folder name, without / and not ., .. or .neuron',
    'One folder name, without / and not ., .. or .neuron',
    'One folder name, without / and not ., .. or .neuron',
  ]);
  expect(specialProblems(['Old', 'Old', 'Old'])).toEqual([
    null,
    'Already names another Special folder',
    'Already names another Special folder',
  ]);
});

test('Special folder names that differ only in case name one folder on the Mac', () => {
  expect(specialProblems(['Old', 'old', 'OLD'])).toEqual([
    null,
    'Already names another Special folder',
    'Already names another Special folder',
  ]);
  expect(specialProblems(['.attachment', '.Neuron', '.trash'])[1]).toBe(
    'One folder name, without / and not ., .. or .neuron',
  );
});

test('Zoom steps by ten, stops at 50 and 200, and resets to 100', () => {
  expect([zoomed(100, 1), zoomed(200, 1), zoomed(50, -1), zoomed(170, 0)]).toEqual([
    110, 200, 50, 100,
  ]);
});

test('a font name is quoted for CSS; a keyword or a stack is left as written', () => {
  expect(['Fira Code', '0xProto', 'serif', 'Georgia, serif', '"Inter"'].map(family)).toEqual([
    '"Fira Code"',
    '"0xProto"',
    'serif',
    'Georgia, serif',
    '"Inter"',
  ]);
});

test('a single value is checked as the file is read', () => {
  expect(accepts('zoom', 120)).toBe(true);
  expect(accepts('zoom', 500)).toBe(false);
  expect(accepts('editorWidth', '800')).toBe(false);
  expect(accepts('avatar', 'abc')).toBe(false);
  expect(accepts('trashFolder', '.trash')).toBe(true);
});

test('the most Tabs kept open is 20 unless the file gives a whole number from 1', () => {
  expect(readSettings(JSON.stringify({ maxTabs: 5 })).settings.maxTabs).toBe(5);
  for (const maxTabs of [0, -3, '5', 2.5])
    expect(readSettings(JSON.stringify({ maxTabs }))).toEqual({
      settings: defaults,
      problem: null,
      ignored: ['maxTabs'],
    });
});

test('the Left sidebar is 240px wide unless the file gives 180 to 400, else it is reported as ignored', () => {
  for (const tabListWidth of [180, 312, 400])
    expect(readSettings(JSON.stringify({ tabListWidth })).settings.tabListWidth).toBe(tabListWidth);
  for (const tabListWidth of [179, 401, '300', null])
    expect(readSettings(JSON.stringify({ tabListWidth }))).toEqual({
      settings: defaults,
      problem: null,
      ignored: ['tabListWidth'],
    });
});

test('the Right sidebar is hidden and 240px wide unless the file shows it or gives 240 to 400', () => {
  const file = JSON.stringify({ showRightSidebar: true, rightSidebarWidth: 312 });
  expect(readSettings(file)).toEqual({
    settings: { ...defaults, showRightSidebar: true, rightSidebarWidth: 312 },
    problem: null,
    ignored: [],
  });
  for (const rightSidebarWidth of [239, 401, '300', null])
    expect(readSettings(JSON.stringify({ rightSidebarWidth, showRightSidebar: 'yes' }))).toEqual({
      settings: defaults,
      problem: null,
      ignored: ['showRightSidebar', 'rightSidebarWidth'],
    });
});

test('only a change to a Special folder name makes the Special folders differ', () => {
  const others: Settings = { ...DEFAULTS, zoom: 150, pinTabs: true, textSize: 20 };
  expect(specialsDiffer(DEFAULTS, others)).toBe(false);
  expect(specialsDiffer(DEFAULTS, { ...DEFAULTS, attachmentFolder: 'Files' })).toBe(true);
  expect(specialsDiffer(DEFAULTS, { ...DEFAULTS, archiveFolder: 'Attic' })).toBe(true);
  expect(specialsDiffer(DEFAULTS, { ...DEFAULTS, trashFolder: 'Bin' })).toBe(true);
  // A change of case is a change: the listing compares names as written.
  expect(specialsDiffer(DEFAULTS, { ...DEFAULTS, trashFolder: '.Trash' })).toBe(true);
});

test('the Launchbar order is read from the file, one list per kind of icon', () => {
  const text = JSON.stringify({
    viewIcons: ['Search', 'Explorer', 'Bookmarks'],
    actionIcons: ['New Drawing', 'New Note'],
  });
  expect(readSettings(text).settings).toMatchObject({
    viewIcons: ['Search', 'Explorer', 'Bookmarks'],
    // New Todo is newer than this file: it takes its default place, last.
    actionIcons: ['New Drawing', 'New Note', 'New Todo'],
  });
});

test('an icon a saved order leaves out takes its default place among its kind', () => {
  const read = (saved: object) => readSettings(JSON.stringify(saved)).settings;
  // Saved before New Note was a Launchbar icon.
  expect(read({ actionIcons: ['New Drawing'] }).actionIcons).toEqual([
    'New Note',
    'New Drawing',
    'New Todo',
  ]);
  expect(read({ viewIcons: ['Search', 'Bookmarks'] }).viewIcons).toEqual([
    'Explorer',
    'Search',
    'Bookmarks',
  ]);
  // Nothing comes after Search by default, so it goes last.
  expect(read({ viewIcons: ['Bookmarks', 'Explorer'] }).viewIcons).toEqual([
    'Bookmarks',
    'Explorer',
    'Search',
  ]);
});

test('a Launchbar order never hides an icon or shows one twice', () => {
  const text = JSON.stringify({
    // Unknown, repeated, not a name, and an Action icon in the View icons' list.
    viewIcons: ['Search', 'Timeline', 'Search', 7, 'New Drawing'],
    actionIcons: [],
  });
  expect(readSettings(text)).toMatchObject({
    settings: {
      viewIcons: ['Explorer', 'Bookmarks', 'Search'],
      actionIcons: ['New Note', 'New Drawing', 'New Todo'],
    },
    ignored: [],
  });
});

test('a Launchbar order that is not a list shows the default and is reported as ignored', () => {
  const text = JSON.stringify({ viewIcons: 'Search', actionIcons: { 0: 'New Drawing' } });
  expect(readSettings(text)).toMatchObject({
    settings: {
      viewIcons: ['Explorer', 'Bookmarks', 'Search'],
      actionIcons: ['New Note', 'New Drawing', 'New Todo'],
    },
    ignored: ['viewIcons', 'actionIcons'],
  });
});

test('vibrant colours are off unless the file turns them on; anything but true or false is ignored', () => {
  const read = (vibrantColours: unknown) => readSettings(JSON.stringify({ vibrantColours }));
  expect(readSettings('{}').settings.vibrantColours).toBe(false);
  expect(read(true)).toMatchObject({ settings: { vibrantColours: true }, ignored: [] });
  for (const bad of ['true', 1, null, {}]) {
    const { settings, ignored } = read(bad);
    expect(settings.vibrantColours, `${JSON.stringify(bad)}`).toBe(false);
    expect(ignored, `${JSON.stringify(bad)}`).toHaveLength(1);
  }
});
