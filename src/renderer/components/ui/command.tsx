import type * as React from 'react';
import { Command as CommandPrimitive } from 'cmdk';
import { SearchIcon } from 'lucide-react';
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

// Borderless, 15px, a search glass on its left, a rule line beneath. A plain field: cmdk's own reselects its first row on every keystroke.
function CommandInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <div data-slot="command-input-wrapper" className="relative">
      {/* Clicks pass through it to the field. */}
      <SearchIcon
        size={16}
        strokeWidth={1.5}
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-graphite"
      />
      <input
        data-slot="command-input"
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        className={cn(
          'box-border w-full border-0 border-b border-rule bg-transparent py-3 pr-3.5 pl-[38px] text-ink [font-family:inherit] [font-style:inherit] [font-weight:inherit] text-body leading-[inherit] outline-none placeholder:text-graphite',
          className,
        )}
        {...props}
      />
    </div>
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

// A row: its icon in pencil, name in ink, its quiet parts in pencil, a Shortcut flush right; the selected one on highlight.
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

// The strip under the list that says what the keys do.
function CommandFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="command-footer"
      className={cn(
        'flex flex-wrap gap-x-4 gap-y-1 border-t border-rule px-3.5 py-2 text-label text-pencil',
        className,
      )}
      {...props}
    />
  );
}

export { Command, CommandInput, CommandList, CommandItem, CommandFooter };
