import { useLayoutEffect, useRef, useState } from 'react';
import type { Settings } from '../shared/settings';
import {
  coloursOf,
  isBuiltIn,
  isColour,
  longHex,
  type Scheme,
  type ThemeRead,
} from '../shared/theme';
import type { ThemeEdit } from '../shared/themeFile';
import { OPTIONAL_ROLES, REQUIRED_ROLES, specOf, type AnyRole } from '../shared/themeRoles';
import { useFieldKeys } from './fieldKeys';
import { COLUMN, FaultList, Problem, ROW, ThemeChoice, TITLE, VIEW } from './SettingsView';
import { faultLines, faultText, fieldText, problemText } from './themeFaults';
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

/** A change being typed in a hex field. */
type Typed = {
  text: string;
  /** What the field held when the typing began. */
  from: string;
  /** The list on screen then, and a save to it: the Mac may turn light or dark meanwhile. */
  scheme: Scheme;
  save: (colour: string | null) => void;
};

/** Ends the typing: saves a colour, or an emptied field; returns the text when it is neither. */
function finish({ text, from, save }: Typed): string | null {
  const colour = text.trim();
  if (text === from || colour === from) return null;
  if (colour && !isColour(colour)) return colour;
  save(colour || null);
  return null;
}

/** One colour: what it is for, a picker and its hex. Emptied, the role leaves the file and falls back. */
function Colour(props: {
  role: AnyRole;
  scheme: Scheme;
  /** As the file has it, a value that is no colour included; empty when it is left out. */
  value: string;
  /** The colour on screen, the file's or the one it falls back to; undefined for an optional one nothing sets. */
  shown: string | undefined;
  problem: string | null;
  onChange: (colour: string | null) => void;
}) {
  const { role, scheme, value, shown } = props;
  const { label, use } = specOf(role);
  const field = useRef<HTMLInputElement>(null);
  const typed = useRef<Typed | null>(null);
  // A typed value that is not a colour, and what it was typed over: said until that changes.
  const [refused, setRefused] = useState<{ text: string; over: string; scheme: Scheme } | null>(
    null,
  );
  if (refused && (refused.over !== value || refused.scheme !== scheme)) setRefused(null);
  // The field follows the file, but never under the person typing in it. A refused value stays, to be corrected.
  useLayoutEffect(() => {
    if (!typed.current) field.current!.value = value;
  }, [value, scheme]);
  // A field that goes while it is typed in, as when a Shortcut leaves the screen, gets no blur.
  useLayoutEffect(
    () => () => {
      if (typed.current) finish(typed.current);
      typed.current = null;
    },
    [],
  );
  const problem = refused ? `“${refused.text}” isn’t a hex colour such as #1c1c1a.` : props.problem;
  const long = shown && longHex(shown);
  return (
    <>
      {/* Centred: a swatch has no baseline for the label to sit on. */}
      <div className={cn(ROW, 'items-center')}>
        <span id={`${role}-label`}>
          {label}
          {use && <span className="text-small text-pencil"> {use}</span>}
        </span>
        <span className="flex w-50 shrink-0 items-center gap-2">
          <ColourInput
            aria-labelledby={`${role}-label`}
            value={long?.slice(0, 7)}
            chosen={isColour(value)}
            onChange={(e) => {
              // The picker takes over from what was typed, and from what was wrong with it.
              typed.current = null;
              setRefused(null);
              field.current!.value = value;
              // The picker knows no transparency: it changes the colour and leaves the last two digits.
              const alpha = long?.slice(7) ?? 'ff';
              props.onChange(e.currentTarget.value + (alpha === 'ff' ? '' : alpha));
            }}
          />
          <Input
            ref={field}
            className="w-auto flex-1"
            aria-labelledby={`${role}-label`}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${role}-problem` : undefined}
            defaultValue={value}
            placeholder="Not set"
            spellCheck={false}
            onChange={(e) => {
              typed.current = {
                ...(typed.current ?? { from: value, scheme, save: props.onChange }),
                text: e.currentTarget.value,
              };
            }}
            onBlur={(e) => {
              const was = typed.current;
              if (!was) return;
              typed.current = null;
              // Esc has put the field back, so there is nothing to save.
              const bad = e.currentTarget.value === was.text ? finish(was) : null;
              const stays = bad !== null && was.scheme === scheme;
              setRefused(stays ? { text: bad, over: value, scheme } : null);
              if (!stays) e.currentTarget.value = value;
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
            key={`${name} ${role}`}
            role={role}
            scheme={scheme}
            value={list[role] ?? (fault?.kind === 'colour' ? fieldText(fault) : '')}
            shown={colours[role]}
            problem={fault ? faultText(fault, false) : null}
            onChange={(colour) => onEdit({ name, scheme, role, colour })}
          />
        );
      })}
    </section>
  );
  return (
    <div ref={root} data-fields className={VIEW} tabIndex={-1}>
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
            {others.length > 0 && <FaultList lines={others} />}
            {section('Colours', REQUIRED_ROLES)}
            {section('Optional colours', OPTIONAL_ROLES)}
          </>
        )}
      </div>
    </div>
  );
}
