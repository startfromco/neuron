/** The Right sidebar's calendar and the Notebook's Scheduled tasks under it (spec section 7). */
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import { dateOf, dayOf, dueTime, isOverdue } from '../shared/due';
import { isIn, titleOf } from '../shared/notebook';
import {
  countByDay,
  dayLabel,
  headingOf,
  listOf,
  monthPaged,
  nameOf,
  onDay,
  whenOf,
  type ScheduledRow,
} from './scheduled';
import type { ScheduledTasks } from './scheduledTasks';
import { keepFocus } from './SidebarPanel';
import { useNow } from './useNow';

const NONE: ScheduledRow[] = [];
const keyOf = ({ todo, id }: ScheduledRow) => `${todo}\n${id}`;

type Props = {
  tasks: ScheduledTasks;
  /** The folders of the Archive and the Trash: an Open todo there is not live work. */
  archiveFolder: string;
  trashFolder: string;
  /** The sidebar is on screen. Hidden, it forgets the day and month picked, and Tab passes it by. */
  visible: boolean;
  onOpen: (todo: string, task: string) => void;
  onComplete: (todo: string, task: { id: string; due: string }) => void;
};

// Its parent renders with every change to the window, and this can be a long list.
export const SidebarSchedule = memo(function SidebarSchedule({
  tasks,
  archiveFolder,
  trashFolder,
  visible,
  onOpen,
  onComplete,
}: Props) {
  const known = useSyncExternalStore(tasks.subscribe, tasks.get);
  const all = useMemo(
    () =>
      known
        ? listOf(known.tasks).filter(
            ({ todo }) => ![archiveFolder, trashFolder].some((f) => isIn(f, todo)),
          )
        : NONE,
    [known, archiveFolder, trashFolder],
  );
  const now = useNow(useMemo(() => all.map((row) => row.due), [all]));
  const [day, setDay] = useState<string | null>(null);
  /** The month paged to; null while it is the one today is in. */
  const [month, setMonth] = useState<Date | null>(null);
  if (!visible && (day !== null || month !== null)) {
    setDay(null);
    setMonth(null);
  } else if (month !== monthPaged(month, now)) setMonth(null);
  const counts = useMemo(() => countByDay(all), [all]);
  const days = useMemo(() => [...counts.keys()].map(dateOf), [counts]);
  const rows = useMemo(() => onDay(all, day), [all, day]);
  const pick = (date: Date) => {
    const picked = dayOf(date);
    setDay((was) => (was === picked ? null : picked));
  };

  // A Task completed from the keyboard takes its row along: the focus goes to the next one, or
  // stays with a repeating Task where its row went.
  const list = useRef<HTMLUListElement>(null);
  const wanted = useRef<{ key: string; next: string | undefined } | null>(null);
  useLayoutEffect(() => {
    const { key, next } = wanted.current ?? {};
    if (key === undefined) return;
    wanted.current = null;
    if (document.activeElement !== document.body) return;
    const row = (of = '') =>
      list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(of)}"] [role="checkbox"]`);
    (row(key) ?? row(next) ?? list.current)?.focus();
  }, [rows]);
  const complete = (row: ScheduledRow) => {
    const at = rows.indexOf(row);
    const next = rows[at + 1] ?? rows[at - 1];
    const own = document.activeElement?.closest('[data-key]');
    if (own && list.current?.contains(own))
      wanted.current = { key: keyOf(row), next: next && keyOf(next) };
    onComplete(row.todo, row);
  };

  const heading = headingOf(day, now);
  const tabIndex = visible ? 0 : -1;
  return (
    <>
      <div className="shrink-0 pt-5">
        <Calendar
          mode="single"
          today={now}
          month={month ?? now}
          onMonthChange={setMonth}
          selected={day === null ? undefined : dateOf(day)}
          onSelect={(_, clicked) => pick(clicked)}
          dots={{ days, onPick: pick, tabbable: visible }}
          labels={{
            labelDayButton: (date, { selected }) =>
              `${dayLabel(dayOf(date), counts.get(dayOf(date)) ?? 0, now)}${selected ? ', selected' : ''}`,
          }}
        />
      </div>
      {/* Tall enough for its heading and a row: in a window too short for that, all above Settings scrolls. */}
      <div className="flex min-h-24 flex-1 flex-col pt-3">
        <h2
          id="scheduled-heading"
          className="m-0 shrink-0 truncate px-1 pt-1 pb-1.5 text-label font-semibold text-pencil"
        >
          {heading}
        </h2>
        {rows.length > 0 ? (
          <ul
            ref={list}
            // Its rows reach the edges of what it clips, so a focus ring has room there.
            className="-mx-1 my-0 min-h-0 flex-1 list-none overflow-y-auto px-1 py-0 outline-none"
            aria-labelledby="scheduled-heading"
            tabIndex={-1}
          >
            {rows.map((row) => (
              <Row
                key={keyOf(row)}
                row={row}
                when={day === null ? whenOf(row.due, now) : dueTime(row.due)}
                overdue={isOverdue(row.due, now)}
                name={nameOf(row, now)}
                tabIndex={tabIndex}
                onOpen={() => onOpen(row.todo, row.id)}
                onComplete={() => complete(row)}
              />
            ))}
          </ul>
        ) : (
          // Not before every Todo is read: until then something may be due still.
          known?.complete && <p className="m-0 px-1 py-[3px] text-graphite">Nothing due</p>
        )}
      </div>
    </>
  );
});

/** A Scheduled task: its circle, its Task title, when it is due and its Todo's Title. */
function Row({
  row,
  when,
  overdue,
  name,
  tabIndex,
  onOpen,
  onComplete,
}: {
  row: ScheduledRow;
  /** Null in a picked day's list for a Task without a time. */
  when: string | null;
  overdue: boolean;
  name: string;
  tabIndex: number;
  onOpen: () => void;
  onComplete: () => void;
}) {
  return (
    <li
      // Laid out and drawn only near the screen, as the list may be long.
      className="flex items-start gap-2 rounded-row p-1 hover:bg-code-paper [contain-intrinsic-size:auto_46px] [content-visibility:auto]"
      data-key={keyOf(row)}
    >
      <span className="flex h-5 w-6 shrink-0 items-center">
        <Checkbox
          // A 28px target around the 16px circle.
          className="relative size-4 rounded-full before:absolute before:-inset-1.5"
          tick={false}
          checked={false}
          disabled={row.locked}
          aria-label={`Complete ${row.title}`}
          tabIndex={tabIndex}
          onMouseDown={keepFocus}
          onCheckedChange={onComplete}
        />
      </span>
      <Button
        type="button"
        // Over the row's own padding, so a click anywhere beside the circle opens the Todo. Its focus
        // ring is inside it, as the row draws nothing past its edges.
        className="focus-visible:-outline-offset-2 -m-1 min-w-0 flex-1 flex-col items-stretch rounded-row p-1 text-left leading-normal!"
        aria-label={name}
        tabIndex={tabIndex}
        onMouseDown={keepFocus}
        onClick={onOpen}
      >
        <span className="truncate text-ink">{row.title}</span>
        <span className="flex min-w-0 gap-2 text-label">
          {when !== null && (
            <span
              className={cn('shrink-0', overdue ? 'font-semibold text-ink' : 'text-pencil')}
              data-when
            >
              {when}
            </span>
          )}
          <span className="truncate text-graphite">{titleOf(row.todo)}</span>
        </span>
      </Button>
    </li>
  );
}
