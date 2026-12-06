import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { Settings } from '../shared/settings';
import { coloursOf, type Theme } from '../shared/theme';

const mac = matchMedia('(prefers-color-scheme: dark)');
const subscribe = (changed: () => void) => {
  mac.addEventListener('change', changed);
  return () => mac.removeEventListener('change', changed);
};

/** Sets each colour role as a CSS variable on the page (`textMuted` → `--text-muted`). */
export function paint(theme: Theme, appearance: Settings['appearance'], dark = mac.matches) {
  const { scheme, colours } = coloursOf(theme, appearance, dark);
  const style = document.documentElement.style;
  style.colorScheme = scheme; // scrollbars and form controls follow the Theme, not the Mac
  for (const [role, colour] of Object.entries(colours))
    style.setProperty(`--${role.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, colour);
}

/** Shows `theme` in `appearance`, following the Mac live when that is `system`. */
export function useLook(theme: Theme, appearance: Settings['appearance']) {
  const dark = useSyncExternalStore(subscribe, () => mac.matches);
  useLayoutEffect(() => paint(theme, appearance, dark), [theme, appearance, dark]);
}
