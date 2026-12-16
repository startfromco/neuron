import { TAB_LIST_WIDTH } from '../shared/settings';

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
    // The capture listener on the window also hears every element losing focus: only the window's own counts.
    blur: (e: Event) => {
      if (e.target === e.currentTarget) hide();
    },
    /** Calls the hold off, as when a Row menu closes: nothing shows again until ⌘ is let go and held anew. */
    off: hide,
  };
}

/** Pinned, what the Tab list takes past its width: an 8px inset, 8px padding and 1px border each side, and an 8px gap before the Panes. */
export const TAB_LIST_CHROME = 34;
/** The least width the Panes keep beside a pinned Tab list. */
export const PANES_MIN = 360;

/** The Tab list's width after its right edge is dragged `by` pixels from `from`: whole pixels, within its limits. */
export const widthAfterDrag = (from: number, by: number) =>
  Math.min(TAB_LIST_WIDTH.max, Math.max(TAB_LIST_WIDTH.min, Math.round(from + by)));

/** A press on the edge that moves the pointer less than this many pixels is a click, and changes nothing. */
const DRAG_THRESHOLD = 3;
export const isDrag = (by: number) => Math.abs(by) >= DRAG_THRESHOLD;

/**
 * The width a drag of the edge from `from` to `to` saves, with `saved` the Setting. Pinned in a
 * narrow window the list shows narrower than its Setting: there a drag to the left saves what shows,
 * and one to the right never saves less than the Setting, since the list showed no narrower for it.
 */
export const widthToSave = (saved: number, from: number, to: number) =>
  to > from ? Math.max(to, saved) : to;
