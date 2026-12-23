import type * as React from 'react';
import { cn } from '@/lib/utils';

type Props = Omit<React.ComponentProps<'input'>, 'type' | 'value'> & {
  /** `#rrggbb`; undefined shows an empty square. */
  value: string | undefined;
};

// The field's twin for a colour: a 28px square that opens the Mac's colour picker, with a field's edge and corners around the colour. Focus turns the edge ink and, with no caret, keeps the ring.
function ColourInput({ className, value, ...props }: Props) {
  return (
    <input
      type="color"
      data-slot="colour-input"
      value={value ?? '#000000'}
      className={cn(
        'box-border size-7 shrink-0 appearance-none border border-field rounded-field focus:border-focus bg-sheet p-[3px] disabled:opacity-50 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-mark [&::-webkit-color-swatch]:border-0',
        value === undefined && '[&::-webkit-color-swatch]:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

export { ColourInput };
