import { withColour, type ThemeEdit } from '../shared/themeFile';

/** How long a colour rests, in ms, before it is saved. */
const REST = 250;

/** Theme files as text, by name. */
type Files = Record<string, string>;

/**
 * The colours changed on the Themes screen, from the change until main has saved them. The window
 * shows them over the files it last heard of, so a drag through the colour picker shows at once and
 * is saved once it rests, and the answer to an earlier save never puts an older colour back.
 */
export function themeEdits(
  files: Files,
  on: {
    save: (edit: ThemeEdit) => Promise<Files>;
    /** The files with every colour not yet saved on top: what the window shows. */
    show: (files: Files) => void;
    refused: (error: unknown) => void;
  },
) {
  let base = files;
  /** The latest change of each colour that main has not saved. */
  const unsaved = new Map<string, ThemeEdit>();
  /** Each change main is saving, until it has answered. */
  const sent = new Map<ThemeEdit, Promise<void>>();
  /** Changes refused since the window last began to close: kept, and not sent again by that close. */
  const refused = new Set<ThemeEdit>();
  /** The window is closing or switching Notebook, so a change sent on its own could reach the wrong one. */
  let closing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = () => {
    const next = { ...base };
    for (const edit of unsaved.values()) {
      const text = next[edit.name];
      if (text !== undefined) next[edit.name] = withColour(text, edit) ?? text;
    }
    on.show(next);
  };
  const save = async (key: string, edit: ThemeEdit) => {
    let saved = true;
    try {
      base = await on.save(edit);
    } catch (error) {
      saved = false;
      if (closing) refused.add(edit);
      on.refused(error);
    }
    sent.delete(edit);
    // Let go, unless it was changed again meanwhile, or refused while closing: Cancel then still has it.
    if (unsaved.get(key) === edit && (saved || !closing)) unsaved.delete(key);
    show();
  };
  /** Sends every colour not sent yet, but for those `close` was refused. */
  const send = () => {
    for (const [key, edit] of unsaved)
      if (!sent.has(edit) && !refused.has(edit)) sent.set(edit, save(key, edit));
  };
  /** Saves every colour not yet sent, resting or not. Resolves once main has answered every save. */
  const flush = async () => {
    if (closing) return; // `close` or `reopen` sends it
    clearTimeout(timer);
    refused.clear();
    send();
    await Promise.all(sent.values());
  };
  return {
    flush,
    /**
     * For a window about to close: saves every colour, those changed while it waits included, and
     * keeps any that is refused. Resolves false if one is left. After it, a change shows but is not
     * sent until `close` again or `reopen`.
     */
    async close() {
      closing = true;
      clearTimeout(timer);
      refused.clear();
      for (send(); sent.size; send()) await Promise.all(sent.values());
      return unsaved.size === 0;
    },
    /** Whether a colour is not saved yet, but for those `close` was refused. */
    waiting: () => [...unsaved.values()].some((edit) => !refused.has(edit)),
    /** Closing was cancelled: a colour changed since is sent, and one refused waits for the next save. */
    reopen() {
      closing = false;
      send();
    },
    /** The files as read again: changed by another app, or by a save. */
    loaded(files: Files) {
      base = files;
      show();
    },
    change(edit: ThemeEdit) {
      unsaved.set(JSON.stringify([edit.name, edit.scheme, edit.role, edit.vibrant]), edit);
      show();
      if (closing) return; // `close` or `reopen` sends it
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), REST);
    },
  };
}
