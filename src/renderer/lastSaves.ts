import type { savesOut } from './savesOut';
import type { themeEdits } from './themeEdits';

/**
 * The last thing a closing window does: saves the field being typed in and waits for every Setting
 * and Theme colour, again and again until nothing changed during the wait. `leave` leaves the field,
 * which saves it. Resolves false if a colour could not be saved.
 */
export async function lastSaves(
  leave: () => void,
  settings: ReturnType<typeof savesOut>,
  colours: ReturnType<typeof themeEdits>,
): Promise<boolean> {
  let saved = await colours.close();
  for (;;) {
    leave();
    if (!settings.any() && !colours.waiting()) return saved;
    await settings.settled();
    saved = await colours.close();
  }
}
