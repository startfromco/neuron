/** The Right sidebar's list of Scheduled tasks (spec section 7): its order, its words and its days. */
import { dayOf, daysFrom, dueDay, dueTime, fullDateOf, isOverdue } from '../shared/due';
import { titleOf } from '../shared/notebook';
import type { Scheduled } from '../shared/todo';

/** A Scheduled task as listed: with the path of its Todo. */
export type ScheduledRow = Scheduled & { todo: string };

/** What a Due date sorts by: its day, then its time, a day alone after every time in it. */
const moment = (due: string) => (dueTime(due) === null ? `${due}~` : due);

/** Every Scheduled task of `byTodo`, soonest first. Those due at one moment go by their Todo's Title, then its order. */
export const listOf = (byTodo: Record<string, readonly Scheduled[]>): ScheduledRow[] =>
  Object.entries(byTodo)
    .toSorted(([a], [b]) => titleOf(a).localeCompare(titleOf(b)) || (a < b ? -1 : 1))
    .flatMap(([todo, tasks]) => tasks.map((task) => ({ ...task, todo })))
    .toSorted((a, b) => {
      const [x, y] = [moment(a.due), moment(b.due)];
      return x < y ? -1 : x > y ? 1 : 0;
    });

/** The rows due on `day`, or all of them when no day is picked. */
export const onDay = (rows: readonly ScheduledRow[], day: string | null) =>
  day === null ? rows : rows.filter((row) => dueDay(row.due) === day);

/** How many of `rows` are due on each day that has any. */
export function countByDay(rows: readonly ScheduledRow[]): ReadonlyMap<string, number> {
  const days = new Map<string, number>();
  for (const { due } of rows) days.set(dueDay(due), (days.get(dueDay(due)) ?? 0) + 1);
  return days;
}

/** A day in words without its year when that is this one: "Monday 28 December". */
function dayWords(day: string, now: Date): string {
  const words = fullDateOf(day);
  const year = ` ${now.getFullYear()}`;
  return words.endsWith(year) ? words.slice(0, -year.length) : words;
}

/** When a Task is due, as its row says it: "Yesterday", "Today, 16:00", "Mon 28 Dec". */
export function whenOf(due: string, now: Date): string {
  const near = { '-1': 'Yesterday', '0': 'Today', '1': 'Tomorrow' }[daysFrom(due, now)];
  const time = dueTime(due);
  const [weekday, date, month, ...year] = dayWords(dueDay(due), now).split(' ');
  const day = near ?? [weekday!.slice(0, 3), date, month!.slice(0, 3), ...year].join(' ');
  return time === null ? day : `${day}, ${time}`;
}

/** The month the calendar was paged to, or null when that is the one `now` is in: from there it follows today. */
export const monthPaged = (month: Date | null, now: Date) =>
  month && dayOf(month).slice(0, 7) !== dayOf(now).slice(0, 7) ? month : null;

/** The list's heading: the day picked, or "Upcoming". */
export const headingOf = (day: string | null, now: Date) =>
  day === null ? 'Upcoming' : dayWords(day, now);

/** A row's name for VoiceOver: all it shows, the date in full, and whether it is Overdue. */
export const nameOf = ({ title, due, repeat, todo }: ScheduledRow, now: Date) =>
  `${title}, ${isOverdue(due, now) ? 'Overdue, ' : ''}due ${fullDateOf(due, repeat)}, in ${titleOf(todo)}`;

/** A day's name in the calendar for VoiceOver, with the `count` of Scheduled tasks its dot stands for. */
export const dayLabel = (day: string, count: number, now: Date) =>
  `${day === dayOf(now) ? 'Today, ' : ''}${fullDateOf(day)}${
    count ? `, ${count} Scheduled task${count === 1 ? '' : 's'}` : ''
  }`;
