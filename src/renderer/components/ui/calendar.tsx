import * as React from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { DayButton, DayPicker, type DayButtonProps } from 'react-day-picker';
import { cn } from '@/lib/utils';

const NAV =
  'inline-flex size-6 items-center justify-center rounded-row border-none bg-transparent p-0 text-graphite hover:text-ink aria-disabled:opacity-50';
/** What is under the pointer: on sheet, and on the window's paper. */
const HOVER = { sheet: 'hover:bg-highlight', paper: 'hover:bg-code-paper' };

/** The calendar as the Right sidebar shows it: the days with a dot, and a click on one. */
type Dots = {
  days: Date[];
  /** A day clicked with the pointer, which leaves the focus where it is. */
  onPick: (day: Date) => void;
  /** Whether Tab reaches it: not while it cannot be seen. */
  tabbable: boolean;
};
const DotsContext = React.createContext<Dots | null>(null);

/** A day of the calendar with dots. The arrows move among the days, one of which Tab reaches. */
function DottedDay(props: DayButtonProps) {
  const dots = React.useContext(DotsContext)!;
  return (
    <DayButton
      {...props}
      tabIndex={dots.tabbable ? props.tabIndex : -1}
      // DayPicker focuses the day clicked, which is right from the keyboard alone (`detail` is 0 then).
      onClick={(e) => (e.detail ? dots.onPick(props.day.date) : props.onClick?.(e))}
    />
  );
}
function DottedNav(props: React.ComponentProps<'button'>) {
  const dots = React.useContext(DotsContext)!;
  return <button type="button" {...props} tabIndex={dots.tabbable ? props.tabIndex : -1} />;
}
const DOTTED = {
  DayButton: DottedDay,
  PreviousMonthButton: DottedNav,
  NextMonthButton: DottedNav,
};
/**
 * With dots, on the window's paper: as wide as the sidebar; today on the lit fill in paper text, the
 * picked day on the highlight, and under the number of each day with something due a 4px dot.
 */
const DOTTED_CLASSES = {
  button_previous: cn(NAV, HOVER.paper),
  button_next: cn(NAV, HOVER.paper),
  month_grid: 'block w-full [&>thead]:block',
  weeks: 'block',
  weekday: 'flex h-[26px] flex-1 items-center justify-center p-0 font-normal text-graphite',
  day: 'flex h-[30px] flex-1 justify-center p-0',
  day_button:
    'relative inline-flex size-7 items-start justify-center rounded-row border-none bg-transparent px-0 pt-[3px] pb-0 text-inherit tabular-nums [font:inherit] leading-normal! hover:bg-code-paper',
  today:
    '[&>button]:bg-lit [&>button]:font-semibold! [&>button]:text-paper [&>button]:hover:bg-lit [&>button]:after:bg-paper!',
  selected: 'not-data-today:[&>button]:bg-highlight not-data-today:[&>button]:hover:bg-highlight',
};
const DOT =
  'not-data-outside:[&>button]:after:absolute not-data-outside:[&>button]:after:bottom-[3px] not-data-outside:[&>button]:after:left-3 not-data-outside:[&>button]:after:size-1 not-data-outside:[&>button]:after:rounded-full not-data-outside:[&>button]:after:bg-pencil';

// One month to pick a day from: the month's name in pencil with its two arrows at the right, the
// weekdays as single letters, weeks from Monday and always six of them, so the float under it never
// changes height. Days are 28px squares with 6px corners: today on the highlight in bold, the one
// under the pointer on the highlight too, since code paper does not show on sheet in every Theme, the
// chosen day on the accent in paper text, the days of the months either side in faded graphite. No motion.
// With `dots` it is the Right sidebar's, drawn for the window's paper.
function Calendar({
  className,
  classNames,
  components,
  formatters,
  dots,
  ...props
}: React.ComponentProps<typeof DayPicker> & { dots?: Dots }) {
  const calendar = (
    <DayPicker
      showOutsideDays
      fixedWeeks
      weekStartsOn={1}
      className={cn('text-label select-none', dots ? 'w-full' : 'w-fit', className)}
      formatters={{
        formatWeekdayName: (date) => date.toLocaleDateString('en-GB', { weekday: 'narrow' }),
        ...formatters,
      }}
      classNames={{
        months: 'relative',
        month: 'flex flex-col',
        nav: 'absolute top-0.5 right-0 flex items-center gap-1',
        button_previous: cn(NAV, HOVER.sheet),
        button_next: cn(NAV, HOVER.sheet),
        month_caption: 'flex h-7 items-center pl-1 font-semibold text-pencil',
        month_grid: 'border-collapse',
        weekdays: 'flex',
        // A header cell has a pixel of its own padding, which would set the letters off their days.
        weekday: 'flex h-[26px] w-[34px] items-center justify-center p-0 font-normal text-graphite',
        week: 'flex',
        day: 'flex h-[30px] w-[34px] items-center justify-center p-0',
        day_button:
          'inline-flex size-7 items-center justify-center rounded-row border-none bg-transparent p-0 text-inherit tabular-nums [font:inherit] hover:bg-highlight',
        today: '[&>button]:bg-highlight [&>button]:font-semibold',
        selected:
          '[&>button]:bg-lit [&>button]:font-semibold [&>button]:text-paper [&>button]:hover:bg-lit',
        outside: 'text-graphite [&>button]:opacity-60',
        disabled: 'opacity-50',
        hidden: 'invisible',
        ...(dots && DOTTED_CLASSES),
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, className }) =>
          orientation === 'left' ? (
            <ChevronLeftIcon className={cn('size-3.5', className)} strokeWidth={1.3} aria-hidden />
          ) : (
            <ChevronRightIcon className={cn('size-3.5', className)} strokeWidth={1.3} aria-hidden />
          ),
        ...(dots && DOTTED),
        ...components,
      }}
      {...(dots && { modifiers: { due: dots.days }, modifiersClassNames: { due: DOT } })}
      {...props}
    />
  );
  return dots ? <DotsContext value={dots}>{calendar}</DotsContext> : calendar;
}

export { Calendar };
