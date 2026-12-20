/**
 * The Drawing board's canvas in the Notebook's Theme (spec section 26). In dark, Excalidraw draws a
 * Drawing's background and then inverts the whole canvas, so plain white always comes out the same
 * near-black whatever the Theme. A plain white background, Excalidraw's default, is therefore shown
 * transparent over the Theme's canvas; one chosen in another tool shows as it is. The file always
 * keeps its own.
 */

const WHITE = /^(#f{3,4}|#f{6}|#f{8}|white)$/i;

/** A Drawing's own background from its file's `value`: Excalidraw's white when that names none. */
export const ownBackground = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value : '#ffffff';

/** The background to show for a Drawing whose own is `own`. */
export const shownBackground = (own: string) => (WHITE.test(own.trim()) ? 'transparent' : own);

/** The board's `state` as it is saved: with the Drawing's `own` background, not the one shown. */
export const withOwnBackground = <S extends { viewBackgroundColor: string }>(
  state: S,
  own: string,
) => ({
  ...state,
  viewBackgroundColor: own,
});
