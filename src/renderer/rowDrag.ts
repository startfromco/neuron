import type { PointerEvent } from 'react';

/**
 * Follows a row dragged by its handle, from the press `e` on it to its release. `boxes` are where the
 * rows of its list stand and `from` its place among them, in what `scroller` scrolls. `show` is told
 * the place it would drop at, each time that changes, and null once the drag is over; `drop` the place
 * it is let go at, when that is another. Esc or a cancelled pointer drops nothing.
 */
export function followDrag(
  e: PointerEvent<HTMLElement>,
  { boxes, from, scroller }: { boxes: readonly DOMRect[]; from: number; scroller: HTMLElement },
  show: (to: number | null) => void,
  drop: (to: number) => void,
) {
  // The middles of the other rows, stacked as they stand with this one lifted out: they do not
  // shift as it passes, so a row passed stays passed. Rows differ in height, so they are measured.
  const middles: number[] = [];
  let top = boxes[0]!.top;
  boxes.forEach((box, i) => {
    if (i === from) return;
    middles.push(top + box.height / 2);
    top += box.height;
  });
  const grabbed = e.clientY - boxes[from]!.top;
  const scrolled = scroller.scrollTop;
  let to = from;
  let cancelled = false;
  show(to);
  const move = (ev: globalThis.PointerEvent) => {
    if (cancelled || ev.pointerId !== e.pointerId) return;
    // Where the row's top would be under the pointer: it passes a neighbour at that one's middle.
    const y = ev.clientY - grabbed + (scroller.scrollTop - scrolled);
    const now = middles.filter((middle) => middle < y).length;
    if (now === to) return;
    to = now;
    show(to);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    // Esc puts the row back, and is not the Esc that puts the Todo away.
    ev.preventDefault();
    ev.stopPropagation();
    cancelled = true;
    show(null);
  };
  const end = (ev: Event) => {
    if (ev instanceof globalThis.PointerEvent && ev.pointerId !== e.pointerId) return;
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    window.removeEventListener('keydown', onKey, true);
    show(null);
    // Only a release drops: a cancelled pointer puts the order back.
    if (ev.type === 'pointerup' && !cancelled && to !== from) drop(to);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('keydown', onKey, true);
}
