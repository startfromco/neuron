import type * as React from 'react';
import { cn } from '@/lib/utils';
import { ChevronDownIcon } from 'lucide-react';

// The field's twin for a choice: the same 200 by 28px box, a graphite chevron. Focus turns the edge ink and, with no caret, keeps the ring.
function NativeSelect({ className, ...props }: React.ComponentProps<'select'>) {
  return (
    <div
      data-slot="native-select-wrapper"
      className={cn('relative w-50 has-[select:disabled]:opacity-50', className)}
    >
      <select
        data-slot="native-select"
        className="box-border h-7 w-full min-w-0 appearance-none py-1 pr-6 pl-1.5 border border-graphite rounded-field focus:border-focus bg-sheet text-ink [font:inherit] disabled:cursor-not-allowed"
        {...props}
      />
      <ChevronDownIcon
        aria-hidden="true"
        data-slot="native-select-icon"
        className="pointer-events-none absolute top-1/2 right-1.5 size-4 -translate-y-1/2 text-graphite"
      />
    </div>
  );
}

export { NativeSelect };
