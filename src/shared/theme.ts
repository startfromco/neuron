/**
 * Themes (spec section 18): colours only, twelve named roles, a `light` list, a `dark` list or
 * both. The built-in Themes (Carbon, Pencil, Paper) are files of the same shape as a user's
 * `.neuron/themes/<name>.json`, each with one list.
 */
import carbon from './themes/carbon.json';
import paper from './themes/paper.json';
import pencil from './themes/pencil.json';

export type Role = keyof typeof carbon.dark;
export type Colours = Record<Role, string>;
export type Scheme = 'light' | 'dark';
export type Theme = { light?: Partial<Colours>; dark?: Partial<Colours> };
/**
 * `missing`: no file by the name the `theme` Setting gives. `invalid`: not a Theme file.
 * `faint`: used, but some text in it falls below 4.5 to 1 contrast.
 */
export type ThemeProblem = 'missing' | 'invalid' | 'faint' | null;

const BUILT: Record<string, Theme> = { carbon, pencil, paper };
/** The built-in Themes as every list of Themes shows them, the default first. */
export const BUILT_IN = [carbon, pencil, paper].map(({ name }) => ({
  value: name.toLowerCase(),
  label: name,
}));
/** Whether the `theme` Setting `name` names a built-in Theme, which a Theme file of that name never replaces. */
export const isBuiltIn = (name: string) => Object.hasOwn(BUILT, name);
/** The `theme` Setting of a Notebook that has not chosen one. */
export const DEFAULT = 'carbon';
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
        Object.keys(carbon.dark).flatMap((role) => {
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
  if (isBuiltIn(name)) return { theme: BUILT[name]!, problem: null };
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

/** WCAG 2 contrast ratio of two hex colours. shortcut: alpha is ignored, as if opaque; blend over the background if translucent Themes appear. */
export function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const h = hex.length < 7 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const GROUNDS = ['canvas', 'surface', 'codeBackground', 'selection'] as const;
/** Each text role and the backgrounds it sits on; Search marks sit in Titles and excerpts. */
export const TEXT_PAIRS: readonly (readonly [Role, Role])[] = [
  ...(['text', 'textMuted', 'textFaint', 'error'] as const).flatMap((fg) =>
    GROUNDS.map((bg) => [fg, bg] as const),
  ),
  ['text', 'searchMatch'],
  ['textMuted', 'searchMatch'],
];

/** Every text role of `theme` meets 4.5 to 1 on each background it sits on, in each list it has. */
const readable = (theme: Theme) =>
  [false, true].every((systemDark) => {
    const { colours } = coloursOf(theme, systemDark);
    return TEXT_PAIRS.every(([fg, bg]) => contrast(colours[fg], colours[bg]) >= 4.5);
  });

/**
 * The colours to show: a Theme with one list stays in it; one with both follows the Mac. With
 * the Mac's Increase Contrast on, each grey moves one step toward `text`.
 */
export function coloursOf(
  theme: Theme,
  systemDark: boolean,
  moreContrast = false,
): { scheme: Scheme; colours: Colours } {
  const scheme: Scheme =
    theme.light && theme.dark ? (systemDark ? 'dark' : 'light') : theme.dark ? 'dark' : 'light';
  const colours = { ...FALLBACK[scheme], ...theme[scheme] };
  if (moreContrast)
    Object.assign(colours, {
      textMuted: colours.text,
      textFaint: colours.textMuted,
      border: colours.textFaint,
    });
  return { scheme, colours };
}
