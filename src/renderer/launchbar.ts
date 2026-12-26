/**
 * The Launchbar order (GLOSSARY.md): where an icon lands when dragged or given a place in Settings.
 * Each kind of icon, View icons and Action icons, is ordered on its own and never crosses the divider.
 */

/** `order` with `name` moved to place `to` (from 0) and the others shifted along; unchanged when `name` is not in it. */
export function moveIcon(order: readonly string[], name: string, to: number): string[] {
  if (!order.includes(name)) return [...order];
  const others = order.filter((n) => n !== name);
  const at = Math.max(0, Math.min(others.length, to));
  return [...others.slice(0, at), name, ...others.slice(at)];
}

/**
 * The place an icon dragged from place `from` takes with the pointer at `x`, given the middles of
 * that kind's icons where they stood when the drag began. It passes a neighbour once the pointer
 * passes that neighbour's middle; the icons are one width, so the places never shift under it.
 */
export const dropIndex = (middles: readonly number[], from: number, x: number) =>
  middles.filter((middle, i) => i !== from && middle < x).length;

/** An icon's drawing, the space each side of it in its button, and the space between buttons, in pixels. */
const ICON = 16;
const PAD = 12;
const GAP = 16;

/**
 * How the Launchbar's `icons` and their divider fit in a window `width` wide, with `left` and
 * `right` pixels taken at its ends by the corners' icons or a shown sidebar. They stay centred in the
 * window, 16px apart, while that covers none of them; then move over by `shift`; then close up, their
 * `gap` first and the space inside the buttons, `pad`, last.
 */
export function launchbarRoom(icons: number, width: number, left: number, right: number) {
  const room = width - left - right;
  const taken = icons * (ICON + 2 * PAD) + 1;
  const gap = Math.min(GAP, Math.max(0, (room - taken) / icons));
  const pad = Math.max(0, PAD - Math.max(0, taken - room) / (2 * icons));
  const group = icons * (ICON + 2 * pad + gap) + 1;
  const centred = (width - group) / 2;
  return { gap, pad, shift: Math.max(left, Math.min(centred, width - right - group)) - centred };
}
