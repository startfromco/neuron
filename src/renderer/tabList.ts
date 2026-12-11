/** How long ⌘ is held alone before the Tab list shows, and how long it stays once the pointer leaves. */
export const HOLD = 300;

/**
 * Holding ⌘ alone for `HOLD` ms shows the Tab list; letting go, or the window losing focus, hides it.
 * Another key or a mouse press before it shows calls it off, so a Shortcut or a ⌘-click never flashes it.
 */
export function commandHold(show: (on: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  const hide = () => {
    cancel();
    show(false);
  };
  return {
    keydown: (e: { key: string; repeat: boolean }) => {
      cancel();
      if (e.key === 'Meta' && !e.repeat) timer = setTimeout(() => show(true), HOLD);
    },
    keyup: (e: { key: string }) => {
      if (e.key === 'Meta') hide();
    },
    mousedown: cancel,
    blur: hide,
  };
}
