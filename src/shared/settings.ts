/**
 * A Notebook's Settings (spec section 17), read from `.neuron/settings.json`. The file is the
 * source of truth; this reads it for the keys v1 knows and leaves every other key alone.
 */
import { isBuiltIn } from './theme';

/** The file shape this build reads and writes. A file with a higher `version` is read, never written. */
export const VERSION = 1;

export type Settings = {
  version: number;
  /** A built-in Theme (`carbon`, `pencil`, `sapphire`, `neon`, `paper`), or a Theme file's name under `.neuron/themes/`. */
  theme: string;
  /** The Theme's vibrant colours show over its own; nothing changes in a Theme that has none. */
  vibrantColours: boolean;
  /** The Text font, as a CSS font family; `system-ui` means unset, which follows the Interface font. */
  font: string;
  /** The Interface font, as a CSS font family; empty is the Mac's system font. */
  interfaceFont: string;
  /** The Monospace font, as a CSS font family; empty is the Mac's system monospace. */
  monospaceFont: string;
  /** The Font size, in pixels. */
  textSize: number;
  /** Ctrl+scroll and pinch over a Note change the Font size. */
  quickFontSize: boolean;
  /** The Left sidebar is shown. The key is from when it was the Tab list, and pinned. */
  pinTabs: boolean;
  /** The Left sidebar's width, in pixels, floating and shown; set by dragging its right edge. */
  tabListWidth: number;
  /** The Right sidebar is shown. */
  showRightSidebar: boolean;
  /** The Right sidebar's width, in pixels, floating and shown; set by dragging its left edge. */
  rightSidebarWidth: number;
  /** The Zoom, in percent. */
  zoom: number;
  /** The Editor's column width, in pixels. */
  editorWidth: number;
  /** One or two characters or an emoji; empty shows the Notebook name's first letter. */
  avatar: string;
  attachmentFolder: string;
  archiveFolder: string;
  trashFolder: string;
  /** Days a Note stays in the Trash; 0 means never deleted. */
  trashRetentionDays: number;
  /** The most Tabs kept open; past it the oldest opened close (first in, first out). */
  maxTabs: number;
  /** Command names mapped to keys, in TanStack Hotkeys form (`Mod+Shift+K`). */
  shortcuts: Record<string, string>;
  /** The Launchbar order of the View icons, left of the divider, each by its Command's name. */
  viewIcons: string[];
  /** The Launchbar order of the Action icons, right of the divider, each by its Command's name. */
  actionIcons: string[];
};

/** `invalid`: the file is not a JSON object. `newer`: its `version` is above `VERSION`. */
export type Problem = 'invalid' | 'newer' | null;

/** `ignored`: keys the file holds with a value Neuron cannot use, so their defaults apply. */
export type Loaded = { settings: Settings; problem: Problem; ignored: (keyof Settings)[] };

export const DEFAULTS: Settings = {
  version: VERSION,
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

/**
 * `order` as a Launchbar order of the icons `known` (a kind's default order): unknown names and
 * repeats are skipped, and an icon left out, as one newer than the file is, takes its default place:
 * before the first icon that comes after it by default, else last.
 */
export const iconOrder = (order: readonly unknown[], known: readonly string[]): string[] => {
  const icons = known.filter((name) => order.includes(name));
  icons.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const [i, name] of known.entries()) {
    if (icons.includes(name)) continue;
    const next = icons.findIndex((other) => known.indexOf(other) > i);
    icons.splice(next < 0 ? icons.length : next, 0, name);
  }
  return icons;
};

/** The Zoom's range and step, in percent. */
export const ZOOM = { min: 50, max: 200, step: 10 };
/** The Left sidebar's width range, in pixels. */
export const LEFT_SIDEBAR_WIDTH = { min: 180, max: 400 };
/** The Right sidebar's, in pixels: never too narrow for a whole calendar. */
export const RIGHT_SIDEBAR_WIDTH = { min: 240, max: 400 };
/** The Font size slider's range, in pixels; the file itself takes 8 to 48. */
export const FONT_SIZE = { min: 10, max: 30 };

/** The Zoom one step in (`1`) or out (`-1`) from `zoom`, or reset (`0`). */
export const zoomed = (zoom: number, step: -1 | 0 | 1) =>
  step === 0 ? DEFAULTS.zoom : Math.min(ZOOM.max, Math.max(ZOOM.min, zoom + step * ZOOM.step));

/** A font Setting as CSS: a bare font name is quoted, a keyword (`serif`) or a hand-written stack is left alone. */
export const family = (font: string) =>
  /[,"']|^[a-z-]+$/.test(font) ? font : JSON.stringify(font);

type Check = (v: unknown) => boolean;

const graphemes = new Intl.Segmenter();
/** One or two characters or one emoji, an emoji counting as one however many code points it takes. */
export const isAvatar: Check = (v) =>
  typeof v === 'string' && [...graphemes.segment(v)].length <= 2;
const text: Check = (v) => typeof v === 'string' && v.trim() !== '';
const size =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && v >= min && v <= max;
const FOLDER = 'One folder name, without / and not ., .. or .neuron';
/** One folder at the Notebook root: no separators, not `.`, `..` or `.neuron`. */
const folder: Check = (v) =>
  typeof v === 'string' && /^[^/\\]+$/.test(v) && !['.', '..', '.neuron'].includes(v.toLowerCase());
/**
 * Why each Special folder name (Attachments, Archive, Trash) cannot be used, or null when it can:
 * each is one folder at the root, and the three differ, ignoring case as the Mac's disk does.
 */
export const specialProblems = (names: readonly unknown[]) =>
  names.map((name, i) =>
    !folder(name)
      ? FOLDER
      : names.slice(0, i).some((other) => sameFolder(other, name as string))
        ? 'Already names another Special folder'
        : null,
  );
/** The Special folders, as a Notebook's Settings name them. */
export type Specials = Pick<Settings, 'attachmentFolder' | 'archiveFolder' | 'trashFolder'>;
/** Whether `a` and `b` name the Special folders differently: of all Settings, only these change which Notes Neuron lists. */
export const specialsDiffer = (a: Specials, b: Specials) =>
  specialFolders(a).some((folder, i) => folder !== specialFolders(b)[i]);
/** The Special folders `specials` names, in one list: Attachments, Archive, Trash. */
export const specialFolders = (specials: Specials): string[] => [
  specials.attachmentFolder,
  specials.archiveFolder,
  specials.trashFolder,
];
/** Only the Special folders of `settings`, which may hold more. */
export const specialsOf = ({
  attachmentFolder,
  archiveFolder,
  trashFolder,
}: Specials): Specials => ({
  attachmentFolder,
  archiveFolder,
  trashFolder,
});
/** Whether two folder names point at one folder on the Mac's case-insensitive disk. */
export const sameFolder = (a: unknown, b: string) =>
  typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const whole: Check = (v) => Number.isInteger(v) && (v as number) >= 0;

const checks: { [K in keyof Settings]: Check } = {
  version: whole,
  theme: text,
  vibrantColours: (v) => typeof v === 'boolean',
  font: text,
  interfaceFont: (v) => typeof v === 'string',
  monospaceFont: (v) => typeof v === 'string',
  textSize: size(8, 48),
  quickFontSize: (v) => typeof v === 'boolean',
  pinTabs: (v) => typeof v === 'boolean',
  tabListWidth: size(LEFT_SIDEBAR_WIDTH.min, LEFT_SIDEBAR_WIDTH.max),
  showRightSidebar: (v) => typeof v === 'boolean',
  rightSidebarWidth: size(RIGHT_SIDEBAR_WIDTH.min, RIGHT_SIDEBAR_WIDTH.max),
  zoom: size(ZOOM.min, ZOOM.max),
  editorWidth: size(320, 2000),
  avatar: isAvatar,
  attachmentFolder: folder,
  archiveFolder: folder,
  trashFolder: folder,
  trashRetentionDays: whole,
  maxTabs: (v) => whole(v) && (v as number) >= 1,
  shortcuts: (v) => typeof v === 'object' && v !== null && !Array.isArray(v),
  viewIcons: Array.isArray,
  actionIcons: Array.isArray,
};

/** Whether `value` is one the `key` Setting can hold, as the file is read. */
export const accepts = (key: keyof Settings, value: unknown) => checks[key](value);

/** What each Setting takes, said where a value it cannot use was typed or found. */
export const TAKES: { [K in keyof Settings]: string } = {
  version: 'A whole number',
  theme: 'A Theme’s name',
  vibrantColours: 'On or off',
  font: 'A font’s name',
  interfaceFont: 'A font’s name',
  monospaceFont: 'A font’s name',
  textSize: '8 to 48',
  quickFontSize: 'On or off',
  pinTabs: 'On or off',
  tabListWidth: `${LEFT_SIDEBAR_WIDTH.min} to ${LEFT_SIDEBAR_WIDTH.max}`,
  showRightSidebar: 'On or off',
  rightSidebarWidth: `${RIGHT_SIDEBAR_WIDTH.min} to ${RIGHT_SIDEBAR_WIDTH.max}`,
  zoom: `${ZOOM.min} to ${ZOOM.max}`,
  editorWidth: '320 to 2000',
  avatar: 'One or two characters, or an emoji',
  attachmentFolder: FOLDER,
  archiveFolder: FOLDER,
  trashFolder: FOLDER,
  trashRetentionDays: 'A whole number of days, 0 or more',
  maxTabs: 'A whole number, 1 or more',
  shortcuts: 'Command names, each with its keys',
  viewIcons: 'A list of View icons by name',
  actionIcons: 'A list of Action icons by name',
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The Theme of a file written before the built-in Themes had names, when one stock Theme,
 * `default`, showed light or dark by an `appearance` key: Paper where that says `light`, Carbon
 * otherwise. Undefined when the file names its Theme, or holds neither key.
 */
export const earlierTheme = (raw: Record<string, unknown>) =>
  raw.theme === 'default' || (raw.theme === undefined && raw.appearance !== undefined)
    ? raw.appearance === 'light'
      ? 'paper'
      : DEFAULTS.theme
    : undefined;

/** The Settings in the file's `text`, or the defaults when there is no file. Never throws. */
export function readSettings(text: string | undefined): Loaded {
  if (text === undefined) return { settings: DEFAULTS, problem: null, ignored: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  if (!isObject(raw)) return { settings: DEFAULTS, problem: 'invalid', ignored: [] };
  const settings = { ...DEFAULTS } as Record<string, unknown>;
  const ignored: (keyof Settings)[] = [];
  for (const [key, check] of Object.entries(checks)) {
    if (check(raw[key])) settings[key] = raw[key];
    else if (raw[key] !== undefined) ignored.push(key as keyof Settings);
  }
  const theme = earlierTheme(raw) ?? (settings.theme as string);
  // A built-in Theme is named in lower case, however the file spells it.
  settings.theme = isBuiltIn(theme) ? theme.toLowerCase() : theme;
  settings.shortcuts = Object.fromEntries(
    Object.entries(settings.shortcuts as object).filter(([, key]) => typeof key === 'string'),
  );
  settings.viewIcons = iconOrder(settings.viewIcons as unknown[], DEFAULTS.viewIcons);
  settings.actionIcons = iconOrder(settings.actionIcons as unknown[], DEFAULTS.actionIcons);
  const read = settings as Settings;
  return { settings: read, problem: read.version > VERSION ? 'newer' : null, ignored };
}
