/**
 * Themes (spec section 18): colours only, twelve named roles, a `light` list, a `dark` list or
 * both. The stock Theme is `default-theme.json`, a file of the same shape as a user's
 * `.neuron/themes/<name>.json`.
 */
import stock from './default-theme.json';

export type Role = keyof typeof stock.light;
export type Colours = Record<Role, string>;
export type Scheme = 'light' | 'dark';
export type Theme = { light?: Partial<Colours>; dark?: Partial<Colours> };
/**
 * `missing`: no file by the name the `theme` Setting gives. `invalid`: not a Theme file.
 * `faint`: used, but some text in it falls below 4.5 to 1 contrast.
 */
export type ThemeProblem = 'missing' | 'invalid' | 'faint' | null;

export const STOCK: Theme = stock;
/** The `theme` Setting naming the stock Theme. */
export const DEFAULT = 'default';

// Plain hex colours only, so a Theme file can never carry CSS.
const COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): Partial<Colours> | undefined =>
  isObject(v)
    ? Object.fromEntries(
        Object.keys(stock.light).flatMap((role) => {
          const colour = v[role];
          return typeof colour === 'string' && COLOUR.test(colour) ? [[role, colour]] : [];
        }),
      )
    : undefined;

/** The Theme `name` gives, from the Notebook's Theme files by name (their text); the stock Theme when it is broken or missing. */
export function themeOf(
  name: string,
  files: Record<string, string>,
): { theme: Theme; problem: ThemeProblem } {
  if (name === DEFAULT) return { theme: STOCK, problem: null };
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

/** Every text role of `theme` meets 4.5 to 1 on each background it sits on, in each appearance it has. */
const readable = (theme: Theme) =>
  (['light', 'dark'] as const).every((appearance) => {
    const { colours } = coloursOf(theme, appearance, false);
    return TEXT_PAIRS.every(([fg, bg]) => contrast(colours[fg], colours[bg]) >= 4.5);
  });

/**
 * The colours to show: a Theme with one list stays in it; otherwise `appearance`, with `system`
 * following the Mac. With the Mac's Increase Contrast on, each grey moves one step toward `text`.
 */
export function coloursOf(
  theme: Theme,
  appearance: 'system' | 'light' | 'dark',
  systemDark: boolean,
  moreContrast = false,
): { scheme: Scheme; colours: Colours } {
  const wanted: Scheme = appearance === 'system' ? (systemDark ? 'dark' : 'light') : appearance;
  const scheme: Scheme = theme.light && theme.dark ? wanted : theme.dark ? 'dark' : 'light';
  const colours = { ...stock[scheme], ...theme[scheme] };
  if (moreContrast)
    Object.assign(colours, {
      textMuted: colours.text,
      textFaint: colours.textMuted,
      border: colours.textFaint,
    });
  return { scheme, colours };
}
