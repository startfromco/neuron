import type * as React from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type Props = Omit<React.ComponentProps<'input'>, 'type' | 'value'> & {
  /** `#rrggbb`; undefined shows an empty square. */
  value: string | undefined;
};

// The field's twin for a colour: a 28px square that opens the Mac's colour picker, with a field's edge and corners around the colour. With no caret to show focus, it keeps the ring a field leaves out.
function ColourInput({ className, value, ...props }: Props) {
  return (
    <Input
      type="color"
      data-slot="colour-input"
      value={value ?? '#000000'}
      className={cn(
        'size-7 shrink-0 appearance-none p-[3px] focus-visible:outline-solid [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-mark [&::-webkit-color-swatch]:border-0',
        value === undefined && '[&::-webkit-color-swatch]:opacity-0',
        className,
      )}
      {...props}
    />
  );
}

export { ColourInput };
