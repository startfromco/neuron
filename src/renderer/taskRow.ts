import { cn } from '@/lib/utils';

// How a Task's rows are laid out, in the Task list and in the Peek.

/** What a Task takes: its box reaches past the column into the gutter, where the handle sits. */
export const BLOCK = '-mr-2 -ml-7 rounded-row';
const LINE = 'group/row relative flex items-start gap-2.5 pr-2';
/** A row of the list, in its block. */
export const ROW = cn(LINE, 'py-1.5 pl-7');
/** A Subtask's: tighter, and one checkbox and gap further in. */
export const SUBROW = cn(LINE, 'rounded-row py-[3px] pl-[54px]');
/** Holds a 16px box or icon at the middle of the first line of the text beside it. */
export const LEAD = 'flex h-[1lh] shrink-0 items-center';
export const BOX = 'size-4';
/** The Completed section's row: 30px, its words at 13px, which a button would take from around it. */
export const FOLD = cn(BLOCK, ROW, 'mt-4 h-[30px] items-center py-0');
export const CHEVRON = {
  size: 14,
  strokeWidth: 2,
  'aria-hidden': true,
  className: 'mx-px text-pencil',
} as const;
