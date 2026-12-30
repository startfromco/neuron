import { useLayoutEffect, useSyncExternalStore } from 'react';
import { coloursOf, type Theme } from '../shared/theme';
import { OPTIONAL_ROLES, variable } from '../shared/themeRoles';

const mac = matchMedia('(prefers-color-scheme: dark)');
const contrast = matchMedia('(prefers-contrast: more)'); // the Mac's Increase Contrast
const subscribe = (changed: () => void) => {
  mac.addEventListener('change', changed);
  contrast.addEventListener('change', changed);
  return () => {
    mac.removeEventListener('change', changed);
    contrast.removeEventListener('change', changed);
  };
};

/**
 * Sets each colour role as a CSS variable on the page (`textMuted` → `--text-muted`), and clears
 * each optional role the Theme leaves out, so the last Theme's colours never stay. With `vibrant`,
 * the Theme's vibrant colours are over its own.
 */
function paint(theme: Theme, vibrant: boolean, dark: boolean, more: boolean) {
  const { scheme, colours } = coloursOf(theme, dark, more, vibrant);
  const style = document.documentElement.style;
  style.colorScheme = scheme; // scrollbars and form controls follow the Theme, not the Mac
  for (const role of OPTIONAL_ROLES) if (!colours[role]) style.removeProperty(variable(role));
  for (const [role, colour] of Object.entries(colours)) style.setProperty(variable(role), colour);
}

/** The list of `theme` that shows on this Mac now. `useLook` draws the window again when the Mac changes. */
export const schemeOf = (theme: Theme) => coloursOf(theme, mac.matches).scheme;

/**
 * Shows `theme`, following the Mac's Increase Contrast live, and its light or dark where the
 * Theme has both lists. Returns the scheme on screen, for the parts that are not painted by CSS
 * variables alone.
 */
export function useLook(theme: Theme, vibrant: boolean) {
  const dark = useSyncExternalStore(subscribe, () => mac.matches);
  const more = useSyncExternalStore(subscribe, () => contrast.matches);
  useLayoutEffect(() => paint(theme, vibrant, dark, more), [theme, vibrant, dark, more]);
  return coloursOf(theme, dark, more).scheme;
}
