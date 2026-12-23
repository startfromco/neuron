import { withColour, type ThemeEdit } from '../shared/themeFile';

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
  rest = 250,
) {
  let base = files;
  /** The latest change of each colour that main has not saved. */
  const out = new Map<string, ThemeEdit>();
  /** Each change main is saving, until it has answered. */
  const sent = new Map<ThemeEdit, Promise<void>>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const show = () => {
    const next = { ...base };
    for (const edit of out.values()) {
      const text = next[edit.name];
      if (text !== undefined) next[edit.name] = withColour(text, edit) ?? text;
    }
    on.show(next);
  };
  const save = async (key: string, edit: ThemeEdit) => {
    try {
      base = await on.save(edit);
    } catch (error) {
      on.refused(error);
    }
    sent.delete(edit);
    if (out.get(key) === edit) out.delete(key); // unless it was changed again meanwhile
    show();
  };
  /** Saves every colour not yet sent, resting or not. Resolves once main has answered every save. */
  const flush = async () => {
    clearTimeout(timer);
    for (const [key, edit] of out) if (!sent.has(edit)) sent.set(edit, save(key, edit));
    await Promise.all(sent.values());
  };
  return {
    flush,
    /** The files as read again: changed by another app, or by a save. */
    loaded(files: Files) {
      base = files;
      show();
    },
    change(edit: ThemeEdit) {
      out.set(JSON.stringify([edit.name, edit.scheme, edit.role]), edit);
      show();
      clearTimeout(timer);
      timer = setTimeout(() => void flush(), rest);
    },
  };
}
