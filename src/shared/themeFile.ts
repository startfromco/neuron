/** Changing a Theme file (spec section 18): one colour set or taken out, and everything else in the file kept. */
import { isColour, isNewer, isObject, isRole, isVibrantRole, type Scheme } from './theme';
import type { AnyRole } from './themeRoles';

/** One colour of the Theme file `name` set, or taken out with `null` so it falls back. */
export type ThemeEdit = {
  name: string;
  scheme: Scheme;
  role: AnyRole;
  colour: string | null;
  /** The colour in the `vibrant` list of `scheme`, not in the Theme's own. */
  vibrant?: true;
};

export const isThemeEdit = (v: unknown): v is ThemeEdit =>
  isObject(v) &&
  typeof v.name === 'string' &&
  (v.scheme === 'light' || v.scheme === 'dark') &&
  typeof v.role === 'string' &&
  (v.vibrant === undefined ? isRole(v.role) : v.vibrant === true && isVibrantRole(v.role)) &&
  (v.colour === null || isColour(v.colour));

/** A Theme file's `text` with one colour changed, or null when it cannot be changed safely. */
export function withColour(
  text: string,
  { scheme, role, colour, vibrant }: Omit<ThemeEdit, 'name'>,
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
  const written = (file: object) => `${JSON.stringify(file, null, 2)}\n`;
  if (!vibrant) return written({ ...raw, [scheme]: changed(raw[scheme], role, colour) });
  // A `vibrant`, or a list in it, that is no object holds no colour to keep.
  const lists = isObject(raw.vibrant) ? raw.vibrant : {};
  const list = changed(isObject(lists[scheme]) ? lists[scheme] : {}, role, colour);
  if (colour !== null) return written({ ...raw, vibrant: { ...lists, [scheme]: list } });
  // The last one out takes its list with it, so the file is as it was before the first.
  return written(changed(raw, 'vibrant', orNull(changed(lists, scheme, orNull(list)))));
}

/** `held` with `key` set in place, so the file keeps its order, or at the end if it is new; `null` takes it out. */
function changed(held: Record<string, unknown>, key: string, value: unknown) {
  const { [key]: _, ...rest } = held;
  return value === null ? rest : { ...held, [key]: value };
}
/** `held`, or null when nothing is in it. */
const orNull = (held: Record<string, unknown>) => (Object.keys(held).length ? held : null);
