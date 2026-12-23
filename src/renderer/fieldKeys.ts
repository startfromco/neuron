import { useEffect, type RefObject } from 'react';

/**
 * The keys of a View of fields, Settings or the Themes screen: focus moves into it, Enter saves the
 * field, Esc puts the field back as saved and then closes the View. `takesEscape` is asked first and
 * keeps the View open when it did something with the key.
 */
export function useFieldKeys(
  root: RefObject<HTMLElement | null>,
  onClose: () => void,
  takesEscape?: (target: HTMLInputElement) => boolean,
) {
  useEffect(() => root.current!.focus(), [root]); // focus moves into the View, never lost
  useEffect(() => {
    const el = root.current!;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      if (e.target instanceof HTMLInputElement) {
        if (e.key === 'Enter' && e.target.type === 'color') return; // opens the colour picker
        if (e.key === 'Escape' && takesEscape?.(e.target)) return e.preventDefault();
        // Esc puts back the saved value first, so leaving the field saves nothing.
        if (e.key === 'Escape') e.target.value = e.target.defaultValue;
        e.target.blur(); // saves the field
      }
      if (e.key === 'Escape') {
        e.preventDefault(); // the window's Esc Shortcut leaves it to this
        onClose();
      }
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [root, onClose, takesEscape]);
}
