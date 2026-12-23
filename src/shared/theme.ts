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

export type Role = keyof typeof carbon.dark;
/**
 * The code roles, which colour the code in a code block. Optional: a Theme that leaves one out
 * shows that kind of token in greys, and no built-in list is a fallback for them.
 */
export const CODE_ROLES = [
  'codeKeyword',
  'codeString',
  'codeNumber',
  'codeFunction',
  'codeType',
  'codeComment',
] as const;
/**
 * Every role a Theme may leave out. `fieldBorder` draws the edges of fields and checkboxes and the
 * quote bar, which are greys of the text without it.
 */
export const OPTIONAL_ROLES = ['fieldBorder', ...CODE_ROLES] as const;
export type OptionalRole = (typeof OPTIONAL_ROLES)[number];
export type Colours = Record<Role, string> & Partial<Record<OptionalRole, string>>;
export type Scheme = 'light' | 'dark';
export type Theme = { light?: Partial<Colours>; dark?: Partial<Colours> };
/**
 * `missing`: no file by the name the `theme` Setting gives. `invalid`: not a Theme file.
 * `faint`: used, but some text in it falls below 4.5 to 1 contrast.
 */
export type ThemeProblem = 'missing' | 'invalid' | 'faint' | null;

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
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Partial<Colours> | undefined =>
  isObject(v)
    ? Object.fromEntries(
        [...Object.keys(carbon.dark), ...OPTIONAL_ROLES].flatMap((role) => {
          const colour = v[role];
          return typeof colour === 'string' && COLOUR.test(colour) ? [[role, colour]] : [];
        }),
      )
    : undefined;

/** The Theme `name` gives: a built-in, or one of the Notebook's Theme files by name (their text); Carbon when the file is broken or missing. */
export function themeOf(
  name: string,
  files: Record<string, string>,
): { theme: Theme; problem: ThemeProblem } {
  if (isBuiltIn(name)) return { theme: BUILT_IN[name.toLowerCase()]!, problem: null };
  const text = files[name];
  if (text === undefined) return { theme: STOCK, problem: 'missing' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = undefined;
  }
  if (!isObject(raw) || (!isObject(raw.light) && !isObject(raw.dark)))
    return { theme: STOCK, problem: 'invalid' };
  const theme: Theme = {};
  if (isObject(raw.light)) theme.light = list(raw.light);
  if (isObject(raw.dark)) theme.dark = list(raw.dark);
  return { theme, problem: readable(theme) ? null : 'faint' };
}

/** A hex colour's red, green and blue, 0 to 255, and its alpha, 0 to 1. */
const channels = (hex: string) => {
  const h = hex.length < 7 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b, a] = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2) || 'ff', 16));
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

const GROUNDS = ['canvas', 'surface', 'codeBackground', 'selection'] as const;
type Ground = (typeof GROUNDS)[number] | 'searchMatch';
/** Each text role and the backgrounds it sits on; Search marks sit in Titles and excerpts, and a match in a Note is `text`. */
export const TEXT_PAIRS: readonly (readonly [Role, Ground])[] = [
  ...(['text', 'textMuted', 'textFaint', 'error'] as const).flatMap((fg) =>
    GROUNDS.map((bg) => [fg, bg] as const),
  ),
  ['text', 'searchMatch'],
  ['textMuted', 'searchMatch'],
];

/** The backgrounds code sits on: its own, and `selection` while it is selected. */
export const CODE_GROUNDS = ['codeBackground', 'selection'] as const;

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

/**
 * Every text role of `theme` meets 4.5 to 1 on each background it sits on, in each list it has,
 * and so does each code role it sets.
 */
const readable = (theme: Theme) =>
  [false, true].every((systemDark) => {
    const { colours } = coloursOf(theme, systemDark);
    const reads = (colour: string, bg: Ground) =>
      shown(colours, bg).every((ground) => contrast(colour, ground) >= 4.5);
    return (
      TEXT_PAIRS.every(([fg, bg]) => reads(colours[fg], bg)) &&
      CODE_ROLES.every((role) => {
        const colour = colours[role];
        return !colour || CODE_GROUNDS.every((bg) => reads(colour, bg));
      })
    );
  });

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
