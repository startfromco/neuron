import { useEffect, useRef, type ReactNode } from 'react';
import type { Loaded, Settings } from '../shared/settings';
import type { ThemeProblem } from '../shared/theme';
import type { Command } from './commands';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';

type Props = {
  loaded: Loaded;
  /** The Commands with the Notebook's overrides applied. */
  commands: Command[];
  /** Why the Theme the `theme` Setting names is not shown, if it is not. */
  themeProblem: ThemeProblem;
  /** A newer released version, when the update check found one. */
  update: string | null;
  onSave: (changes: Partial<Settings>) => void;
  onClose: () => void;
};

// Settings: one quiet column of labelled rows. Onboarding borrows these for its own column.
/** The View: on top of the Explorer, scrolling on its own. Focused by script, so no ring. */
export const VIEW = 'absolute inset-0 overflow-auto bg-paper outline-none';
export const COLUMN = 'mx-auto my-0 max-w-[520px] px-4 pt-6 pb-[40vh]';
export const TITLE = 'mt-0 mx-0 mb-4 text-title';
export const ROW = 'flex items-baseline justify-between gap-4 py-1.5 border-b border-rule';
/** Onboarding's field until it moves onto Input and NativeSelect (#110). */
export const FIELD =
  'box-border w-50 h-7 px-1.5 py-1 border border-graphite rounded-field bg-sheet text-ink [font:inherit]';

/** What a Settings row reads and writes, typed by hand. Saves on Enter or on leaving the field. */
function Field(props: {
  label: string;
  value: string | number;
  placeholder?: string;
  onCommit: (value: string) => void;
}) {
  const number = typeof props.value === 'number';
  return (
    <Label className={ROW}>
      <span>{props.label}</span>
      <Input
        // A new value from the file resets the field.
        key={props.value}
        type={number ? 'number' : 'text'}
        defaultValue={props.value}
        placeholder={props.placeholder}
        onBlur={(e) => {
          const value = e.currentTarget.value.trim();
          if (value !== String(props.value)) props.onCommit(value);
        }}
      />
    </Label>
  );
}

const MESSAGES = {
  invalid:
    '.neuron/settings.json isn’t valid JSON. Neuron is running on its defaults and leaves the file as it is.',
  newer:
    '.neuron/settings.json is from a newer Neuron. Its Settings apply, but changes here aren’t saved.',
};

/** The Settings View (spec section 17): the Notebook's `.neuron/settings.json`, shown and changed. */
export function SettingsView({ loaded, commands, themeProblem, update, onSave, onClose }: Props) {
  const { settings: s, problem } = loaded;
  const root = useRef<HTMLDivElement>(null);
  // Enter saves the field; Esc saves it too, then returns to where you were.
  useEffect(() => {
    const el = root.current!;
    el.focus(); // focus moves into the View, never lost
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      if (e.target instanceof HTMLInputElement) e.target.blur(); // saves the field
      if (e.key === 'Escape') {
        e.preventDefault(); // the window's Esc Shortcut leaves it to this
        onClose();
      }
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  const text = (key: keyof Settings) => (value: string) => onSave({ [key]: value });
  const number = (key: keyof Settings) => (value: string) => {
    if (value !== '' && Number.isFinite(Number(value))) onSave({ [key]: Number(value) });
  };
  const section = (title: string, children: ReactNode) => (
    <section>
      <h2 className="mt-6 mx-0 mb-2 text-pencil text-label font-semibold">{title}</h2>
      {children}
    </section>
  );

  return (
    <div ref={root} className={VIEW} tabIndex={-1}>
      <div className={COLUMN}>
        <h1 className={TITLE}>Settings</h1>
        {update && (
          <p className="text-pencil">
            Neuron {update} is available. Update with brew upgrade --cask neuron.
          </p>
        )}
        {problem && <p className="text-pencil">{MESSAGES[problem]}</p>}
        <fieldset className="m-0 p-0 border-0" disabled={problem !== null}>
          {section(
            'Look',
            <>
              <Label className={ROW}>
                <span>Appearance</span>
                <NativeSelect
                  value={s.appearance}
                  onChange={(e) =>
                    onSave({ appearance: e.currentTarget.value as Settings['appearance'] })
                  }
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </NativeSelect>
              </Label>
              <Field label="Theme" value={s.theme} onCommit={text('theme')} />
              {themeProblem && (
                <p className="text-pencil">
                  {themeProblem === 'missing'
                    ? `There’s no .neuron/themes/${s.theme}.json, so Neuron shows its stock Theme.`
                    : themeProblem === 'faint'
                      ? `Some text in .neuron/themes/${s.theme}.json is below 4.5 to 1 contrast, so it may be hard to read.`
                      : `.neuron/themes/${s.theme}.json isn’t a Theme file Neuron can read, so it shows its stock Theme.`}
                </p>
              )}
              <Field label="Font" value={s.font} onCommit={text('font')} />
              <Field label="Text size" value={s.textSize} onCommit={number('textSize')} />
              <Field label="Editor width" value={s.editorWidth} onCommit={number('editorWidth')} />
              <Field
                label="Avatar"
                value={s.avatar}
                placeholder="First letter of the name"
                onCommit={text('avatar')}
              />
            </>,
          )}
          {section(
            'Folders',
            <>
              <Field
                label="Attachments"
                value={s.attachmentFolder}
                onCommit={text('attachmentFolder')}
              />
              <Field label="Archive" value={s.archiveFolder} onCommit={text('archiveFolder')} />
              <Field label="Trash" value={s.trashFolder} onCommit={text('trashFolder')} />
              <Field
                label="Days in Trash (0 keeps forever)"
                value={s.trashRetentionDays}
                onCommit={number('trashRetentionDays')}
              />
            </>,
          )}
          {section(
            'Shortcuts',
            commands.map((c) => (
              <Field
                key={c.name}
                label={c.name}
                // The file's own form, so what is typed here is what the file holds.
                value={typeof c.shortcut === 'string' ? c.shortcut : ''}
                placeholder="None"
                onCommit={(key) => {
                  const shortcuts = { ...s.shortcuts };
                  if (key) shortcuts[c.name] = key;
                  else delete shortcuts[c.name];
                  onSave({ shortcuts });
                }}
              />
            )),
          )}
        </fieldset>
      </div>
    </div>
  );
}
