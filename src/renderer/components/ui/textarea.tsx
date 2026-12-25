import type * as React from 'react';
import { cn } from '@/lib/utils';

// Text edited where it sits (DESIGN.md "Inline name fields"): no box at all, the font of what is
// around it, as tall as what it holds. The caret is the focus cue, so no ring.
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      rows={1}
      className={cn(
        'block w-full resize-none border-0 bg-transparent p-0 text-inherit [font:inherit] outline-none [field-sizing:content] placeholder:text-graphite',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
