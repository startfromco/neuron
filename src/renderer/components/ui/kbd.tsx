import type * as React from 'react';
import { cn } from '@/lib/utils';

// A Shortcut cap: 12px ink on sheet, 1px rule border, 4px corners, one fixed height.
function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'pointer-events-none box-border inline-flex h-5 items-center justify-center px-1.5 font-keys text-label leading-none text-ink whitespace-nowrap bg-sheet border border-rule rounded-field select-none',
        className,
      )}
      {...props}
    />
  );
}

export { Kbd };
