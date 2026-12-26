import { expect, test } from 'vitest';
import { boardKey, cancels } from './boardKeys';
import { commands, rebind } from './commands';

/** A keydown as macOS reports it. */
const key = (key: string, mods: { meta?: true; ctrl?: true; shift?: true; alt?: true } = {}) =>
  ({
    type: 'keydown',
    key,
    code: '',
    metaKey: !!mods.meta,
    ctrlKey: !!mods.ctrl,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
  }) as KeyboardEvent;

const all = rebind(commands, {});
const nothing = () => false;

test("Neuron's keys run Neuron's Command", () => {
  for (const e of [
    key('p', { meta: true }),
    key('p', { meta: true, shift: true }),
    key('o', { meta: true }),
    key('s', { meta: true }),
    key('e', { meta: true, shift: true }),
    key('d', { meta: true, shift: true }),
    key(',', { meta: true }),
    key('w', { meta: true }),
    key('n', { meta: true }),
    key('n', { meta: true, shift: true }),
    key('r', { meta: true, shift: true }),
    key('a', { meta: true, shift: true }),
    key('1', { meta: true }),
    key('9', { meta: true }),
    key('Tab', { ctrl: true }),
    key('Tab', { ctrl: true, shift: true }),
    key('ArrowLeft', { meta: true, alt: true }),
    key('ArrowRight', { meta: true, alt: true }),
  ])
    expect(boardKey(e, all, nothing)).toHaveProperty('run');
  expect(boardKey(key('3', { meta: true }), all, nothing)).toHaveProperty('name', 'Go to Tab 3');
  // Copy Path takes ⌥⌘C from Excalidraw's Copy styles, which stays in its right-click menu.
  expect(
    boardKey({ ...key('ç', { meta: true, alt: true }), code: 'KeyC' }, all, nothing),
  ).toHaveProperty('name', 'Copy Path');
});

test("Excalidraw's keys reach it", () => {
  for (const e of [
    key('z', { meta: true }),
    key('z', { meta: true, shift: true }),
    key('f', { meta: true }),
    key('k', { meta: true }),
    key('d', { meta: true }),
    key('a', { meta: true }),
    key('c', { meta: true }),
    key('v', { meta: true }),
    key('v', { meta: true, shift: true }),
    key('g', { meta: true }),
    key('ArrowLeft'),
    key('=', { meta: true }),
    key('Enter', { meta: true }),
    key('r'),
    key('?', { shift: true }),
  ])
    expect(boardKey(e, all, nothing)).toBeUndefined();
});

test('the dead keys do nothing, for Neuron and Excalidraw alike', () => {
  for (const e of [
    key('s', { meta: true, shift: true }),
    key('Backspace', { meta: true }),
    key('\\', { meta: true }),
    key('\\', { meta: true, shift: true }),
    key('e', { meta: true }),
  ])
    expect(boardKey(e, all, nothing)).toBe('dead');
});

test('a key a Shortcut override moved onto follows it', () => {
  const moved = rebind(commands, { 'Save now': 'Mod+Shift+S' });
  expect(boardKey(key('s', { meta: true, shift: true }), moved, nothing)).toHaveProperty(
    'name',
    'Save now',
  );
  expect(boardKey(key('s', { meta: true }), moved, nothing)).toBeUndefined();
});

test('a dead key follows its Command when a Shortcut override moves it', () => {
  const moved = rebind(commands, { Split: 'Mod+Shift+L' });
  expect(boardKey(key('l', { meta: true, shift: true }), moved, nothing)).toBe('dead');
  expect(boardKey(key('\\', { meta: true }), moved, nothing)).toBeUndefined();
});

test('Esc goes to Excalidraw while it has something to cancel, otherwise puts the Drawing away', () => {
  expect(boardKey(key('Escape'), all, () => true)).toBeUndefined();
  expect(boardKey(key('Escape'), all, nothing)).toBe('away');
});

const idle = {
  selectedElementIds: {},
  newElement: null,
  multiElement: null,
  selectionElement: null,
  editingTextElement: null,
  selectedLinearElement: null,
  isCropping: false,
  activeTool: { type: 'selection' },
  openMenu: null,
  openPopup: null,
  openDialog: null,
  openSidebar: null,
  contextMenu: null,
  showHyperlinkPopup: false,
};

test('Excalidraw has nothing to cancel only when idle on the selection tool', () => {
  expect(cancels(idle)).toBe(false);
  for (const busy of [
    { selectedElementIds: { a: true } },
    { newElement: {} },
    { multiElement: {} },
    { selectionElement: {} },
    { editingTextElement: {} },
    { selectedLinearElement: {} },
    { isCropping: true },
    { activeTool: { type: 'rectangle' } },
    { openMenu: 'canvas' },
    { openPopup: 'fontFamily' },
    { openDialog: { name: 'help' } },
    { openSidebar: { name: 'search' } },
    { contextMenu: {} },
    { showHyperlinkPopup: 'editor' },
  ])
    expect(cancels({ ...idle, ...busy })).toBe(true);
});
