import type * as React from 'react';
import { cn } from '@/lib/utils';
import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { CheckIcon } from 'lucide-react';

// The Note checkbox: a 0.85em square, 1.5px pencil edge, 3px corners, filled pencil when done.
// `tick` off: done is the filled box alone, as in a Note and the Task list.
function Checkbox({
  className,
  tick = true,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & { tick?: boolean }) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'grid size-[0.85em] shrink-0 place-content-center rounded-[3px] border-[1.5px] border-box-edge bg-transparent p-0 data-[state=checked]:bg-box-edge data-[state=checked]:text-sheet disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {tick && (
        <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid">
          <CheckIcon className="size-[0.7em]" strokeWidth={3} />
        </CheckboxPrimitive.Indicator>
      )}
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
