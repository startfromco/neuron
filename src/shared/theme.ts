/**
 * Themes (spec section 18): colours only, thirteen named roles and eight optional ones, a `light`
 * list, a `dark` list or both, and `vibrant` colours to lay over them. The built-in Themes (Carbon,
 * Pencil, Sapphire, Neon, Paper) are files of the same shape as a user's
 * `.neuron/themes/<name>.json`, each with one list.
 */
import carbon from './themes/carbon.json';
import neon from './themes/neon.json';
import paper from './themes/paper.json';
import pencil from './themes/pencil.json';
import sapphire from './themes/sapphire.json';
import {
  ALL_ROLES,
  VIBRANT_ROLES,
  specOf,
  type AnyRole,
  type Ground,
  type OptionalRole,
  type Role,
  type VibrantRole,
} from './themeRoles';

export type Colours = Record<Role, string> & Partial<Record<OptionalRole, string>>;
export type Scheme = 'light' | 'dark';
/** The colours laid over a list while the `vibrantColours` Setting is on. */
export type Vibrant = Partial<Record<VibrantRole, string>>;
export type Theme = {
  light?: Partial<Colours>;
  dark?: Partial<Colours>;
  /** By the list each goes over; only a scheme with at least one colour is here. */
  vibrant?: { light?: Vibrant; dark?: Vibrant };
};
/** The Theme file shape this Neuron knows. A file with a higher `version` is still shown. */
export const THEME_VERSION = 1;
/**
 * `missing`: no file by the name the `theme` Setting gives. `invalid`: not a Theme file.
 * `newer`: shown, but its `version` is above `THEME_VERSION`.
 */
export type ThemeProblem = 'missing' | 'invalid' | 'newer' | null;
/**
 * One thing in a Theme file that does not show as its writer meant; the rest of the file still
 * applies. `vibrant`: it is in the `vibrant` list of that scheme.
 */
export type ThemeFault =
  /** The colour of `role` is `ratio` to 1 on `ground` at worst, below the `least` it needs. */
  | {
      kind: 'faint';
      scheme: Scheme;
      role: AnyRole;
      ground: Ground;
      ratio: number;
      least: number;
      /**
       * The vibrant colour it is put down to: `role`, or `ground` where that alone is vibrant, or a
       * vibrant background that shows through a see-through `ground`.
       */
      vibrant?: VibrantRole;
    }
  /** `value` is not a plain hex colour, so `role` is left out. */
  | { kind: 'colour'; scheme: Scheme; role: AnyRole; value: string; vibrant?: true }
  /** `key` names no role. */
  | { kind: 'unknown'; scheme: Scheme; key: string; vibrant?: true }
  /** `value`, where the `scheme` list belongs, is not an object, so the Theme has no such list. */
  | { kind: 'list'; scheme: Scheme; value: string; vibrant?: true }
  /** `role` is one Vibrant colours never change, in a `vibrant` list. */
  | { kind: 'fixed'; scheme: Scheme; role: AnyRole }
  /** The `vibrant` list `scheme` has no list of the Theme's own to go over. */
  | { kind: 'spare'; scheme: Scheme }
  /** `value`, where `vibrant` belongs, is not an object. */
  | { kind: 'vibrant'; value: string }
  /** `key` in `vibrant` is neither `light` nor `dark`. */
  | { kind: 'stray'; key: string };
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
/**
 * A built-in Theme as the text of a Theme file called `name`, to be changed by hand: its `vibrant`
 * list has every colour that can be vibrant. One the Theme leaves out is the colour that shows there
 * anyway, so the sample looks as the Theme does until it is changed. The one exception: with the
 * Mac's Increase Contrast and Vibrant colours both on, a comment in code keeps the grey written in
 * the sample, where the Theme's own steps up to `text`. (Neon's never does: it sets `codeComment`.)
 */
export function sampleOf(builtIn: string, name: string) {
  const theme = BUILT_IN[builtIn.toLowerCase()]!;
  const { scheme, colours } = coloursOf(theme, false, false, true);
  // Only a comment in code is in none of a built-in Theme's colours: it shows in the secondary grey.
  const all = VIBRANT_ROLES.map((role) => [role, colours[role] ?? colours.textMuted]);
  const vibrant = { [scheme]: Object.fromEntries(all) };
  return `${JSON.stringify({ ...theme, name, vibrant }, null, 2)}\n`;
}
/** Whether Neuron never offers a Theme file called `name`: it is a built-in Theme's name, in any case, or the old `default`. */
export const isReserved = (name: string) => isBuiltIn(name) || name === 'default';
/**
 * The Themes a Notebook can choose, as every list of them shows: the built-in ones, then its Theme
 * `files` by name. A file named as a built-in Theme is left out, and so is `default`, the name
 * Settings files gave the one stock Theme before the built-in Themes had names.
 */
export const themeChoices = (files: readonly string[] = []) => [
  ...Object.entries(BUILT_IN).map(([value, { name }]) => ({ value, label: name })),
  ...files
    .filter((name) => !isReserved(name))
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
export const isVibrantRole = (key: string): key is VibrantRole =>
  (VIBRANT_ROLES as string[]).includes(key);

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

const SCHEMES = ['light', 'dark'] as const;

/** Reads a Theme file's `vibrant` into `theme`, whose own lists are read already, and answers with what is wrong in it. */
function readVibrant(theme: Theme, raw: unknown): ThemeFault[] {
  if (raw === undefined) return [];
  if (!isObject(raw)) return [{ kind: 'vibrant', value: JSON.stringify(raw) }];
  const faults: ThemeFault[] = [];
  for (const [key, listed] of Object.entries(raw)) {
    const scheme = SCHEMES.find((s) => s === key);
    if (!scheme) {
      faults.push({ kind: 'stray', key });
      continue;
    }
    // Never read: a list of its own is what makes a Theme follow the Mac.
    if (!theme[scheme]) {
      faults.push({ kind: 'spare', scheme });
      continue;
    }
    if (!isObject(listed)) {
      faults.push({ kind: 'list', scheme, value: JSON.stringify(listed), vibrant: true });
      continue;
    }
    const read = list(listed, scheme);
    const colours: Vibrant = {};
    for (const [role, colour] of Object.entries(read.colours) as [AnyRole, string][])
      if (isVibrantRole(role)) colours[role] = colour;
      else faults.push({ kind: 'fixed', scheme, role });
    for (const fault of read.faults)
      faults.push(
        fault.kind === 'colour' && !isVibrantRole(fault.role)
          ? { kind: 'fixed', scheme, role: fault.role }
          : ({ ...fault, vibrant: true } as ThemeFault),
      );
    if (!Object.keys(colours).length) continue;
    theme.vibrant = { ...theme.vibrant, [scheme]: colours };
    faults.push(...faintIn(theme, scheme, colours));
  }
  return faults;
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
  for (const scheme of SCHEMES) {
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
  faults.push(...readVibrant(theme, raw.vibrant));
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
 * in a code block, a Search match in any of them, a chip in a Task list, a Peek or a row being
 * dragged. It matters only to a translucent one.
 */
const UNDER: Record<Ground, readonly Ground[]> = {
  canvas: [],
  surface: ['canvas'],
  codeBackground: ['canvas', 'surface'],
  selection: ['canvas', 'surface', 'codeBackground'],
  searchMatch: ['canvas', 'surface', 'codeBackground', 'selection'],
  chipBackground: ['canvas', 'surface', 'selection'],
};
/** Every colour the background `bg` can show as, whatever it is painted on; none for `chipBackground` left out, which is `selection`. */
const shown = (colours: Colours, bg: Ground): string[] => {
  const colour = colours[bg];
  if (!colour) return [];
  const painted = UNDER[bg].flatMap((below) => shownOver(colours, bg, below));
  return painted.length ? [...new Set(painted)] : [colour];
};
/** Every colour the background `bg` can show as where it is painted on `below`. */
const shownOver = (colours: Colours, bg: Ground, below: Ground) =>
  shown(colours, below).map((under) => over(colours[bg]!, under));
/** What fills a chip: a Theme that leaves `chipBackground` out shows it in its own `selection`. */
const chipOf = (colours: Colours) => colours.chipBackground ?? colours.selection;

/**
 * The vibrant colour to blame where `role` is too faint on `ground`: the text or edge itself, else
 * the background under it, else one that background is painted on, which may show through it. None
 * where all of them are the Theme's own.
 */
const blamed = (role: AnyRole, ground: Ground, vibrant: Vibrant) =>
  [role, ground, ...UNDER[ground]].find((r): r is VibrantRole => r in vibrant);

/**
 * The roles of `theme`'s `scheme` list that do not stand out enough, each on the background it is
 * faintest on. With `vibrant`, those colours are laid over the list, and only what they change is
 * judged: each of them once, as text or an edge, as the background it is, or as what shows through
 * a see-through background painted on it.
 */
function faintIn(theme: Theme, scheme: Scheme, vibrant?: Vibrant): ThemeFault[] {
  const own = coloursOf({ [scheme]: theme[scheme] }, false).colours;
  const { colours } = vibrant
    ? coloursOf({ [scheme]: theme[scheme], vibrant: { [scheme]: vibrant } }, false, false, true)
    : { colours: own };
  const faintest = (role: AnyRole, grounds: string[]) =>
    Math.min(...grounds.map((ground) => contrast(colours[role]!, ground)));
  const worst = new Map<AnyRole, ThemeFault & { kind: 'faint' }>();
  for (const { role, ground, least } of PAIRS) {
    if (!colours[role]) continue;
    const at = vibrant ? blamed(role, ground, vibrant) : role;
    if (!at) continue;
    let ratio: number;
    if (at === role || at === ground) ratio = faintest(role, shown(colours, ground));
    else {
      // Both are the Theme's own, so only what shows through `ground` where it is painted on the
      // vibrant one counts, and only if the text reads worse there than over the Theme's own.
      const below = at as Ground;
      ratio = faintest(role, shownOver(colours, ground, below));
      const before = { ...own, chipBackground: chipOf(own) };
      if (ratio >= faintest(role, shownOver(before, ground, below))) continue;
    }
    if (ratio < least && ratio < (worst.get(at)?.ratio ?? Infinity))
      worst.set(at, {
        ...{ kind: 'faint', scheme, role, ground, ratio, least },
        ...(vibrant && { vibrant: at as VibrantRole }),
      });
  }
  return [...worst.values()];
}

/**
 * The colours to show: a Theme with one list stays in it; one with both follows the Mac. With
 * the Mac's Increase Contrast on, each grey moves one step toward `text`; a line already stronger
 * than the grey it would move to stays as it is. With `vibrant`, the Theme's vibrant colours for
 * that list are laid over it last, and nothing fills in one it leaves out.
 */
export function coloursOf(
  theme: Theme,
  systemDark: boolean,
  moreContrast = false,
  vibrant = false,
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
  const over = vibrant && theme.vibrant?.[scheme];
  if (over) {
    // Chips stay as they are when only the selection they share turns vibrant.
    Object.assign(colours, over.selection && { chipBackground: chipOf(colours) }, over);
  }
  return { scheme, colours };
}
/** Whether `theme` has a vibrant colour to show in its `scheme` list. */
export const hasVibrant = (theme: Theme, scheme: Scheme) =>
  Object.keys(theme.vibrant?.[scheme] ?? {}).length > 0;
