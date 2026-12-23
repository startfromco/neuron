import type * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { cn } from '@/lib/utils';

// cmdk for structure and roles; Neuron ranks the rows and owns the keys, so filtering stays off.
function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      shouldFilter={false}
      loop={false}
      vimBindings={false}
      className={cn('flex flex-col', className)}
      {...props}
    />
  );
}

// Borderless, 15px, a rule line beneath. A plain field: cmdk's own reselects its first row on every keystroke.
function CommandInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      data-slot="command-input"
      aria-autocomplete="list"
      autoComplete="off"
      spellCheck={false}
      className={cn(
        'box-border w-full border-0 border-b border-rule bg-transparent px-3.5 py-3 text-ink [font-family:inherit] [font-style:inherit] [font-weight:inherit] text-body leading-[inherit] outline-none placeholder:text-graphite',
        className,
      )}
      {...props}
    />
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn('max-h-[360px] overflow-auto p-1.5', className)}
      {...props}
    />
  );
}

// A row: name in ink, its quiet parts in pencil, a Shortcut flush right; the selected one on highlight.
function CommandItem({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        'flex cursor-default items-baseline gap-2.5 rounded-row px-2 py-[5px] aria-selected:bg-highlight',
        className,
      )}
      {...props}
    />
  );
}

export { Command, CommandInput, CommandList, CommandItem };
