import { LEFT_SIDEBAR_WIDTH, RIGHT_SIDEBAR_WIDTH } from '../shared/settings';

/** How long ⌘ is held alone before the Shortcut hints show, and how long a sidebar floats once the pointer leaves. */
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

export type Side = 'left' | 'right';

/** Shown, what a sidebar takes past its width: a 4px inset, 8px padding and 1px border each side, and a 4px gap before the Panes. */
export const SIDEBAR_CHROME = 26;
/** The least width the Panes keep beside the shown sidebars. */
const PANES_MIN = 360;
const LIMITS = { left: LEFT_SIDEBAR_WIDTH, right: RIGHT_SIDEBAR_WIDTH };

/** What a sidebar gets: its width, whether it takes its own column or floats, and the most a drag may give it. */
export type Fit = { width: number; column: boolean; max: number };

/**
 * What each sidebar gets in a window `room` pixels wide, from its width and whether it is shown. The
 * Panes keep PANES_MIN: the Left one narrows to its least width first, then the Right one, which
 * never narrows, floats until there is room again. With that out of the way the Left one narrows as
 * far as it must. Floating, each has the width it was given, the Right one kept inside the window.
 */
export function fitSidebars(
  room: number,
  left: { width: number; shown: boolean },
  right: { width: number; shown: boolean },
): { left: Fit; right: Fit } {
  const free = room - PANES_MIN - SIDEBAR_CHROME;
  const besideLeft =
    free - (left.shown ? Math.min(left.width, LIMITS.left.min) + SIDEBAR_CHROME : 0);
  const column = right.shown && right.width <= besideLeft;
  const leftRoom = free - (column ? right.width + SIDEBAR_CHROME : 0);
  return {
    left: {
      width: left.shown ? Math.max(0, Math.min(left.width, leftRoom)) : left.width,
      column: left.shown,
      max: LIMITS.left.max,
    },
    right: {
      width: column ? right.width : Math.min(right.width, room - SIDEBAR_CHROME),
      column,
      max: column ? Math.min(LIMITS.right.max, besideLeft) : LIMITS.right.max,
    },
  };
}

/** A sidebar's width after its inner edge is dragged `by` pixels to the right from `from`: whole pixels, within its limits and `max`. */
export const widthAfterDrag = (side: Side, from: number, by: number, max = LIMITS[side].max) =>
  Math.min(max, Math.max(LIMITS[side].min, Math.round(side === 'left' ? from + by : from - by)));

/** A press on the edge that moves the pointer less than this many pixels is a click, and changes nothing. */
const DRAG_THRESHOLD = 3;
export const isDrag = (by: number) => Math.abs(by) >= DRAG_THRESHOLD;

/**
 * The width a drag of the edge from `from` to `to` saves, with `saved` the Setting. Shown in a
 * narrow window a sidebar shows narrower than its Setting: there a drag that narrows it saves what
 * shows, and one that widens it never saves less than the Setting, since it showed no narrower for it.
 */
export const widthToSave = (saved: number, from: number, to: number) =>
  to > from ? Math.max(to, saved) : to;
