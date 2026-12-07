import { useEffect, useRef, useState } from 'react';
import type { Survey } from '../shared/notebook';
import { isAvatar } from '../shared/settings';
import { COLUMN, FIELD, ROW, TITLE, VIEW } from './SettingsView';

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const DEFAULT = 'default';

/**
 * Onboarding's second and third steps (spec section 17), after the folder is chosen: what Neuron
 * found and will add, then an Avatar and Theme or another Notebook's Settings. Nothing is written
 * until Add Notebook; Esc or Cancel leaves the folder untouched.
 */
export function Onboarding({ survey, onClose }: { survey: Survey; onClose: () => void }) {
  const [step, setStep] = useState<2 | 3>(2);
  const [avatar, setAvatar] = useState(survey.avatar);
  const [theme, setTheme] = useState(survey.theme);
  const [copy, setCopy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const name = survey.folder.split('/').pop()!;

  useEffect(() => {
    const el = root.current!;
    el.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); // the window's Esc Shortcut leaves it to this
      onClose();
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const add = () => {
    setAdding(true);
    // On success the window reloads into the new Notebook.
    void window.neuron.addNotebook({ avatar, theme, copy }).catch(() => setAdding(false));
  };

  return (
    // The Settings column, with its two buttons at the foot.
    <div ref={root} className={VIEW} tabIndex={-1}>
      <form
        className={`${COLUMN} text-ink`}
        onSubmit={(e) => {
          e.preventDefault();
          if (step === 2) setStep(3);
          else add();
        }}
      >
        <h1 className={TITLE}>{name}</h1>
        {step === 2 ? (
          <>
            <p>
              {survey.notes === 0
                ? 'No Notes yet: this folder becomes a new, empty Notebook.'
                : `Neuron found ${count(survey.notes, 'Note')} in this folder.`}
            </p>
            {survey.adds.length > 0 ? (
              <>
                <p>It will add these folders and change nothing else:</p>
                <ul>
                  {survey.adds.map((folder) => (
                    <li key={folder}>
                      <code>{folder}</code>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p>It adds nothing to the folder.</p>
            )}
            {survey.onlineOnly && (
              <p className="text-pencil">
                Some files here are online-only, so Neuron can’t search them until they download. In
                Dropbox, make this folder “Available offline”.
              </p>
            )}
          </>
        ) : (
          <>
            <label className={ROW}>
              <span>Avatar</span>
              <input
                className={FIELD}
                value={avatar}
                placeholder={Array.from(name)[0]?.toUpperCase()}
                aria-label="Avatar: one or two characters or an emoji"
                // One or two characters or an emoji; a longer paste is refused.
                onChange={(e) =>
                  isAvatar(e.currentTarget.value) && setAvatar(e.currentTarget.value)
                }
              />
            </label>
            <label className={ROW}>
              <span>Theme</span>
              <select
                className={FIELD}
                value={theme}
                disabled={copy !== null}
                onChange={(e) => setTheme(e.currentTarget.value)}
              >
                {[DEFAULT, ...survey.themes.filter((t) => t !== DEFAULT)].map((t) => (
                  <option key={t} value={t}>
                    {t === DEFAULT ? 'Default' : t}
                  </option>
                ))}
              </select>
            </label>
            {survey.notebooks.length > 0 && (
              <label className={ROW}>
                <span>Or copy Settings from</span>
                <select
                  className={FIELD}
                  value={copy ?? ''}
                  onChange={(e) => setCopy(e.currentTarget.value || null)}
                >
                  <option value="">None</option>
                  {survey.notebooks.map((n) => (
                    <option key={n.path} value={n.path}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        <p className="flex justify-end gap-2 mt-6">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={adding}>
            {step === 2 ? 'Continue' : 'Add Notebook'}
          </button>
        </p>
      </form>
    </div>
  );
}
