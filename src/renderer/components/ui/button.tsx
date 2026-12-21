import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Slot } from 'radix-ui';

// Plain by default (words and icons); `filled` and `bordered` for decisions, per DESIGN.md Buttons. No motion. Focus is the one global ring.
const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center whitespace-nowrap border-none bg-transparent p-0 text-inherit [font:inherit] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      size: {
        default: '',
        // The Launchbar: 4px by 12px around a 16px icon, 24px tall, 6px corners.
        bar: 'h-6 px-3 py-1 rounded-row',
        // The Toolbar: a 16px icon in a 28px square, 6px corners.
        icon: 'size-7 rounded-row',
        // A code block's copy icon: a 14px icon in a 24px square, 6px corners.
        corner: 'size-6 rounded-row',
        // Dialog and empty-state buttons: 28px tall, 14px sides, 6px corners.
        action: 'h-7 px-3.5 rounded-row',
      },
      variant: {
        plain: '',
        // DESIGN.md "Filled": the one default action of a dialog or empty state.
        filled: 'bg-ink text-paper font-medium enabled:hover:bg-pencil disabled:opacity-40',
        // DESIGN.md "Bordered": every other action beside it.
        bordered:
          'border border-solid border-graphite text-ink enabled:hover:bg-code-paper disabled:opacity-40',
      },
    },
    defaultVariants: { size: 'default', variant: 'plain' },
  },
);

function Button({
  className,
  size,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      data-slot="button"
      data-size={size}
      className={cn(buttonVariants({ size, variant, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
