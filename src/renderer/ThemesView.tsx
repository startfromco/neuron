import { useRef, useState } from 'react';
import type { Settings } from '../shared/settings';
import {
  coloursOf,
  isBuiltIn,
  isColour,
  longHex,
  type Scheme,
  type ThemeFault,
  type ThemeRead,
} from '../shared/theme';
import type { ThemeEdit } from '../shared/themeFile';
import { OPTIONAL_ROLES, REQUIRED_ROLES, ROLES, type AnyRole } from '../shared/themeRoles';
import { useFieldKeys } from './fieldKeys';
import { COLUMN, Problem, ROW, ThemeChoice, TITLE, VIEW } from './SettingsView';
import { faultLines, faultText, problemText } from './themeFaults';
import { ColourInput } from '@/components/ui/colour-input';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type Props = {
  /** The `theme` Setting. */
  name: Settings['theme'];
  /** What it shows, and what is wrong with its file. */
  read: ThemeRead;
  /** The list on screen: the colours that are changed here. */
  scheme: Scheme;
  /** The built-in Themes, then those in .neuron/themes. */
  themes: { label: string; value: string }[];
  /** The Settings file cannot be saved, so no other Theme can be chosen. */
  locked: boolean;
  onChoose: (name: string) => void;
  onEdit: (edit: ThemeEdit) => void;
  onClose: () => void;
};

/** A value the file holds that is no colour, as its field shows it: a string without its quotes. */
function written(fault: ThemeFault & { kind: 'colour' }) {
  const value: unknown = JSON.parse(fault.value);
  return typeof value === 'string' ? value : fault.value;
}

/** One colour: what it is for, a picker and its hex. Emptied, the role leaves the file and falls back. */
function Colour(props: {
  role: AnyRole;
  /** As the file has it, a value that is no colour included; empty when it is left out. */
  value: string;
  /** The colour on screen, the file's or the one it falls back to; undefined for an optional one nothing sets. */
  shown: string | undefined;
  problem: string | null;
  onChange: (colour: string | null) => void;
}) {
  const { role, value, shown } = props;
  // A typed value that is not a colour, and the value it was typed over: said until that changes.
  const [refused, setRefused] = useState<[string, string] | null>(null);
  const bad = refused?.[1] === value ? refused[0] : null;
  const problem = bad ? `“${bad}” isn’t a hex colour such as #1c1c1a.` : props.problem;
  const long = shown && longHex(shown);
  return (
    <>
      {/* Centred: a swatch has no baseline for the label to sit on. */}
      <div className={cn(ROW, 'items-center')}>
        <span id={`${role}-label`}>
          {role} <span className="text-small text-pencil">{ROLES[role].use}</span>
        </span>
        <span className="flex w-50 shrink-0 items-center gap-2">
          <ColourInput
            aria-labelledby={`${role}-label`}
            value={long?.slice(0, 7)}
            onChange={(e) => {
              // The picker knows no transparency: it changes the colour and leaves the last two digits.
              const alpha = long?.slice(7) ?? 'ff';
              props.onChange(e.currentTarget.value + (alpha === 'ff' ? '' : alpha));
            }}
          />
          <Input
            // A new value from the file resets the field; a refused one stays, to be corrected.
            key={value}
            className="w-auto flex-1"
            aria-labelledby={`${role}-label`}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${role}-problem` : undefined}
            defaultValue={value}
            placeholder="Not set"
            spellCheck={false}
            onBlur={(e) => {
              const typed = e.currentTarget.value.trim();
              if (typed === value) return setRefused(null);
              if (typed && !isColour(typed)) return setRefused([typed, value]);
              setRefused(null);
              props.onChange(typed || null);
            }}
          />
        </span>
      </div>
      <Problem id={`${role}-problem`} message={problem} />
    </>
  );
}

/** The Themes screen (spec section 18): the colours of the Theme file that shows, changed one at a time. */
export function ThemesView({
  name,
  read,
  scheme,
  themes,
  locked,
  onChoose,
  onEdit,
  onClose,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  useFieldKeys(root, onClose);
  const { theme, problem, faults } = read;
  const list = theme[scheme] ?? {};
  const { colours } = coloursOf(theme, scheme === 'dark');
  // What no row below can say: a name that is no role, or a whole list that is not one.
  const others = faultLines(
    faults.filter((f) => f.kind === 'list' || (f.kind === 'unknown' && f.scheme === scheme)),
    false,
  );
  const section = (title: string, roles: readonly AnyRole[]) => (
    <section>
      <h2 className="mt-6 mx-0 mb-2 text-pencil text-label font-semibold">{title}</h2>
      {roles.map((role) => {
        const fault = faults.find(
          (f) =>
            (f.kind === 'colour' || f.kind === 'faint') && f.scheme === scheme && f.role === role,
        );
        return (
          <Colour
            key={`${name} ${scheme} ${role}`}
            role={role}
            value={list[role] ?? (fault?.kind === 'colour' ? written(fault) : '')}
            shown={colours[role]}
            problem={fault ? faultText(fault, false) : null}
            onChange={(colour) => onEdit({ name, scheme, role, colour })}
          />
        );
      })}
    </section>
  );
  return (
    <div ref={root} className={VIEW} tabIndex={-1}>
      <div className={COLUMN}>
        <h1 className={TITLE}>Themes</h1>
        <ThemeChoice
          name={name}
          themes={themes}
          disabled={locked}
          onChange={(e) => onChoose(e.currentTarget.value)}
        />
        {locked && (
          <p className="text-pencil">
            Neuron can’t save .neuron/settings.json, so no other Theme can be chosen.
          </p>
        )}
        {isBuiltIn(name) ? (
          <p className="text-pencil">
            {themes.find((t) => t.value === name.toLowerCase())?.label} is built in, so its colours
            stay as they are. A Theme of your own is a file in .neuron/themes/.
          </p>
        ) : problem ? (
          <p className="text-pencil">
            {problemText(name, problem)} Its colours can’t be changed here.
          </p>
        ) : (
          <>
            <p className="text-pencil">
              Colours are hex, such as #1c1c1a. Empty one to take it out of the file.
              {theme.light &&
                theme.dark &&
                ` These are the Theme’s ${scheme} colours, which show while the Mac is ${scheme}.`}
            </p>
            {others.length > 0 && (
              <ul className="m-0 list-none p-0 text-small text-error-ink wrap-anywhere">
                {others.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            {section('Colours', REQUIRED_ROLES)}
            {section('Optional colours', OPTIONAL_ROLES)}
          </>
        )}
      </div>
    </div>
  );
}
