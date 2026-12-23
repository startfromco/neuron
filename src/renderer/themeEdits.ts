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
  /** Each change main is saving, until it has answered; false when it refused. */
  const sent = new Map<ThemeEdit, Promise<boolean>>();
  /** The window is closing or switching Notebook, so a change could reach the wrong one. */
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
      on.refused(error);
    }
    sent.delete(edit);
    // Let go, unless it was changed again meanwhile, or refused while closing: Cancel then still has it.
    if (unsaved.get(key) === edit && (saved || !closing)) unsaved.delete(key);
    show();
    return saved;
  };
  /** Saves every colour not yet sent, resting or not. Resolves once main has answered every save, false if it refused one. */
  const flush = async () => {
    clearTimeout(timer);
    for (const [key, edit] of unsaved) if (!sent.has(edit)) sent.set(edit, save(key, edit));
    return (await Promise.all(sent.values())).every(Boolean);
  };
  return {
    flush,
    /** As `flush`, for a window about to close: takes no change until `reopen`, and keeps a refused colour. */
    close() {
      closing = true;
      return flush();
    },
    /** Closing was cancelled. */
    reopen() {
      closing = false;
    },
    /** The files as read again: changed by another app, or by a save. */
    loaded(files: Files) {
      base = files;
      show();
    },
    change(edit: ThemeEdit) {
      if (closing) return;
      unsaved.set(JSON.stringify([edit.name, edit.scheme, edit.role]), edit);
      show();
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), REST);
    },
  };
}
