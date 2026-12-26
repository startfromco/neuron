/**
 * Due dates (spec section 27, ADR 0008): a day, `2026-12-28`, or a day and a time to the minute,
 * `2026-12-28T09:00`, on the wall clock with no time zone. Everything here takes "now" as an
 * argument and reads it as the Mac's own time.
 */

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const UNITS = ['day', 'week', 'month', 'year'] as const;
export type Unit = (typeof UNITS)[number];

/** A Task's rule for coming back (GLOSSARY.md, Repeat). */
export type Repeat = {
  /** Every so many `unit`s, from 1. */
  every: number;
  unit: Unit;
  /** With `week` only: the weekdays it falls on. Left out, it keeps the weekday of its Due date. */
  days?: readonly Weekday[];
  /** With `month` and `year` only: the day of the month it keeps aiming at, 1 to 31. */
  day?: number;
};

const pad = (n: number) => String(n).padStart(2, '0');
const DUE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/;
const DAY = 24 * 60 * 60 * 1000;

/** The day of `date` on the wall clock: `2026-12-28`. */
export const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** `date` on the wall clock, to the minute: `2026-12-28T09:00`. */
export const stampOf = (date: Date) =>
  `${dayOf(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

type Parts = { y: number; m: number; d: number; time: string | null };

const daysIn = (y: number, m: number) => new Date(y, m, 0).getDate();

/** The parts of a Due date, or null when `due` is not one: the wrong shape, or a day or time that does not exist. */
function partsOf(due: string): Parts | null {
  const found = DUE.exec(due);
  if (!found) return null;
  const [y, m, d] = [Number(found[1]), Number(found[2]), Number(found[3])];
  if (m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  if (found[4] === undefined) return { y, m, d, time: null };
  if (Number(found[4]) > 23 || Number(found[5]) > 59) return null;
  return { y, m, d, time: `${found[4]}:${found[5]}` };
}

/** Whether `due` is a Due date as the file holds one. */
export const isDue = (due: string) => partsOf(due) !== null;
/** Whether `stamp` is a moment as the file holds one: a day and a time to the minute. */
export const isStamp = (stamp: string) => partsOf(stamp)?.time != null;

/** A Due date's day, without its time. */
export const dueDay = (due: string) => due.slice(0, 10);
/** A Due date's time of day, `09:00`, or null when it has none. */
export const dueTime = (due: string) => (due.length > 10 ? due.slice(11) : null);
/** The Due date on `day` at `time`, or with no time when null. */
export const dueAt = (day: string, time: string | null) => (time === null ? day : `${day}T${time}`);

/**
 * A time of day as typed in the picker, `09:00`: "9", "9:05", "930", "16.30", "4pm". Null for
 * nothing typed, which is no time; undefined for what is no time of day.
 */
export function timeOf(typed: string): string | null | undefined {
  const text = typed.trim().toLowerCase();
  if (!text) return null;
  const found = /^(\d{1,2})(?:[:.]?(\d{2}))?\s*(am|pm)?$/.exec(text);
  if (!found) return undefined;
  let hour = Number(found[1]);
  const minute = Number(found[2] ?? 0);
  if (found[3]) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (found[3] === 'pm' ? 12 : 0);
  }
  return hour > 23 || minute > 59 ? undefined : `${pad(hour)}:${pad(minute)}`;
}

/** Midnight at the start of a Due date's day, on the wall clock. */
export const dateOf = (due: string) => {
  const { y, m, d } = partsOf(due)!;
  return new Date(y, m - 1, d);
};
/** The whole days from `now`'s day to the Due date's: 1 for tomorrow, -1 for yesterday. */
export const daysFrom = (due: string, now: Date) =>
  Math.round((Date.UTC(...ymd(dateOf(due))) - Date.UTC(...ymd(now))) / DAY);
const ymd = (date: Date) => [date.getFullYear(), date.getMonth(), date.getDate()] as const;

/** The moment a Task with this Due date becomes Overdue: the end of its day, or its time. */
function overdueAt(due: string) {
  const { y, m, d, time } = partsOf(due)!;
  if (time === null) return new Date(y, m - 1, d + 1);
  return new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3)));
}

/** Whether a Task with this Due date is Overdue at `now`: its day has ended, or its time has passed. */
export const isOverdue = (due: string, now: Date) => now.getTime() >= overdueAt(due).getTime();

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** Whole calendar months from the earlier to the later of two days. */
function monthsBetween(a: Date, b: Date) {
  const [from, to] = a <= b ? [a, b] : [b, a];
  const months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
  return to.getDate() < from.getDate() ? months - 1 : months;
}

/**
 * The due chip's words at `now` (spec section 27): Today, Tomorrow and Yesterday; then days within
 * a week; then weeks, months and years, rounded down. A time shows only on the day itself.
 */
export function chipOf(due: string, now: Date): string {
  const days = daysFrom(due, now);
  const time = dueTime(due);
  if (days === 0) return time === null ? 'Today' : `Today ${time}`;
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  const far = Math.abs(days);
  const months = monthsBetween(dateOf(due), new Date(...ymd(now)));
  const words =
    far < 7
      ? count(far, 'day')
      : far < 84
        ? count(Math.floor(far / 7), 'week')
        : months < 12
          ? count(months, 'month')
          : count(Math.floor(months / 12), 'year');
  return days > 0 ? `in ${words}` : `${words} ago`;
}

const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** A day's place in a week that starts on Monday: 0 for Monday. */
const weekdayOf = (date: Date) => (date.getDay() + 6) % 7;

/** The weekday a Due date falls on. */
export const weekdayOfDue = (due: string): Weekday => WEEKDAYS[weekdayOf(dateOf(due))]!;

/** What the picker's Repeat choice shows for a Repeat: none, its unit when it is every one of them and nothing more, else Custom. */
export const repeatChoice = (repeat: Repeat | undefined): 'none' | Unit | 'custom' =>
  !repeat
    ? 'none'
    : repeat.every === 1 && !(repeat.unit === 'week' && repeat.days?.length)
      ? repeat.unit
      : 'custom';

/** A Repeat in words: "weekly", "every 2 weeks on Monday and Thursday". */
export function repeatWords(repeat: Repeat): string {
  const rule =
    repeat.every === 1
      ? { day: 'daily', week: 'weekly', month: 'monthly', year: 'yearly' }[repeat.unit]
      : `every ${repeat.every} ${repeat.unit}s`;
  if (repeat.unit !== 'week' || !repeat.days?.length) return rule;
  const names = WEEKDAYS.filter((day) => repeat.days!.includes(day)).map(
    (day) => WEEKDAY_NAMES[WEEKDAYS.indexOf(day)]!,
  );
  const listed =
    names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${rule} on ${listed}`;
}

/**
 * A Due date's day in words, "Monday 28 December 2026", or "Mon 28 Dec 2026" when `short`; without its
 * year when that is the one `now` is in.
 */
export function dayWords(due: string, { short, now }: { short?: boolean; now?: Date } = {}) {
  const date = dateOf(due);
  const name = (word: string) => (short ? word.slice(0, 3) : word);
  const day = `${name(WEEKDAY_NAMES[weekdayOf(date)]!)} ${date.getDate()} ${name(MONTH_NAMES[date.getMonth()]!)}`;
  return date.getFullYear() === now?.getFullYear() ? day : `${day} ${date.getFullYear()}`;
}

/** The chip's tooltip: the full date, its time when it has one, and its Repeat in words. */
export function fullDateOf(due: string, repeat?: Repeat): string {
  const time = dueTime(due);
  return `${dayWords(due)}${time === null ? '' : ` at ${time}`}${repeat ? `, ${repeatWords(repeat)}` : ''}`;
}

/**
 * Where a repeating Task's Due date moves when it is completed at `now` (spec section 27): the
 * next one after both the old Due date and today, counted from the old Due date. Monthly and
 * yearly Repeats aim at `day`, falling on the last day of a month too short for it. The time of
 * day is kept.
 */
export function nextDue(due: string, repeat: Repeat, now: Date): string {
  const from = dateOf(due);
  const today = new Date(...ymd(now));
  const after = (date: Date) => date > from && date > today;
  const every = Math.max(1, Math.floor(repeat.every));
  const [y, m, d] = ymd(from);
  let next: Date;
  if (repeat.unit === 'day' || (repeat.unit === 'week' && !repeat.days?.length)) {
    const step = repeat.unit === 'day' ? every : every * 7;
    const gone = Math.max(0, Math.floor(daysFrom(dayOf(today), from) / step));
    for (let k = gone + 1; ; k++) if (after((next = new Date(y, m, d + k * step)))) break;
  } else if (repeat.unit === 'week') {
    const monday = d - weekdayOf(from);
    const days = WEEKDAYS.flatMap((day, i) => (repeat.days!.includes(day) ? [i] : []));
    const gone = Math.max(0, Math.floor(daysFrom(dayOf(today), from) / (every * 7)) - 1);
    search: for (let k = gone; ; k++)
      for (const day of days)
        if (after((next = new Date(y, m, monday + k * every * 7 + day)))) break search;
  } else {
    const aim = repeat.day ?? d;
    const step = repeat.unit === 'month' ? every : every * 12;
    for (let k = 1; ; k++) {
      const first = new Date(y, m + k * step, 1);
      const last = daysIn(first.getFullYear(), first.getMonth() + 1);
      if (after((next = new Date(first.getFullYear(), first.getMonth(), Math.min(aim, last)))))
        break;
    }
  }
  return dueAt(dayOf(next), dueTime(due));
}

/** When the chips of Tasks with these Due dates next change after `now`: at midnight, or sooner when a due time arrives. */
export function nextTurn(dues: readonly string[], now: Date): Date {
  let turn = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  for (const due of dues) {
    if (dueTime(due) === null) continue;
    const at = overdueAt(due);
    if (at > now && at < turn) turn = at;
  }
  return turn;
}
