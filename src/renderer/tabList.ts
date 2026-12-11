/** How long ⌘⇧ is held alone before the Tab list shows, and how long it stays once the pointer leaves. */
export const HOLD = 300;

type Key = {
  key: string;
  repeat: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
};

/**
 * Holding ⌘⇧ alone for `HOLD` ms shows the Tab list; letting go of ⌘, or the window losing focus, hides it.
 * Letting go of ⇧ keeps it, so Go to Tab (⌘1 to 9) works while it shows.
 * Another key or a mouse press before it shows calls it off, so a Shortcut or a click never flashes it.
 */
export function commandShiftHold(show: (on: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  const hide = () => {
    cancel();
    show(false);
  };
  return {
    keydown: (e: Key) => {
      cancel();
      if (
        (e.key === 'Meta' || e.key === 'Shift') &&
        !e.repeat &&
        e.metaKey &&
        e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey
      )
        timer = setTimeout(() => show(true), HOLD);
    },
    keyup: (e: { key: string }) => {
      if (e.key === 'Meta') hide();
      else if (e.key === 'Shift') cancel();
    },
    mousedown: cancel,
    blur: hide,
  };
}
