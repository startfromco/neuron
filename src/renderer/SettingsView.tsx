import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DEFAULTS, FONT_SIZE, type Loaded, type Settings } from '../shared/settings';
import type { ThemeProblem } from '../shared/theme';
import type { Command } from './commands';
import { Button } from '@/components/ui/button';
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

/** What a Settings row reads and writes, typed by hand. Saves on Enter or on leaving the field. */
function Field(props: {
  label: string;
  value: string | number;
  placeholder?: string;
  /** The id of a `datalist` whose entries the field offers while typing. */
  list?: string;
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
        list={props.list}
        onBlur={(e) => {
          const value = e.currentTarget.value.trim();
          if (value !== String(props.value)) props.onCommit(value);
        }}
      />
    </Label>
  );
}

/** The names of the fonts installed on this Mac, sorted; empty until the Mac hands them over. */
function useInstalledFonts() {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    const { queryLocalFonts } = window as {
      queryLocalFonts?: () => Promise<{ family: string }[]>;
    };
    if (!queryLocalFonts) return;
    // Chromium refuses the list while the window is hidden, so ask again each time it shows.
    const ask = () =>
      void queryLocalFonts().then(
        (found) => {
          setFonts([...new Set(found.map((f) => f.family))].sort());
          document.removeEventListener('visibilitychange', ask);
        },
        () => {}, // refused: the field still takes a typed name
      );
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => document.removeEventListener('visibilitychange', ask);
  }, []);
  return fonts;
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
  const fonts = useInstalledFonts();
  /** A font row: type to filter the installed fonts, or type any name; empty is the default. */
  const font = (label: string, key: 'interfaceFont' | 'font' | 'monospaceFont') => {
    const value = s[key] === DEFAULTS[key] ? '' : s[key];
    // A hand-written stack (`Georgia, serif`) is not one font to look up.
    const missing = value && fonts.length > 0 && !/[,"']/.test(value) && !fonts.includes(value);
    return (
      <Field
        label={missing ? `${label} (not installed)` : label}
        value={value}
        placeholder="Default"
        list="installed-fonts"
        onCommit={(name) => onSave({ [key]: name || DEFAULTS[key] })}
      />
    );
  };
  const reset = (key: 'textSize' | 'zoom') => (
    <Button
      type="button"
      size="bar"
      disabled={s[key] === DEFAULTS[key]}
      onClick={() => onSave({ [key]: DEFAULTS[key] })}
    >
      Reset
    </Button>
  );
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
              <Field label="Editor width" value={s.editorWidth} onCommit={number('editorWidth')} />
              <div className={ROW}>
                <Label htmlFor="zoom">Zoom (%)</Label>
                <span className="flex items-center gap-2">
                  {reset('zoom')}
                  <Input
                    id="zoom"
                    key={s.zoom}
                    type="number"
                    className="w-16"
                    defaultValue={s.zoom}
                    onBlur={(e) => number('zoom')(e.currentTarget.value.trim())}
                  />
                </span>
              </div>
              <Field
                label="Avatar"
                value={s.avatar}
                placeholder="First letter of the name"
                onCommit={text('avatar')}
              />
            </>,
          )}
          {section(
            'Font',
            <>
              <datalist id="installed-fonts">
                {fonts.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </datalist>
              {font('Interface font', 'interfaceFont')}
              {font('Text font', 'font')}
              {font('Monospace font', 'monospaceFont')}
              <div className={ROW}>
                <Label htmlFor="font-size">Font size</Label>
                <span className="flex items-center gap-2">
                  {reset('textSize')}
                  <span className="tabular-nums">{s.textSize}</span>
                  <input
                    id="font-size"
                    type="range"
                    className="w-32 accent-ink"
                    min={FONT_SIZE.min}
                    max={FONT_SIZE.max}
                    value={s.textSize}
                    onChange={(e) => onSave({ textSize: Number(e.currentTarget.value) })}
                  />
                </span>
              </div>
              <Label className={ROW}>
                <span>Quick font size adjustment (Ctrl+scroll or pinch over a Note)</span>
                <input
                  type="checkbox"
                  className="accent-ink"
                  checked={s.quickFontSize}
                  onChange={(e) => onSave({ quickFontSize: e.currentTarget.checked })}
                />
              </Label>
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
