import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { useFormatForDisplay } from '@tanstack/react-hotkeys';
import { CheckIcon, ChevronDownIcon, RotateCcwIcon } from 'lucide-react';
import type { Update } from '../shared/notebook';
import {
  accepts,
  DEFAULTS,
  family,
  FONT_SIZE,
  specialProblems,
  TAKES,
  ZOOM,
  type Loaded,
  type Settings,
} from '../shared/settings';
import { hasVibrant, type Scheme, type ThemeRead } from '../shared/theme';
import { ChoiceField, ChoiceLabel } from './ChoiceField';
import { useFieldKeys } from './fieldKeys';
import { faultLines, problemText } from './themeFaults';
import { useTypedField } from './typedField';
import { withShortcut, type Command } from './commands';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Slider } from '@/components/ui/slider';
import {
  Command as CommandRoot,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Kbd } from '@/components/ui/kbd';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CHOICE_CHEVRON, CHOICE_ROW, CHOICE_TICK, CHOICE_TRIGGER } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { moveIcon } from './launchbar';
import { Tip } from './Tip';

type Props = {
  loaded: Loaded;
  /** The Commands with the Notebook's overrides applied. */
  commands: Command[];
  /** The Theme the `theme` Setting names, why it is not shown if it is not, and what is wrong in its file. */
  themeRead: ThemeRead;
  /** The list of that Theme on screen. */
  scheme: Scheme;
  /** What the update check found, if anything. */
  update: Update | null;
  /** The built-in Themes, then those in .neuron/themes: the palette's own list. */
  themes: { label: string; value: string }[];
  /** Saves `changes`, or what they make of the latest Settings asked for. */
  onSave: (changes: Partial<Settings> | ((latest: Settings) => Partial<Settings>)) => void;
  onClose: () => void;
};

// Settings: one quiet column of labelled rows. Onboarding borrows these for its own column.
/** The View: on top of the Explorer, scrolling on its own. Focused by script, so no ring. */
export const VIEW = 'absolute inset-0 overflow-auto bg-paper outline-none';
export const COLUMN = 'mx-auto my-0 max-w-[520px] px-4 pt-6 pb-[40vh]';
export const TITLE = 'mt-0 mx-0 mb-4 text-title';
// A row's control column: 240px, like a Settings field, so the right edges line up.
export const SLOT = 'flex w-(--container-field) items-center gap-2';
// The control keeps its width and the label wraps, so the fields stay even in a narrow Pane.
export const ROW =
  'flex items-baseline justify-between gap-4 py-1.5 border-b border-rule [&>:not(:first-child)]:shrink-0';

/** Why a row's value is not the one typed or found, said in error ink under the row. */
export function Problem(props: { id: string; message: string | null }) {
  // Always there, empty when all is well: an <output> is a status region, which only speaks when its text changes.
  return (
    <output
      id={props.id}
      className={props.message ? 'block py-1 text-small text-error-ink wrap-anywhere' : 'block'}
    >
      {props.message}
    </output>
  );
}

/** What is wrong in a Theme file, a line for each fault. */
export function FaultList({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="m-0 list-none p-0 text-small text-error-ink wrap-anywhere">
      {lines.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

/** The row that chooses the Theme that shows. */
export function ThemeChoice({
  name,
  themes,
  ...props
}: {
  /** The `theme` Setting. */
  name: string;
  /** The built-in Themes, then those in .neuron/themes. */
  themes: { label: string; value: string }[];
} & Pick<
  ComponentProps<typeof ChoiceField<string>>,
  'aria-invalid' | 'aria-describedby' | 'disabled' | 'onChoose'
>) {
  return (
    <div className={ROW}>
      <ChoiceField
        {...props}
        label="Theme"
        // For the bench: Radix keeps the value out of the page.
        data-theme-choice={name}
        value={name}
        // A named Theme whose file is gone still shows, so the select never lies about the Setting.
        options={
          themes.some((t) => t.value === name) ? themes : [{ label: name, value: name }, ...themes]
        }
      />
    </div>
  );
}

/**
 * The row that turns Vibrant colours on and off, under the one that chooses the Theme. A Theme with
 * none to show locks it, and it keeps the Setting's value for the next Theme.
 */
export function VibrantChoice({
  on,
  read: { theme, problem },
  scheme,
  addThem,
  disabled,
  invalid,
  onChange,
}: {
  /** The `vibrantColours` Setting. */
  on: boolean;
  read: ThemeRead;
  /** The list of the Theme on screen. */
  scheme: Scheme;
  /** Where the Theme's vibrant colours are added, as a sentence. */
  addThem: string;
  disabled?: boolean;
  /** The value in the file is not one, which the row's own line below says. */
  invalid?: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  const none = !hasVibrant(theme, scheme);
  // The Theme's other list may have some: they show once the Mac turns.
  const which = theme.vibrant ? `${scheme} ` : '';
  const why = `This Theme has no ${which}vibrant colours.`;
  return (
    <div className={ROW}>
      <span className="min-w-0">
        <Label htmlFor={id}>Vibrant colours</Label>
        {none && (
          <span id={`${id}-why`} className="block text-small text-pencil">
            {/* A Theme file from a newer Neuron is never changed here. */}
            {problem ? why : `${why} ${addThem}`}
          </span>
        )}
      </span>
      <Checkbox
        id={id}
        data-setting="vibrantColours"
        className="self-center"
        checked={on}
        disabled={disabled || none}
        aria-invalid={invalid || undefined}
        aria-describedby={
          [none && `${id}-why`, invalid && 'vibrantColours-problem'].filter(Boolean).join(' ') ||
          undefined
        }
        onCheckedChange={(on) => onChange(on === true)}
      />
    </div>
  );
}

/** What a Settings row reads and writes, typed by hand. Saves on Enter or on leaving the field. */
function Field(props: {
  id: string;
  label: string;
  value: string | number;
  placeholder?: string;
  problem?: string | null;
  after?: ReactNode;
  /** Saves it, or says why it is refused. */
  onCommit: (value: string) => string | null;
}) {
  const number = typeof props.value === 'number';
  const { input, refused } = useTypedField({ value: String(props.value), save: props.onCommit });
  const problem = refused ?? props.problem ?? null;
  return (
    <>
      <Label className={ROW}>
        <span>{props.label}</span>
        {props.after && <span className="ml-auto">{props.after}</span>}
        <Input
          {...input}
          type={number ? 'number' : 'text'}
          placeholder={props.placeholder}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${props.id}-problem` : undefined}
        />
      </Label>
      <Problem id={`${props.id}-problem`} message={problem} />
    </>
  );
}

/** 1st, 2nd, 3rd, 4th, … 11th, 12th, 13th, … 21st. */
const ordinal = (n: number) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
};

const FOLDERS = ['attachmentFolder', 'archiveFolder', 'trashFolder'] as const;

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

/**
 * A font row's choice, shadcn's combobox: a field-sized button that opens a list of the installed
 * fonts, each shown in its own face, filtered by typing. The unset choice comes first; a name the Mac
 * does not list can still be used as typed.
 */
function FontPicker(props: {
  label: string;
  value: string;
  /** What the empty value stands for, such as "System font". */
  unset: string;
  fonts: string[];
  onPick: (name: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const typed = query.trim();
  // Each row is [the name it saves, the text it shows]; '' is unset.
  const rows: [string, string][] = [
    ...(typed ? [] : [['', props.unset] as [string, string]]),
    ...props.fonts
      .filter((f) => f.toLowerCase().includes(typed.toLowerCase()))
      .map((f): [string, string] => [f, f]),
    ...(typed && !props.fonts.includes(typed)
      ? [[typed, `Use “${typed}”`] as [string, string]]
      : []),
  ];
  // As in the palette: cmdk names its list and rows itself, so the field points at them once drawn.
  const field = useRef<HTMLInputElement>(null);
  const selected = useRef<HTMLDivElement>(null);
  const [listbox, setListbox] = useState('');
  const listEl = useCallback((el: HTMLDivElement | null) => setListbox(el?.id ?? ''), []);
  useLayoutEffect(() => {
    field.current?.setAttribute('aria-activedescendant', selected.current?.id ?? '');
    selected.current?.scrollIntoView({ block: 'nearest' });
  });
  const pick = (name: string) => {
    if (name !== props.value) props.onPick(name);
    setOpen(false);
  };
  // As in the palette, the selection is Neuron's index, which the keys and pointer hover set.
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, rows.length - 1));
    else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
    else if (e.key === 'Enter' && rows[index]) pick(rows[index][0]);
    else return;
    e.preventDefault();
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery('');
        // On the font in force, as a Select opens; the unset row, at 0, when it is unset or not installed.
        setIndex(props.fonts.indexOf(props.value) + 1);
      }}
    >
      <ChoiceLabel id={`${id}-label`} htmlFor={id}>
        {props.label}
      </ChoiceLabel>
      <PopoverTrigger
        id={id}
        // The row's label, then the font it holds.
        aria-labelledby={`${id}-label ${id}-value`}
        className={CHOICE_TRIGGER}
      >
        <span id={`${id}-value`} className={cn('block truncate', !props.value && 'text-graphite')}>
          {props.value || props.unset}
        </span>
        <ChevronDownIcon aria-hidden="true" className={CHOICE_CHEVRON} />
      </PopoverTrigger>
      {/* As wide as its field, like every dropdown; in a short window the list gives way. */}
      <PopoverContent className="box-border flex max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) flex-col overflow-hidden">
        <CommandRoot
          className="min-h-0"
          value={String(index)}
          label="Fonts"
          disablePointerSelection
          onKeyDown={(e) => (e.key === 'Home' || e.key === 'End') && e.preventDefault()}
        >
          <CommandInput
            ref={field}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- it is an input
            role="combobox"
            aria-label="Search fonts"
            aria-expanded="true"
            aria-controls={listbox}
            placeholder="Search fonts"
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value);
              setIndex(0);
            }}
            onKeyDown={onKeyDown}
            // The left padding stays the field's own: the search glass sits in it.
            className="py-2 pr-2.5 text-ui"
          />
          <CommandList ref={listEl} label="Fonts" className="max-h-[280px] min-h-0">
            {rows.map(([name, text], i) => (
              <CommandItem
                // Keyed by place: cmdk reselects its first row when the selected one unmounts.
                key={i}
                ref={i === index ? selected : undefined}
                value={String(i)}
                onMouseMove={() => setIndex(i)}
                onSelect={() => pick(name)}
                // One height for every row, whatever its face's own line is.
                className={cn(CHOICE_ROW, 'box-border h-[31px]')}
                style={name ? { fontFamily: family(name) } : undefined}
              >
                <span className="min-w-0 flex-1 truncate">{text}</span>
                {name === props.value && <CheckIcon aria-hidden="true" className={CHOICE_TICK} />}
              </CommandItem>
            ))}
          </CommandList>
        </CommandRoot>
      </PopoverContent>
    </Popover>
  );
}

const MESSAGES = {
  invalid:
    '.neuron/settings.json isn’t valid JSON. Neuron is running on its defaults and leaves the file as it is.',
  newer:
    '.neuron/settings.json is from a newer Neuron. Its Settings apply, but changes here aren’t saved.',
};

/** The Settings View (spec section 17): the Notebook's `.neuron/settings.json`, shown and changed. */
export function SettingsView({
  loaded,
  commands,
  themeRead,
  scheme,
  update,
  themes,
  onSave,
  onClose,
}: Props) {
  const { settings: s, problem, ignored } = loaded;
  const { light, dark } = themeRead.theme;
  const faults = faultLines(themeRead.faults, !!light && !!dark);
  const root = useRef<HTMLDivElement>(null);
  const format = useFormatForDisplay();
  // What the Shortcuts filter holds: a Command's name or its key, such as Mod+K.
  const [query, setQuery] = useState('');
  // Esc in a filled Shortcuts filter empties it, as in Search, and stays in Settings.
  const clearsFilter = useCallback((target: HTMLInputElement) => {
    if (target.id !== 'shortcut-filter' || !target.value) return false;
    setQuery('');
    return true;
  }, []);
  useFieldKeys(root, onClose, clearsFilter);
  /** Saves a typed value the file can hold; refuses any other, answering with what the Setting takes. */
  const commit = (key: keyof Settings, value: string | number) => {
    const others = FOLDERS.filter((f) => f !== key).map((f) => s[f]);
    const why = !accepts(key, value)
      ? TAKES[key]
      : (FOLDERS as readonly string[]).includes(key)
        ? (specialProblems([...others, value]).at(-1) ?? null)
        : null;
    if (!why) onSave({ [key]: value });
    return why;
  };
  /** What is wrong with the row's value in the file, when Neuron cannot use it. */
  const problemOf = (key: keyof Settings) =>
    ignored.includes(key)
      ? `.neuron/settings.json has a value Neuron can’t use here (${TAKES[key]}), so it shows the default.`
      : null;
  const text = (key: keyof Settings) => (value: string) => commit(key, value);
  // An empty or unreadable number field is NaN, which no Setting takes.
  const number = (key: keyof Settings) => (value: string) =>
    commit(key, value === '' ? NaN : Number(value));
  const zoom = useTypedField({ value: String(s.zoom), save: number('zoom') });
  const zoomProblem = zoom.refused ?? problemOf('zoom');
  const fonts = useInstalledFonts();
  /** A font row: type to filter the installed fonts, or type any name; empty is the default. */
  const font = (label: string, key: 'interfaceFont' | 'font' | 'monospaceFont', unset: string) => {
    const value = s[key] === DEFAULTS[key] ? '' : s[key];
    // A hand-written stack (`Georgia, serif`) is not one font to look up.
    const missing = value && fonts.length > 0 && !/[,"']/.test(value) && !fonts.includes(value);
    return (
      <>
        <div className={ROW}>
          <FontPicker
            label={missing ? `${label} (not installed)` : label}
            value={value}
            unset={unset}
            fonts={fonts}
            onPick={(name) => onSave({ [key]: name || DEFAULTS[key] })}
          />
        </div>
        <Problem id={`${key}-problem`} message={problemOf(key)} />
      </>
    );
  };
  // The font size the thumb is dragged to, shown until the saved one catches up.
  // Kept with the saved size it started from, so a new saved size wins.
  const [dragged, setDragged] = useState<[number, number] | null>(null);
  const textSize = dragged && dragged[1] === s.textSize ? dragged[0] : s.textSize;
  const reset = (key: 'textSize' | 'zoom') => {
    const label = key === 'zoom' ? 'Reset zoom' : 'Reset font size';
    return (
      <Tip label={label}>
        <Button
          type="button"
          size="icon"
          className="text-graphite disabled:pointer-events-auto"
          aria-label={label}
          disabled={s[key] === DEFAULTS[key]}
          onClick={() => onSave({ [key]: DEFAULTS[key] })}
        >
          <RotateCcwIcon aria-hidden="true" className="size-4" />
        </Button>
      </Tip>
    );
  };
  const needle = query.trim().toLowerCase();
  const shown = commands.filter(
    (c) =>
      c.name.toLowerCase().includes(needle) ||
      (typeof c.shortcut === 'string' && c.shortcut.toLowerCase().includes(needle)),
  );
  const section = (title: string, children: ReactNode) => (
    <section>
      <h2 className="mt-6 mx-0 mb-2 text-pencil text-label font-semibold">{title}</h2>
      {children}
    </section>
  );

  return (
    <div ref={root} data-fields className={VIEW} tabIndex={-1}>
      <div className={COLUMN}>
        <h1 className={TITLE}>Settings</h1>
        {update && (
          <p className="text-pencil">
            Neuron {update.version} is available. Update with {update.command}.
          </p>
        )}
        {problem && <p className="text-pencil">{MESSAGES[problem]}</p>}
        <fieldset className="m-0 p-0 border-0" disabled={problem !== null}>
          {section(
            'Look',
            <>
              <ThemeChoice
                name={s.theme}
                themes={themes}
                aria-invalid={problemOf('theme') ? true : undefined}
                aria-describedby={problemOf('theme') ? 'theme-problem' : undefined}
                onChoose={(theme) => onSave({ theme })}
              />
              <Problem id="theme-problem" message={problemOf('theme')} />
              {themeRead.problem && (
                <p className="text-pencil">{problemText(s.theme, themeRead.problem)}</p>
              )}
              {faults.length > 0 && (
                <div className="py-1 text-small text-error-ink wrap-anywhere">
                  Some colours in .neuron/themes/{s.theme}.json need a look:
                  <FaultList lines={faults} />
                </div>
              )}
              <VibrantChoice
                on={s.vibrantColours}
                read={themeRead}
                scheme={scheme}
                addThem="Add them on the Themes screen."
                invalid={problemOf('vibrantColours') !== null}
                onChange={(vibrantColours) => onSave({ vibrantColours })}
              />
              <Problem id="vibrantColours-problem" message={problemOf('vibrantColours')} />
              <Field
                id="editorWidth"
                label="Editor width (px)"
                value={s.editorWidth}
                problem={problemOf('editorWidth')}
                onCommit={number('editorWidth')}
              />
              <div className={ROW}>
                <Label htmlFor="zoom">Zoom (%)</Label>
                <span className={SLOT}>
                  <Input
                    id="zoom"
                    {...zoom.input}
                    type="number"
                    className="w-auto min-w-0 flex-1"
                    min={ZOOM.min}
                    max={ZOOM.max}
                    step={ZOOM.step}
                    aria-invalid={zoomProblem ? true : undefined}
                    aria-describedby={zoomProblem ? 'zoom-problem' : undefined}
                  />
                  {reset('zoom')}
                </span>
              </div>
              <Problem id="zoom-problem" message={zoomProblem} />
              <Field
                id="avatar"
                label="Avatar"
                value={s.avatar}
                placeholder="First letter of the name"
                problem={problemOf('avatar')}
                onCommit={text('avatar')}
              />
            </>,
          )}
          {section(
            'Font',
            <>
              {font('Interface font', 'interfaceFont', 'System font')}
              {font('Text font', 'font', 'Same as Interface font')}
              {font('Monospace font', 'monospaceFont', 'System monospace')}
              {/* A slider has no text baseline, so this row centres instead. */}
              <div className={cn(ROW, 'items-center')}>
                <span id="font-size-label">Font size</span>
                <span className={SLOT}>
                  <Slider
                    className="flex-1"
                    aria-labelledby="font-size-label"
                    aria-valuetext={`${textSize} px`}
                    // A size from the file outside the usual range widens it, so the thumb still shows it.
                    min={Math.min(FONT_SIZE.min, s.textSize)}
                    max={Math.max(FONT_SIZE.max, s.textSize)}
                    value={[textSize]}
                    onValueChange={([n]) => setDragged([n, s.textSize])}
                    // Writes the file once, when the thumb is let go.
                    onValueCommit={([n]) => onSave({ textSize: n })}
                  />
                  <span className="w-10 text-right tabular-nums">{textSize} px</span>
                  {reset('textSize')}
                </span>
              </div>
              <Problem id="textSize-problem" message={problemOf('textSize')} />
              <div className={ROW}>
                <Label htmlFor="quick-font-size">
                  Quick font size adjustment (Ctrl+scroll or pinch over a Note)
                </Label>
                <Checkbox
                  id="quick-font-size"
                  className="self-center"
                  checked={s.quickFontSize}
                  onCheckedChange={(on) => onSave({ quickFontSize: on === true })}
                />
              </div>
              <Problem id="quickFontSize-problem" message={problemOf('quickFontSize')} />
              <Field
                id="maxTabs"
                label="Most Tabs open"
                value={s.maxTabs}
                problem={problemOf('maxTabs')}
                onCommit={number('maxTabs')}
              />
              <Field
                id="tabListWidth"
                label="Left sidebar width (px)"
                value={s.tabListWidth}
                problem={problemOf('tabListWidth')}
                onCommit={number('tabListWidth')}
              />
              <Field
                id="rightSidebarWidth"
                label="Right sidebar width (px)"
                value={s.rightSidebarWidth}
                problem={problemOf('rightSidebarWidth')}
                onCommit={number('rightSidebarWidth')}
              />
            </>,
          )}
          {section(
            'Launchbar',
            <>
              <p className="mt-0 mb-2 text-pencil">
                Drag an icon in the Launchbar to move it, or choose its place here.
              </p>
              {(['viewIcons', 'actionIcons'] as const).map((kind) => (
                <Fragment key={kind}>
                  {s[kind].map((name, place) => (
                    <div key={name} className={ROW}>
                      <ChoiceField
                        label={name}
                        data-place-of={name}
                        value={String(place)}
                        options={s[kind].map((_, i) => ({
                          value: String(i),
                          label: `${ordinal(i + 1)} ${kind === 'viewIcons' ? 'View icon' : 'Action icon'}`,
                        }))}
                        aria-invalid={problemOf(kind) ? true : undefined}
                        aria-describedby={problemOf(kind) ? `${kind}-problem` : undefined}
                        onChoose={(to) =>
                          // From the latest order asked for, so a second choice before the first is saved keeps both.
                          onSave((latest) => ({ [kind]: moveIcon(latest[kind], name, Number(to)) }))
                        }
                      />
                    </div>
                  ))}
                  <Problem id={`${kind}-problem`} message={problemOf(kind)} />
                </Fragment>
              ))}
            </>,
          )}
          {section(
            'Folders',
            <>
              <Field
                id="attachmentFolder"
                label="Attachments"
                value={s.attachmentFolder}
                problem={problemOf('attachmentFolder')}
                onCommit={text('attachmentFolder')}
              />
              <Field
                id="archiveFolder"
                label="Archive"
                value={s.archiveFolder}
                problem={problemOf('archiveFolder')}
                onCommit={text('archiveFolder')}
              />
              <Field
                id="trashFolder"
                label="Trash"
                value={s.trashFolder}
                problem={problemOf('trashFolder')}
                onCommit={text('trashFolder')}
              />
              <Field
                id="trashRetentionDays"
                label="Days in Trash (0 keeps forever)"
                value={s.trashRetentionDays}
                problem={problemOf('trashRetentionDays')}
                onCommit={number('trashRetentionDays')}
              />
            </>,
          )}
          {section(
            'Shortcuts',
            <>
              <p className="mt-0 mb-2 text-pencil">
                Write a key as Mod+Shift+E: Mod is ⌘, and Alt is ⌥. Empty a field to put its default
                back.
              </p>
              <Input
                id="shortcut-filter"
                className="search-field mb-1 h-auto w-full bg-transparent px-2.5 py-2"
                type="search"
                aria-label="Filter Shortcuts"
                aria-describedby="shortcut-count"
                placeholder="Filter by Command or key"
                spellCheck={false}
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
              />
              <output
                id="shortcut-count"
                className={shown.length ? 'sr-only' : 'block py-1.5 text-pencil'}
              >
                {shown.length
                  ? `${shown.length} ${shown.length === 1 ? 'Command' : 'Commands'}`
                  : 'No Command or key matches'}
              </output>
              {shown.map((c) => (
                <Field
                  key={c.name}
                  id={`shortcut-${c.name}`}
                  label={c.name}
                  // The file's own form, so what is typed here is what the file holds.
                  value={typeof c.shortcut === 'string' ? c.shortcut : ''}
                  placeholder="None"
                  after={
                    typeof c.shortcut === 'string' && c.shortcut ? (
                      <Kbd aria-hidden>{format(c.shortcut, { separatorToken: '' }) as string}</Kbd>
                    ) : null
                  }
                  onCommit={(key) => {
                    onSave({ shortcuts: withShortcut(s.shortcuts, c.name, key) });
                    return null;
                  }}
                />
              ))}
            </>,
          )}
        </fieldset>
      </div>
    </div>
  );
}
