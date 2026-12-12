import type * as React from 'react';
import { cn } from '@/lib/utils';

// A Shortcut cap: 12px ink on sheet, 1px rule border, 4px corners.
function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'pointer-events-none inline-flex items-center px-1.5 py-px font-ui text-label text-ink whitespace-nowrap bg-sheet border border-rule rounded-field select-none',
        className,
      )}
      {...props}
    />
  );
}

export { Kbd };
