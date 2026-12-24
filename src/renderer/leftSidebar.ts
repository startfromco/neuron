import { LEFT_SIDEBAR_WIDTH } from '../shared/settings';

/** How long ⌘ is held alone before the Shortcut hints show, and how long the Left sidebar floats once the pointer leaves. */
export const HOLD = 300;

/**
 * Holding ⌘ alone for `HOLD` ms shows the Shortcut hints; letting go, or the window losing focus, hides them.
 * Another key or a mouse press before they show calls it off, so a Shortcut or a ⌘-click never flashes them.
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
    // The capture listener on the window also hears every element losing focus: only the window's own counts.
    blur: (e: Event) => {
      if (e.target === e.currentTarget) hide();
    },
    /** Calls the hold off, as when a Row menu closes: nothing shows again until ⌘ is let go and held anew. */
    off: hide,
  };
}

/** Shown, what the Left sidebar takes past its width: a 4px inset, 8px padding and 1px border each side, and a 4px gap before the Panes. */
export const LEFT_SIDEBAR_CHROME = 26;
/** The least width the Panes keep beside a shown Left sidebar. */
export const PANES_MIN = 360;

/** The Left sidebar's width after its right edge is dragged `by` pixels from `from`: whole pixels, within its limits. */
export const widthAfterDrag = (from: number, by: number) =>
  Math.min(LEFT_SIDEBAR_WIDTH.max, Math.max(LEFT_SIDEBAR_WIDTH.min, Math.round(from + by)));

/** A press on the edge that moves the pointer less than this many pixels is a click, and changes nothing. */
const DRAG_THRESHOLD = 3;
export const isDrag = (by: number) => Math.abs(by) >= DRAG_THRESHOLD;

/**
 * The width a drag of the edge from `from` to `to` saves, with `saved` the Setting. Shown in a
 * narrow window the list shows narrower than its Setting: there a drag to the left saves what shows,
 * and one to the right never saves less than the Setting, since the list showed no narrower for it.
 */
export const widthToSave = (saved: number, from: number, to: number) =>
  to > from ? Math.max(to, saved) : to;
