import type { Settings } from '../shared/settings';

/** One save of Settings the window asked for: what it sends, and how its answer is taken in. */
export type Request = {
  changes: Partial<Settings>;
  /** Main's answer, or `null` when the save was refused. */
  answered(settings: Settings | null): void;
};

/**
 * The Settings the window last asked for: main's last answer with every save still out on top.
 * A step (zoom, Font size) computes from these, so a second press before the first save answers
 * steps again instead of repeating the first.
 */
export function settingsRequests(initial: Settings) {
  let base = initial;
  const out = new Set<Partial<Settings>>();
  const latest = (): Settings => Object.assign({}, base, ...out);
  return {
    latest,
    /** Asks for the changes `change` makes to the latest Settings asked for. */
    ask(change: (latest: Settings) => Partial<Settings>): Request {
      const changes = change(latest());
      out.add(changes);
      return {
        changes,
        answered(settings) {
          out.delete(changes);
          if (settings) base = settings;
        },
      };
    },
    /** Settings loaded with no save of this window's: the file changed by hand or in another window. */
    loaded(settings: Settings) {
      base = settings;
    },
  };
}
