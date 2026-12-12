import type * as React from 'react';
import { cn } from '@/lib/utils';

/*
 * The one list row (DESIGN.md "Row"): the Explorer, Favourites, Archive, Trash and Attachments.
 * Its list carries `group/list`, so a selected row steps back to code paper when the list loses focus.
 */
function Item({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="item"
      className={cn(
        'flex items-center gap-2.5 h-7.5 px-2.5 rounded-row box-border aria-selected:bg-highlight aria-selected:group-not-focus-within/list:bg-code-paper',
        className,
      )}
      {...props}
    />
  );
}

// A 14px icon or chevron, centred on the text's line.
function ItemMedia({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="item-media"
      className={cn('flex-none flex items-center w-3.5 text-pencil', className)}
      {...props}
    />
  );
}

// The Title in ink; a long one ends in an ellipsis.
function ItemTitle({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span data-slot="item-title" className={cn('flex-[1_0_8em] truncate', className)} {...props} />
  );
}

// A date, count or Folder in pencil; the last one sits at the row's right edge.
function ItemDescription({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="item-description"
      className={cn('flex-none text-pencil text-label tabular-nums', className)}
      {...props}
    />
  );
}

export { Item, ItemMedia, ItemTitle, ItemDescription };
