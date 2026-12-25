import type * as React from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { cn } from '@/lib/utils';

const NAV =
  'inline-flex size-6 items-center justify-center rounded-row border-none bg-transparent p-0 text-graphite hover:bg-code-paper hover:text-ink aria-disabled:opacity-50';

// One month to pick a day from: the month's name in pencil with its two arrows at the right, the
// weekdays as single letters, weeks from Monday and always six of them, so the float under it never
// changes height. Days are 28px squares with 6px corners: today on code paper in bold, the chosen
// day on the accent in paper text, the days of the months either side in graphite. No motion.
function Calendar({
  className,
  classNames,
  components,
  formatters,
  ...props
}: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      showOutsideDays
      fixedWeeks
      weekStartsOn={1}
      className={cn('w-fit text-small select-none', className)}
      formatters={{
        formatWeekdayName: (date) => date.toLocaleDateString('en-GB', { weekday: 'narrow' }),
        ...formatters,
      }}
      classNames={{
        months: 'relative',
        month: 'flex flex-col gap-1',
        nav: 'absolute top-0.5 right-0 flex items-center gap-1',
        button_previous: NAV,
        button_next: NAV,
        month_caption: 'flex h-7 items-center px-1.5 font-medium text-pencil',
        month_grid: 'border-collapse',
        weekdays: 'flex',
        weekday: 'flex h-6 w-[34px] items-center justify-center text-label font-normal text-pencil',
        week: 'flex',
        day: 'flex h-[30px] w-[34px] items-center justify-center p-0',
        day_button:
          'inline-flex size-7 items-center justify-center rounded-row border-none bg-transparent p-0 text-inherit tabular-nums [font:inherit] hover:bg-code-paper',
        today: '[&>button]:bg-code-paper [&>button]:font-semibold',
        selected:
          '[&>button]:bg-lit [&>button]:font-semibold [&>button]:text-paper [&>button]:hover:bg-lit',
        outside: 'text-graphite',
        disabled: 'opacity-50',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation, className }) =>
          orientation === 'left' ? (
            <ChevronLeftIcon className={cn('size-4', className)} strokeWidth={1.5} aria-hidden />
          ) : (
            <ChevronRightIcon className={cn('size-4', className)} strokeWidth={1.5} aria-hidden />
          ),
        ...components,
      }}
      {...props}
    />
  );
}

export { Calendar };
