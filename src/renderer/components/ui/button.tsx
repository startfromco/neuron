import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';
import { Slot } from 'radix-ui';

// DESIGN.md: words and icons, not boxes; no fill or border at rest, no motion. Focus is the one global ring.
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
      },
    },
    defaultVariants: { size: 'default' },
  },
);

function Button({
  className,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      data-slot="button"
      data-size={size}
      className={cn(buttonVariants({ size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
