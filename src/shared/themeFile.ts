/** Changing a Theme file (spec section 18): one colour set or taken out, and everything else in the file kept. */
import { isColour, isNewer, isObject, isRole, type Scheme } from './theme';
import type { AnyRole } from './themeRoles';

/** One colour of the Theme file `name` set, or taken out with `null` so it falls back. */
export type ThemeEdit = { name: string; scheme: Scheme; role: AnyRole; colour: string | null };

export const isThemeEdit = (v: unknown): v is ThemeEdit =>
  isObject(v) &&
  typeof v.name === 'string' &&
  (v.scheme === 'light' || v.scheme === 'dark') &&
  typeof v.role === 'string' &&
  isRole(v.role) &&
  (v.colour === null || isColour(v.colour));

/** A Theme file's `text` with one colour changed, or null when it cannot be changed safely. */
export function withColour(
  text: string,
  { scheme, role, colour }: Omit<ThemeEdit, 'name'>,
): string | null {
  if (colour !== null && !isColour(colour)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  // A list is never added: that would make a Theme with one list follow the Mac.
  if (!isObject(raw) || !isObject(raw[scheme]) || isNewer(raw)) return null;
  const { [role]: _, ...rest } = raw[scheme];
  // Set in place, so the file keeps its order; a role it did not have joins the end.
  const list = colour === null ? rest : { ...raw[scheme], [role]: colour };
  return `${JSON.stringify({ ...raw, [scheme]: list }, null, 2)}\n`;
}
