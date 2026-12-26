import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Choice, Survey } from '../shared/notebook';
import { DEFAULTS, sameFolder, specialProblems } from '../shared/settings';
import { themeChoices, themeOf, type Theme } from '../shared/theme';
import { COLUMN, ROW, TITLE } from './SettingsView';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Toggle } from '@/components/ui/toggle';

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const;
const STEPS = ['Notebook', 'Theme'];
const SPECIAL = ['Attachments', 'Archive', 'Trash'];

/**
 * Onboarding (spec section 17): one overlay of two steps, Notebook and Theme, with a
 * stepper at its top. The folder is chosen and surveyed in the main process. Nothing is written
 * until Add Notebook; Esc or Cancel leaves the folder untouched.
 */
export function Onboarding({
  onTheme,
  onClose,
}: {
  /** Shows a Theme on the window while step 2 is open; null puts the window's own back. */
  onTheme: (theme: Theme | null) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [special, setSpecial] = useState<Survey['special']>(['', '', '']);
  // The Theme chosen, and the one the folder (or the Notebook copied from) came with: a Theme file's text too.
  const [theme, setTheme] = useState<Choice['theme']>(DEFAULTS.theme);
  const [own, setOwn] = useState<Pick<Survey, 'theme' | 'themeFile'>>({ theme: DEFAULTS.theme });
  const [copy, setCopy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [folders, setFolders] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const files = own.themeFile === undefined ? {} : { [own.theme]: own.themeFile };
    onTheme(step === STEPS.length - 1 ? themeOf(theme, files).theme : null);
    return () => onTheme(null);
  }, [step, theme, own, onTheme]);

  // The built-in Themes, then the Theme file the folder came with, if that is its Theme.
  const themes = themeChoices([own.theme]);
  /** Prefills the folders and step 2 from a surveyed folder, replacing any edits to them. */
  const prefill = (from: Pick<Survey, 'special' | 'theme' | 'themeFile'>) => {
    setSpecial(from.special);
    setTheme(from.theme);
    setOwn({ theme: from.theme, themeFile: from.themeFile });
  };

  const choose = () =>
    void window.neuron.chooseFolder().then((found) => {
      // Cancelled, or a Registered folder, which opens instead.
      if (!found) return;
      setSurvey(found);
      prefill(found);
      setCopy(null);
    });

  const problems = specialProblems(special);
  const showFolders = folders || problems.some(Boolean);
  const blocked = !survey || adding || problems.some(Boolean);

  const next = () => {
    if (blocked) return;
    if (step < STEPS.length - 1) return setStep(step + 1);
    setAdding(true);
    // On success the window reloads into the new Notebook.
    void window.neuron.addNotebook({ special, theme, copy }).catch(() => setAdding(false));
  };

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose();
    // Enter is Continue once it can be, except on the timeline and footer buttons and in a list.
    else if (
      e.key === 'Enter' &&
      !blocked &&
      !(e.target as HTMLElement).closest('ol, [data-slot=select-trigger], [data-own-enter]')
    )
      next();
    else return;
    e.preventDefault(); // the window's Shortcuts skip a key used here
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        dim
        ref={root}
        className={`${COLUMN} top-14 max-h-[calc(100vh-112px)] w-full overflow-auto !pb-4 rounded-palette shadow-palette`}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          root.current?.focus();
        }}
        // Esc is the sheet's own, like Enter.
        onEscapeKeyDown={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
      >
        <DialogTitle className="sr-only">Add Notebook</DialogTitle>
        <ol className="flex items-center gap-3 m-0 mb-6 p-0 list-none text-label">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-3">
              {i > 0 && <span aria-hidden className="w-8 h-px bg-rule" />}
              <Button
                type="button"
                className={`gap-2 ${i === step ? 'text-ink' : 'text-pencil'} disabled:opacity-100`}
                aria-current={i === step ? 'step' : undefined}
                // Finished steps go back; later ones cannot be skipped to.
                disabled={i >= step}
                onClick={() => setStep(i)}
              >
                <span
                  aria-hidden
                  className={`inline-flex size-5 items-center justify-center rounded-full text-label ${
                    i === step
                      ? 'bg-lit text-paper'
                      : i < step
                        ? 'bg-highlight text-ink'
                        : 'border border-solid border-rule'
                  }`}
                >
                  {i < step ? <Check size={12} strokeWidth={2} aria-hidden /> : i + 1}
                </span>
                {label}
              </Button>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <>
            <h1 className={TITLE}>Welcome to Neuron</h1>
            <p>A Notebook is a folder of Markdown files on your Mac.</p>
            {/* Bullets hang just inside the column, not a browser indent away. */}
            <ul className="pl-5">
              <li>Notes stay plain files that any app or agent can open.</li>
              <li>
                Link one Note to another with <code>[[Title]]</code>.
              </li>
              <li>⌘P opens any Note or Command.</li>
            </ul>
            <p>Choose a folder that has Notes, or an empty one to start fresh.</p>
            <p>
              <Button type="button" variant="bordered" size="action" onClick={choose}>
                {survey ? 'Change…' : 'Choose a folder…'}
              </Button>
            </p>
            {survey && (
              <>
                <p>
                  <strong>{survey.folder.split('/').pop()}</strong>:{' '}
                  {survey.notes === 0
                    ? 'no Notes yet. It becomes a new Notebook.'
                    : `${count(survey.notes, 'Note')}.`}
                </p>
                {survey.onlineOnly && (
                  <p className="text-pencil">
                    Some files here are online-only. Neuron downloads them once the Notebook is
                    added, so every Note opens at once.
                  </p>
                )}
                {survey.notebooks.length > 0 && (
                  <div className={ROW}>
                    <span id="copy-label">Copy Settings from</span>
                    <Select
                      // A path is never `none`: each starts at the Mac's root.
                      value={copy ?? 'none'}
                      onValueChange={(value) => {
                        const path = value === 'none' ? null : value;
                        // None goes back to the folder's own.
                        setCopy(path);
                        prefill(survey.notebooks.find((n) => n.path === path) ?? survey);
                      }}
                    >
                      <SelectTrigger aria-labelledby="copy-label copy-value">
                        <SelectValue id="copy-value" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">None</SelectItem>
                        {survey.notebooks.map((n) => (
                          <SelectItem key={n.path} value={n.path}>
                            {n.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <Collapsible open={showFolders} onOpenChange={setFolders}>
                  <CollapsibleTrigger asChild>
                    <Button type="button" className="mt-4 gap-1 text-pencil">
                      {showFolders ? <ChevronDown {...ICON} /> : <ChevronRight {...ICON} />}
                      Customize folders
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    {special.map((name, i) => {
                      const found = Object.keys(survey.notesInFolder).find((f) =>
                        sameFolder(f, name),
                      );
                      const notes = found === undefined ? null : survey.notesInFolder[found];
                      return (
                        <div key={SPECIAL[i]}>
                          <Label className={ROW}>
                            <span>{SPECIAL[i]}</span>
                            <Input
                              value={name}
                              aria-invalid={!!problems[i]}
                              aria-describedby={`special-${i}`}
                              onChange={(e) => {
                                const names: Survey['special'] = [...special];
                                names[i] = e.currentTarget.value;
                                setSpecial(names);
                              }}
                            />
                          </Label>
                          <p id={`special-${i}`} className="m-0 py-1 text-pencil text-label">
                            {problems[i] ??
                              (notes === null
                                ? 'New folder'
                                : `Already there, ${count(notes, 'Note')}`)}
                          </p>
                        </div>
                      );
                    })}
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
          </>
        )}

        {step === 1 && (
          <>
            <h1 className={TITLE}>Theme</h1>
            {/* Pulled out by the buttons' padding, so their words start on the column's edge. */}
            <p className="flex gap-2 -ml-3">
              {themes.map(({ label, value }) => (
                <Toggle
                  key={value}
                  size="bar"
                  pressed={theme === value}
                  onPressedChange={() => setTheme(value)}
                >
                  {label}
                </Toggle>
              ))}
            </p>
          </>
        )}

        <p className="flex justify-end gap-2 mt-6 mb-0" data-own-enter>
          <Button type="button" variant="bordered" size="action" onClick={onClose}>
            Cancel
          </Button>
          {step > 0 && (
            <Button
              type="button"
              variant="bordered"
              size="action"
              onClick={() => setStep(step - 1)}
            >
              Back
            </Button>
          )}
          <Button type="button" variant="filled" size="action" disabled={blocked} onClick={next}>
            {step < STEPS.length - 1 ? 'Continue' : 'Add Notebook'}
          </Button>
        </p>
      </DialogContent>
    </Dialog>
  );
}
