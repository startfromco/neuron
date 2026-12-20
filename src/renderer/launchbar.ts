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
