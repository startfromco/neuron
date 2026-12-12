import type * as React from 'react';
import { cn } from '@/lib/utils';

// A Settings field: 200 by 28px, graphite edge, 4px corners, on sheet. The caret is its focus, so no ring.
function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      className={cn(
        'box-border h-7 w-50 min-w-0 px-1.5 py-1 border border-input rounded-field bg-sheet text-ink [font-family:inherit] [font-style:inherit] [font-weight:inherit] text-[length:inherit] leading-[inherit] outline-none placeholder:text-graphite disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
