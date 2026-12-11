import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Choice, Survey } from '../shared/notebook';
import { sameFolder, specialProblems } from '../shared/settings';
import { COLUMN, FIELD, ROW, TITLE } from './SettingsView';

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const STEPS = ['Notebook', 'Folders', 'Appearance'];
const SPECIAL = ['Attachments', 'Archive', 'Trash'];
const APPEARANCES: { label: string; value: Choice['appearance'] }[] = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
];

/**
 * Onboarding (spec section 17): one overlay of three steps, Notebook, Folders and Appearance, with a
 * timeline at its top. The folder is chosen and surveyed in the main process. Nothing is written
 * until Add Notebook; Esc or Cancel leaves the folder untouched.
 */
export function Onboarding({
  onAppearance,
  onClose,
}: {
  /** Shows an Appearance on the window while step 3 is open; null puts the window's own back. */
  onAppearance: (appearance: Choice['appearance'] | null) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [special, setSpecial] = useState<Survey['special']>(['', '', '']);
  const [appearance, setAppearance] = useState<Choice['appearance']>('system');
  const [copy, setCopy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Read while rendering, before the overlay takes focus; closing returns focus exactly here.
  const [before] = useState(() => document.activeElement);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    root.current?.focus();
    return () => (before as HTMLElement | null)?.focus?.({ preventScroll: true });
  }, [before]);

  useEffect(() => {
    onAppearance(step === STEPS.length - 1 ? appearance : null);
    return () => onAppearance(null);
  }, [step, appearance, onAppearance]);

  const choose = () =>
    void window.neuron.chooseFolder().then((found) => {
      // Cancelled, or a Registered folder, which opens instead.
      if (!found) return;
      setSurvey(found);
      setSpecial(found.special);
      setAppearance(found.appearance);
      setCopy(null);
    });

  const problems = specialProblems(special);
  const blocked = !survey || adding || problems.some(Boolean);

  const next = () => {
    if (blocked) return;
    if (step < STEPS.length - 1) return setStep(step + 1);
    setAdding(true);
    // On success the window reloads into the new Notebook.
    void window.neuron.addNotebook({ special, appearance, copy }).catch(() => setAdding(false));
  };

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
    // Enter is Continue once it can be, except on the timeline and footer buttons and in a list.
    else if (
      e.key === 'Enter' &&
      !blocked &&
      !(e.target as HTMLElement).closest('ol, select, [data-own-enter]')
    )
      next();
    else return;
    e.preventDefault(); // the window's Shortcuts skip a key used here
  }

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Esc closes it from inside
    <div
      className="fixed inset-0 z-10 overflow-auto bg-paper/70"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {/* A <dialog> shown modal would take Esc and the top layer from the overlay's own handling. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the dialog takes Esc and Enter from any step */}
      <div
        ref={root}
        className={`${COLUMN} mt-14 !pb-4 rounded-palette border border-rule bg-sheet shadow-palette text-ink outline-none`}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="dialog"
        aria-modal="true"
        aria-label="Add Notebook"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <ol className="flex gap-4 m-0 mb-6 p-0 list-none text-label">
          {STEPS.map((label, i) => (
            <li key={label}>
              <button
                type="button"
                className={i === step ? 'text-ink' : 'text-pencil'}
                aria-current={i === step ? 'step' : undefined}
                // Finished steps go back; later ones cannot be skipped to.
                disabled={i >= step}
                onClick={() => setStep(i)}
              >
                {i + 1}. {label}
              </button>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <>
            <h1 className={TITLE}>Welcome to Neuron</h1>
            <p>A Notebook is a folder of markdown Notes on your Mac.</p>
            <ul>
              <li>Your Notes stay plain files in your folder.</li>
              <li>
                Link Notes together with <code>[[Title]]</code>.
              </li>
              <li>Everything runs from the keyboard.</li>
            </ul>
            <p>Choose a folder of Notes, or an empty folder to start a new Notebook.</p>
            <p>
              <button type="button" onClick={choose}>
                Choose a folder…
              </button>
            </p>
            {survey && (
              <>
                <p>
                  <strong>{survey.folder.split('/').pop()}</strong>:{' '}
                  {survey.notes === 0
                    ? 'no Notes yet, so this folder becomes a new, empty Notebook.'
                    : `Neuron found ${count(survey.notes, 'Note')} in this folder.`}
                </p>
                {survey.onlineOnly && (
                  <p className="text-pencil">
                    Some files here are online-only, so Neuron can’t search them until they
                    download. In Dropbox, make this folder “Available offline”.
                  </p>
                )}
                {survey.notebooks.length > 0 && (
                  <label className={ROW}>
                    <span>Copy Settings from</span>
                    <select
                      className={FIELD}
                      value={copy ?? ''}
                      onChange={(e) => {
                        const path = e.currentTarget.value || null;
                        // Prefilling replaces any edits on steps 2 and 3; None goes back to the folder's own.
                        const from = survey.notebooks.find((n) => n.path === path) ?? survey;
                        setCopy(path);
                        setSpecial(from.special);
                        setAppearance(from.appearance);
                      }}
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
          </>
        )}

        {step === 1 && survey && (
          <>
            <h1 className={TITLE}>Special folders</h1>
            {special.map((name, i) => {
              const found = Object.keys(survey.notesInFolder).find((f) => sameFolder(f, name));
              const notes = found === undefined ? null : survey.notesInFolder[found];
              return (
                <div key={SPECIAL[i]}>
                  <label className={ROW}>
                    <span>{SPECIAL[i]}</span>
                    <input
                      className={FIELD}
                      value={name}
                      aria-invalid={!!problems[i]}
                      aria-describedby={`special-${i}`}
                      onChange={(e) => {
                        const names: Survey['special'] = [...special];
                        names[i] = e.currentTarget.value;
                        setSpecial(names);
                      }}
                    />
                  </label>
                  <p id={`special-${i}`} className="m-0 py-1 text-pencil text-label">
                    {problems[i] ??
                      (notes === null ? 'Will be added' : `Exists, ${count(notes, 'Note')}`)}
                  </p>
                </div>
              );
            })}
          </>
        )}

        {step === 2 && (
          <>
            <h1 className={TITLE}>Appearance</h1>
            <p className="flex gap-2">
              {APPEARANCES.map(({ label, value }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={appearance === value}
                  className={appearance === value ? 'bg-highlight' : undefined}
                  onClick={() => setAppearance(value)}
                >
                  {label}
                </button>
              ))}
            </p>
          </>
        )}

        <p className="flex justify-end gap-2 mt-6 mb-0" data-own-enter>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          {step > 0 && (
            <button type="button" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          <button type="button" disabled={blocked} onClick={next}>
            {step < STEPS.length - 1 ? 'Continue' : 'Add Notebook'}
          </button>
        </p>
      </div>
    </div>
  );
}
