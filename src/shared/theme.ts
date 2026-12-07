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
/** `missing`: no file by the name the `theme` Setting gives. `invalid`: not a Theme file. */
export type ThemeProblem = 'missing' | 'invalid' | null;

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
  return { theme, problem: null };
}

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
