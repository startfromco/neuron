import type * as React from 'react';
import type { VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Toggle as TogglePrimitive } from 'radix-ui';
import { buttonVariants } from './button';

// A Button that is lit while pressed: ink on highlight, the same size as when unlit.
function Toggle({
  className,
  size,
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof buttonVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(
        buttonVariants({ size }),
        'aria-pressed:bg-highlight aria-pressed:text-ink',
        className,
      )}
      {...props}
    />
  );
}

export { Toggle };
