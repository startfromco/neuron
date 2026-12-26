import type * as React from 'react';
import { cn } from '@/lib/utils';

// A Settings field: 240 by 28px, graphite edge, 4px corners, on sheet. Focus turns the edge ink; the caret is the rest, so no ring. One that is only read has no fill and a rule edge.
function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      className={cn(
        'box-border h-7 w-(--container-field) min-w-0 px-1.5 py-1 border border-field rounded-field bg-sheet text-ink focus:border-focus [font-family:inherit] [font-style:inherit] [font-weight:inherit] text-[length:inherit] leading-[inherit] outline-none placeholder:text-graphite disabled:cursor-not-allowed disabled:opacity-50 [&[readonly]]:bg-transparent [&[readonly]:not(:focus)]:border-rule',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
