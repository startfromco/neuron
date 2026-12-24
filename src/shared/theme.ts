/**
 * Themes (spec section 18): colours only, thirteen named roles and seven optional ones, a `light`
 * list, a `dark` list or both. The built-in Themes (Carbon, Pencil, Sapphire, Neon, Paper) are
 * files of the same shape as a user's `.neuron/themes/<name>.json`, each with one list.
 */
import carbon from './themes/carbon.json';
import neon from './themes/neon.json';
import paper from './themes/paper.json';
import pencil from './themes/pencil.json';
import sapphire from './themes/sapphire.json';
import {
  ALL_ROLES,
  specOf,
  type AnyRole,
  type Ground,
  type OptionalRole,
  type Role,
} from './themeRoles';

export type Colours = Record<Role, string> & Partial<Record<OptionalRole, string>>;
export type Scheme = 'light' | 'dark';
export type Theme = { light?: Partial<Colours>; dark?: Partial<Colours> };
/** The Theme file shape this Neuron knows. A file with a higher `version` is still shown. */
export const THEME_VERSION = 1;
/**
 * `missing`: no file by the name the `theme` Setting gives. `invalid`: not a Theme file.
 * `newer`: shown, but its `version` is above `THEME_VERSION`.
 */
export type ThemeProblem = 'missing' | 'invalid' | 'newer' | null;
/** One thing in a Theme file that does not show as its writer meant; the rest of the file still applies. */
export type ThemeFault =
  /** The colour of `role` is `ratio` to 1 on `ground` at worst, below the `least` it needs. */
  | { kind: 'faint'; scheme: Scheme; role: AnyRole; ground: Ground; ratio: number; least: number }
  /** `value` is not a plain hex colour, so `role` is left out. */
  | { kind: 'colour'; scheme: Scheme; role: AnyRole; value: string }
  /** `key` names no role. */
  | { kind: 'unknown'; scheme: Scheme; key: string }
  /** `value`, where the `scheme` list belongs, is not an object, so the Theme has no such list. */
  | { kind: 'list'; scheme: Scheme; value: string };
/** What a Theme name shows, and what is wrong with its file. */
export type ThemeRead = { theme: Theme; problem: ThemeProblem; faults: ThemeFault[] };

/** The built-in Themes by the name the `theme` Setting gives them, the default first. */
const BUILT_IN: Record<string, Theme & { name: string }> = {
  carbon,
  pencil,
  sapphire,
  neon,
  paper,
};
/**
 * Whether `name` names a built-in Theme, which a Theme file of that name never replaces. Case is
 * ignored, as the Mac's disk ignores it: `Carbon.json` is `carbon.json`.
 */
export const isBuiltIn = (name: string) => Object.hasOwn(BUILT_IN, name.toLowerCase());
/** A built-in Theme's name on screen. */
export const builtInLabel = (name: string) => BUILT_IN[name.toLowerCase()]!.name;
/** A built-in Theme as the text of a Theme file called `name`. */
export const sampleOf = (builtIn: string, name: string) =>
  `${JSON.stringify({ ...BUILT_IN[builtIn.toLowerCase()], name }, null, 2)}\n`;
/** Whether Neuron never offers a Theme file called `name`, in any case: it is a built-in Theme's name, or the old `default`. */
export const isReserved = (name: string) => isBuiltIn(name) || name.toLowerCase() === 'default';
/**
 * The Themes a Notebook can choose, as every list of them shows: the built-in ones, then its Theme
 * `files` by name. A file named as a built-in Theme is left out, and so is `default`, the name
 * Settings files gave the one stock Theme before the built-in Themes had names.
 */
export const themeChoices = (files: readonly string[] = []) => [
  ...Object.entries(BUILT_IN).map(([value, { name }]) => ({ value, label: name })),
  ...files
    .filter((name) => !isBuiltIn(name) && name !== 'default')
    .sort()
    .map((value) => ({ value, label: value })),
];
/** The Theme shown where no Notebook's own can be: Carbon. */
export const STOCK: Theme = carbon;
/** What a Theme file's missing roles fall back to, by list. */
const FALLBACK: Record<Scheme, Colours> = { light: paper.light, dark: carbon.dark };

// Plain hex colours only, so a Theme file can never carry CSS.
const COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
export const isColour = (v: unknown): v is string => typeof v === 'string' && COLOUR.test(v);
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const isRole = (key: string): key is AnyRole => (ALL_ROLES as string[]).includes(key);

/** Whether the Theme file `raw` is from a Neuron that may know more than this one. */
export const isNewer = (raw: Record<string, unknown>) =>
  typeof raw.version === 'number' && raw.version > THEME_VERSION;

/** One list of a Theme file: the colours it holds, and the entries Neuron cannot use. */
function list(raw: Record<string, unknown>, scheme: Scheme) {
  const colours: Partial<Colours> = {};
  const faults: ThemeFault[] = [];
  for (const [key, value] of Object.entries(raw))
    if (!isRole(key)) faults.push({ kind: 'unknown', scheme, key });
    else if (isColour(value)) colours[key] = value;
    else faults.push({ kind: 'colour', scheme, role: key, value: String(JSON.stringify(value)) });
  return { colours, faults };
}

/** The Theme `name` gives: a built-in, or one of the Notebook's Theme files by name (their text); Carbon when the file is broken or missing. */
export function themeOf(name: string, files: Record<string, string>): ThemeRead {
  if (isBuiltIn(name)) return { theme: BUILT_IN[name.toLowerCase()]!, problem: null, faults: [] };
  const text = files[name];
  if (text === undefined) return { theme: STOCK, problem: 'missing', faults: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  if (!isObject(raw) || (!isObject(raw.light) && !isObject(raw.dark)))
    return { theme: STOCK, problem: 'invalid', faults: [] };
  const theme: Theme = {};
  const faults: ThemeFault[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const colours = raw[scheme];
    if (colours === undefined) continue;
    if (!isObject(colours)) {
      faults.push({ kind: 'list', scheme, value: JSON.stringify(colours) });
      continue;
    }
    const read = list(colours, scheme);
    theme[scheme] = read.colours;
    faults.push(...read.faults, ...faintIn(theme, scheme));
  }
  return { theme, problem: isNewer(raw) ? 'newer' : null, faults };
}

/** A hex colour written out in full, its alpha too: `#abc` is `#aabbccff`. */
export const longHex = (hex: string) =>
  `#${(hex.length < 7 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1)).padEnd(8, 'f').toLowerCase()}`;
/** A hex colour's red, green and blue, 0 to 255, and its alpha, 0 to 1. */
const channels = (hex: string) => {
  const long = longHex(hex);
  const [r, g, b, a] = [1, 3, 5, 7].map((i) => parseInt(long.slice(i, i + 2), 16));
  return { rgb: [r!, g!, b!], alpha: a! / 255 };
};
/** `colour` as it shows on `ground`, whose own alpha is ignored: a plain opaque hex. */
const over = (colour: string, ground: string) => {
  const top = channels(colour);
  const under = channels(ground).rgb;
  return `#${top.rgb
    .map((c, i) => Math.round(c * top.alpha + under[i]! * (1 - top.alpha)))
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
};
/** WCAG 2 contrast ratio of `colour` as it shows on `ground`; a translucent `colour` is blended over it. */
export function contrast(colour: string, ground: string) {
  const luminance = (hex: string) => {
    const [r, g, b] = channels(hex).rgb.map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [hi, lo] = [luminance(over(colour, ground)), luminance(ground)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Each role that has to stand out, the backgrounds it sits on, and by how much. */
export const PAIRS: readonly { role: AnyRole; ground: Ground; least: number }[] = ALL_ROLES.flatMap(
  (role) => {
    const { on = [], least = 4.5 } = specOf(role);
    return on.map((ground) => ({ role, ground, least }));
  },
);

/**
 * What each background is painted on: a selected row on the page or in the palette, selected text
 * in a code block, a Search match in any of them. It matters only to a translucent one.
 */
const UNDER: Record<Ground, readonly Ground[]> = {
  canvas: [],
  surface: ['canvas'],
  codeBackground: ['canvas', 'surface'],
  selection: ['canvas', 'surface', 'codeBackground'],
  searchMatch: ['canvas', 'surface', 'codeBackground', 'selection'],
};
/** Every colour the background `bg` can show as, whatever it is painted on. */
const shown = (colours: Colours, bg: Ground): string[] => {
  const under = UNDER[bg].flatMap((below) => shown(colours, below));
  return under.length
    ? [...new Set(under.map((below) => over(colours[bg], below)))]
    : [colours[bg]];
};

/** The roles of `theme`'s `scheme` list that do not stand out enough, each on the background it is faintest on. */
function faintIn(theme: Theme, scheme: Scheme): ThemeFault[] {
  const { colours } = coloursOf({ [scheme]: theme[scheme] }, false);
  const worst = new Map<AnyRole, ThemeFault & { kind: 'faint' }>();
  for (const { role, ground, least } of PAIRS) {
    const colour = colours[role];
    if (!colour) continue;
    const ratio = Math.min(...shown(colours, ground).map((under) => contrast(colour, under)));
    if (ratio < least && ratio < (worst.get(role)?.ratio ?? Infinity))
      worst.set(role, { kind: 'faint', scheme, role, ground, ratio, least });
  }
  return [...worst.values()];
}

/**
 * The colours to show: a Theme with one list stays in it; one with both follows the Mac. With
 * the Mac's Increase Contrast on, each grey moves one step toward `text`; a line already stronger
 * than the grey it would move to stays as it is.
 */
export function coloursOf(
  theme: Theme,
  systemDark: boolean,
  moreContrast = false,
): { scheme: Scheme; colours: Colours } {
  const scheme: Scheme =
    theme.light && theme.dark ? (systemDark ? 'dark' : 'light') : theme.dark ? 'dark' : 'light';
  const colours = { ...FALLBACK[scheme], ...theme[scheme] };
  // A list that leaves out the lines in a Note draws them in its own border, not the fallback's.
  if (!theme[scheme]?.noteBorder) colours.noteBorder = colours.border;
  if (moreContrast) {
    const { canvas, text, textMuted, textFaint } = colours;
    const line = (colour: string) =>
      contrast(colour, canvas) > contrast(textFaint, canvas) ? colour : textFaint;
    Object.assign(colours, {
      textMuted: text,
      textFaint: textMuted,
      border: line(colours.border),
      noteBorder: line(colours.noteBorder),
    });
  }
  return { scheme, colours };
}
