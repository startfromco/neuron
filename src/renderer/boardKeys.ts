/**
 * Keys on the Drawing board (spec section 26): keys that move around the window are Neuron's, keys
 * that edit the drawing are Excalidraw's. Excalidraw has no remap option, so Neuron takes its own
 * keys before Excalidraw sees them.
 */
import { matchesKeyboardEvent, type RegisterableHotkeyChord } from '@tanstack/react-hotkeys';
import type { Command } from './commands';

/** The Commands whose Shortcuts stay Neuron's while a Drawing shows. */
export const neuronKeys = new Set([
  'Command palette',
  'Search',
  'Switch Notebook',
  'Save now',
  'Explorer',
  'Favourites',
  'Settings',
  'Close',
  'New Note',
  'New Folder',
  'New Drawing',
  'Rename',
  'Archive',
  ...Array.from({ length: 9 }, (_, i) => `Go to Tab ${i + 1}`),
  'Next Tab',
  'Previous Tab',
]);

/** Keys that do nothing on the Drawing board, for Neuron and Excalidraw alike. */
const dead: RegisterableHotkeyChord[] = [
  'Mod+Shift+S',
  'Mod+Backspace',
  'Mod+\\',
  'Mod+Shift+\\' as RegisterableHotkeyChord,
  'Mod+E',
];

/**
 * What a key does while a Drawing shows: Neuron's Command whose Shortcut it is, `dead` for nothing,
 * `away` to put the Drawing away, or undefined to leave it to Excalidraw. `busy` says whether
 * Excalidraw has something for Esc to cancel.
 */
export function boardKey(
  e: KeyboardEvent,
  commands: Command[],
  busy: () => boolean,
): Command | 'dead' | 'away' | undefined {
  if (e.key === 'Escape') return busy() ? undefined : 'away';
  const match = (chord: RegisterableHotkeyChord) => matchesKeyboardEvent(e, chord, 'mac');
  const ours = commands.find((c) => neuronKeys.has(c.name) && c.shortcut && match(c.shortcut));
  return ours ?? (dead.some(match) ? 'dead' : undefined);
}

/** Whether Esc has something to cancel in Excalidraw, from its `appState`. */
export const cancels = (s: {
  selectedElementIds: object;
  newElement: unknown;
  multiElement: unknown;
  selectionElement: unknown;
  editingTextElement: unknown;
  selectedLinearElement: unknown;
  isCropping: boolean;
  activeTool: { type: string };
  openMenu: unknown;
  openPopup: unknown;
  openDialog: unknown;
  openSidebar: unknown;
  contextMenu: unknown;
  showHyperlinkPopup: unknown;
}) =>
  Object.keys(s.selectedElementIds).length > 0 ||
  s.activeTool.type !== 'selection' ||
  s.isCropping ||
  [
    s.newElement,
    s.multiElement,
    s.selectionElement,
    s.editingTextElement,
    s.selectedLinearElement,
    s.openMenu,
    s.openPopup,
    s.openDialog,
    s.openSidebar,
    s.contextMenu,
    s.showHyperlinkPopup,
  ].some(Boolean);
