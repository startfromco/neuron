import type * as React from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type Props = Omit<React.ComponentProps<'input'>, 'type' | 'value'> & {
  /** `#rrggbb`; undefined shows an empty square. */
  value: string | undefined;
  /** Whether `value` was chosen; false when it is only what shows until one is. */
  chosen: boolean;
};

/** The colour one step of blue away, which looks the same. */
const beside = (colour: string) =>
  `#${(Number.parseInt(colour.slice(1), 16) ^ 1).toString(16).padStart(6, '0')}`;

// The field's twin for a colour: a 28px square that opens a colour picker, with a field's edge and corners around the colour. With no caret to show focus, it keeps the ring a field leaves out. Disabled, it opens nothing and keeps its colour in full: faded, it would be another colour.
function ColourInput({ className, value, chosen, ...props }: Props) {
  const shown = value ?? '#000000';
  return (
    <Input
      type="color"
      data-slot="colour-input"
      // The picker says nothing when the colour picked is the one it opened on, so one not chosen is never held exactly.
      value={chosen ? shown : beside(shown)}
      className={cn(
        'size-7 shrink-0 appearance-none p-[3px] focus-visible:outline-solid disabled:cursor-default disabled:opacity-100 disabled:bg-transparent disabled:border-rule [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-mark [&::-webkit-color-swatch]:border-0',
        value === undefined && '[&::-webkit-color-swatch]:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

export { ColourInput };
