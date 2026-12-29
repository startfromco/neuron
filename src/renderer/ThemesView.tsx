import { useRef } from 'react';
import { Info, Lock } from 'lucide-react';
import type { Settings } from '../shared/settings';
import {
  builtInLabel,
  coloursOf,
  isBuiltIn,
  isColour,
  longHex,
  type Scheme,
  type ThemeRead,
} from '../shared/theme';
import type { ThemeEdit } from '../shared/themeFile';
import {
  OPTIONAL_ROLES,
  REQUIRED_ROLES,
  specOf,
  VIBRANT_ROLES,
  type AnyRole,
} from '../shared/themeRoles';
import { useFieldKeys } from './fieldKeys';
import {
  COLUMN,
  FaultList,
  Problem,
  ROW,
  SLOT,
  ThemeChoice,
  TITLE,
  VibrantChoice,
  VIEW,
} from './SettingsView';
import { faultLines, faultText, fieldText, problemText } from './themeFaults';
import { useTypedField } from './typedField';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
  /** The `vibrantColours` Setting. */
  vibrant: boolean;
  /** The Settings file cannot be saved, so neither of the two can be changed. */
  choiceLocked: boolean;
  onChoose: (name: string) => void;
  onVibrant: (on: boolean) => void;
  onEdit: (edit: ThemeEdit) => void;
  /** Saves the built-in Theme that shows as a Theme file to edit. */
  onSample: () => void;
  onClose: () => void;
};

/**
 * One colour: what it is for, a picker and its hex. Emptied, the role leaves the file and falls back.
 * `locked`, it is a built-in Theme's: the picker does not open, and the hex can be copied but not changed.
 */
function Colour(props: {
  role: AnyRole;
  /** The id of its section's heading, where a role is in another section too: the heading joins its name. */
  within?: string;
  scheme: Scheme;
  /** As the file has it, a value that is no colour included; empty when it is left out. */
  value: string;
  /** The colour on screen, the file's or the one it falls back to; undefined for an optional one nothing sets. */
  shown: string | undefined;
  problem: string | null;
  locked: boolean;
  /** A colour chosen for the list `scheme`: the Mac may turn light or dark while one is typed. */
  onChange: (colour: string | null, scheme: Scheme) => void;
}) {
  const { role, scheme, value, shown, locked, within } = props;
  const { label, use } = specOf(role);
  const hex = useTypedField({
    value,
    place: scheme,
    save(text, typedFor: Scheme) {
      if (text && !isColour(text)) return `“${text}” isn’t a hex colour such as #1c1c1a.`;
      props.onChange(text || null, typedFor);
      return null;
    },
  });
  const problem = hex.refused ?? props.problem;
  const long = shown && longHex(shown);
  const id = within ? `${within}-${role}` : role;
  const named = within ? `${id}-label ${within}` : `${id}-label`;
  return (
    <>
      {/* Centred: a swatch has no baseline for the label to sit on. */}
      <div className={cn(ROW, 'items-center')}>
        <span id={`${id}-label`}>
          {label}
          {use && <span className="text-small text-pencil"> {use}</span>}
        </span>
        <span className={SLOT}>
          <ColourInput
            aria-labelledby={named}
            value={long?.slice(0, 7)}
            chosen={isColour(value)}
            disabled={locked}
            onChange={(e) => {
              // The picker takes over from what was typed, and from what was wrong with it.
              hex.drop();
              // The picker knows no transparency: it changes the colour and leaves the last two digits.
              const alpha = long?.slice(7) ?? 'ff';
              props.onChange(e.currentTarget.value + (alpha === 'ff' ? '' : alpha), scheme);
            }}
          />
          <Input
            {...hex.input}
            className="w-auto flex-1"
            aria-labelledby={named}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            placeholder="Not set"
            readOnly={locked}
            spellCheck={false}
          />
        </span>
      </div>
      <Problem id={`${id}-problem`} message={problem} />
    </>
  );
}

/** The Themes screen (spec section 18): the colours of the Theme that shows, changed one at a time where it is a Theme file. */
export function ThemesView({
  name,
  read,
  scheme,
  themes,
  vibrant,
  choiceLocked,
  onChoose,
  onVibrant,
  onEdit,
  onSample,
  onClose,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  useFieldKeys(root, onClose);
  const { theme, problem, faults } = read;
  const builtIn = isBuiltIn(name);
  const list = theme[scheme] ?? {};
  const { colours } = coloursOf(theme, scheme === 'dark');
  // What no row below can say: a name that is no role, or a whole list that is not one.
  const others = faultLines(
    faults.filter((f) => {
      if (f.kind === 'colour' || f.kind === 'faint') return false;
      return f.kind === 'unknown' || f.kind === 'fixed' ? f.scheme === scheme : true;
    }),
    false,
  );
  const vibrantList = theme.vibrant?.[scheme] ?? {};
  const section = (title: string, roles: readonly AnyRole[]) => (
    <section>
      <h2 className="mt-6 mx-0 mb-2 text-pencil text-label font-semibold">{title}</h2>
      {roles.map((role) => {
        const fault = faults.find(
          (f) =>
            (f.kind === 'colour' || f.kind === 'faint') &&
            !f.vibrant &&
            f.scheme === scheme &&
            f.role === role,
        );
        return (
          <Colour
            key={`${name} ${role}`}
            role={role}
            scheme={scheme}
            value={list[role] ?? (fault?.kind === 'colour' ? fieldText(fault) : '')}
            shown={colours[role]}
            problem={fault ? faultText(fault, false) : null}
            locked={builtIn}
            onChange={(colour, scheme) => onEdit({ name, scheme, role, colour })}
          />
        );
      })}
    </section>
  );
  const vibrantRoles = builtIn
    ? VIBRANT_ROLES.filter((role) => role in vibrantList)
    : VIBRANT_ROLES;
  const vibrantSection = (
    <section>
      <h2 id="vibrant" className="mt-6 mx-0 mb-2 text-pencil text-label font-semibold">
        Vibrant colours
      </h2>
      {!vibrant && (
        <p className="mt-0 text-pencil">
          Vibrant colours is off, so these don’t change the window.
        </p>
      )}
      {vibrantRoles.map((role) => {
        const fault = faults.find((f) =>
          f.kind === 'faint'
            ? f.scheme === scheme && f.vibrant === role
            : f.kind === 'colour' && f.vibrant && f.scheme === scheme && f.role === role,
        );
        return (
          <Colour
            key={`${name} vibrant ${role}`}
            role={role}
            within="vibrant"
            scheme={scheme}
            value={vibrantList[role] ?? (fault?.kind === 'colour' ? fieldText(fault) : '')}
            // Left out, it is no colour of its own: the Theme's shows, in the row above.
            shown={vibrantList[role]}
            problem={fault ? faultText(fault, false) : null}
            locked={builtIn}
            onChange={(colour, scheme) => onEdit({ name, scheme, role, colour, vibrant: true })}
          />
        );
      })}
    </section>
  );
  return (
    <div ref={root} data-fields className={VIEW} tabIndex={-1}>
      <div className={COLUMN}>
        <h1 className={TITLE}>Themes</h1>
        <ThemeChoice name={name} themes={themes} disabled={choiceLocked} onChoose={onChoose} />
        <VibrantChoice
          on={vibrant}
          read={read}
          scheme={scheme}
          addThem="Add them below."
          disabled={choiceLocked}
          onChange={onVibrant}
        />
        {choiceLocked && (
          <p className="text-pencil">
            Neuron can’t save .neuron/settings.json, so the Theme and Vibrant colours can’t be
            changed.
          </p>
        )}
        {problem ? (
          <Alert className="mt-4">
            <Info size={14} aria-hidden />
            <AlertTitle>{problemText(name, problem)}</AlertTitle>
            <AlertDescription>Its colours can’t be changed here.</AlertDescription>
          </Alert>
        ) : (
          <>
            {builtIn ? (
              <Alert className="mt-4">
                <Lock size={14} aria-hidden />
                <AlertTitle>
                  {builtInLabel(name)} is built in, so its colours are locked.
                </AlertTitle>
                <AlertDescription>
                  To make your own Theme, put a Theme file in .neuron/themes/.{' '}
                  <Button className="underline cursor-pointer" onClick={onSample}>
                    Download {builtInLabel(name)} as a sample
                  </Button>{' '}
                  to start from.
                </AlertDescription>
              </Alert>
            ) : (
              <p className="text-pencil">
                Colours are hex, such as #1c1c1a. Empty one to take it out of the file.
                {theme.light &&
                  theme.dark &&
                  ` These are the Theme’s ${scheme} colours, which show while the Mac is ${scheme}.`}
              </p>
            )}
            {others.length > 0 && <FaultList lines={others} />}
            {section('Colours', REQUIRED_ROLES)}
            {section('Optional colours', OPTIONAL_ROLES)}
            {vibrantSection}
          </>
        )}
      </div>
    </div>
  );
}
