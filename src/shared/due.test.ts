import { expect, test } from 'vitest';
import {
  chipOf,
  dayOf,
  fullDateOf,
  isDue,
  isOverdue,
  nextDue,
  nextTurn,
  repeatChoice,
  stampOf,
  timeOf,
  weekdayOfDue,
} from './due';

/** A moment on the wall clock. */
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min);
/** Friday 25 December 2026, at noon. */
const now = at(2026, 12, 25);

test('a moment is written as the wall clock shows it, to the minute', () => {
  expect(stampOf(at(2026, 1, 5, 9, 7))).toBe('2026-01-05T09:07');
  expect(dayOf(at(2026, 1, 5, 23, 59))).toBe('2026-01-05');
});

test('a Due date is a real day, with or without a time to the minute', () => {
  expect(isDue('2026-12-28')).toBe(true);
  expect(isDue('2026-12-28T09:00')).toBe(true);
  expect(isDue('2026-02-30')).toBe(false);
  expect(isDue('2026-12-28T24:00')).toBe(false);
  expect(isDue('2026-12-28T09:00:00')).toBe(false);
  expect(isDue('2026-12-28T09:00+01:00')).toBe(false);
  expect(isDue('28 December')).toBe(false);
});

test('a Task with a day alone is Overdue once that day has ended', () => {
  expect(isOverdue('2026-12-25', at(2026, 12, 25, 23, 59))).toBe(false);
  expect(isOverdue('2026-12-25', at(2026, 12, 26, 0, 0))).toBe(true);
});

test('a Task with a time is Overdue once the time has passed', () => {
  expect(isOverdue('2026-12-25T09:00', at(2026, 12, 25, 8, 59))).toBe(false);
  expect(isOverdue('2026-12-25T09:00', at(2026, 12, 25, 9, 0))).toBe(true);
});

test('the chip says Today, Tomorrow and Yesterday, with the time on the day itself only', () => {
  expect(chipOf('2026-12-25', now)).toBe('Today');
  expect(chipOf('2026-12-25T16:00', now)).toBe('Today 16:00');
  expect(chipOf('2026-12-26T16:00', now)).toBe('Tomorrow');
  expect(chipOf('2026-12-24T16:00', now)).toBe('Yesterday');
});

test('within a week the chip counts days', () => {
  expect(chipOf('2026-12-28', now)).toBe('in 3 days');
  expect(chipOf('2026-12-31', now)).toBe('in 6 days');
  expect(chipOf('2026-12-19', now)).toBe('6 days ago');
});

test('past a week the chip counts weeks, then months, then years, rounded down', () => {
  expect(chipOf('2027-01-01', now)).toBe('in 1 week');
  expect(chipOf('2027-01-08', now)).toBe('in 2 weeks');
  expect(chipOf('2026-10-16', now)).toBe('10 weeks ago');
  expect(chipOf('2026-09-20', now)).toBe('3 months ago');
  expect(chipOf('2027-06-25', now)).toBe('in 6 months');
  expect(chipOf('2027-12-24', now)).toBe('in 11 months');
  expect(chipOf('2027-12-25', now)).toBe('in 1 year');
  expect(chipOf('2023-12-26', now)).toBe('2 years ago');
});

test('the full date names the day, the time when there is one, and the Repeat in words', () => {
  expect(fullDateOf('2026-12-28')).toBe('Monday 28 December 2026');
  expect(fullDateOf('2026-12-28T09:00', { every: 1, unit: 'week' })).toBe(
    'Monday 28 December 2026 at 09:00, weekly',
  );
  expect(fullDateOf('2026-12-28', { every: 2, unit: 'week', days: ['mon', 'thu'] })).toBe(
    'Monday 28 December 2026, every 2 weeks on Monday and Thursday',
  );
  expect(fullDateOf('2026-12-28', { every: 1, unit: 'day' })).toBe(
    'Monday 28 December 2026, daily',
  );
  expect(fullDateOf('2026-12-28', { every: 3, unit: 'month', day: 28 })).toBe(
    'Monday 28 December 2026, every 3 months',
  );
  expect(fullDateOf('2026-12-28', { every: 1, unit: 'year', day: 28 })).toBe(
    'Monday 28 December 2026, yearly',
  );
});

test('a daily Repeat moves to the next day, keeping the time', () => {
  expect(nextDue('2026-12-25', { every: 1, unit: 'day' }, now)).toBe('2026-12-26');
  expect(nextDue('2026-12-25T09:00', { every: 1, unit: 'day' }, now)).toBe('2026-12-26T09:00');
});

test('a Repeat counts from the Due date, not from the day it was completed', () => {
  // Completed two days early: the next is one step on from the Due date.
  expect(nextDue('2026-12-27', { every: 3, unit: 'day' }, now)).toBe('2026-12-30');
});

test('a long Overdue Repeat skips past today, staying in step with its Due date', () => {
  expect(nextDue('2026-12-15', { every: 1, unit: 'day' }, now)).toBe('2026-12-26');
  // Every 3 days from the 15th: 18, 21, 24, 27.
  expect(nextDue('2026-12-15', { every: 3, unit: 'day' }, now)).toBe('2026-12-27');
  // One due on a step that falls today moves past it.
  expect(nextDue('2026-12-19', { every: 3, unit: 'day' }, now)).toBe('2026-12-28');
});

test('a weekly Repeat keeps its weekday', () => {
  expect(nextDue('2026-12-21', { every: 1, unit: 'week' }, now)).toBe('2026-12-28');
  expect(nextDue('2026-12-21', { every: 2, unit: 'week' }, now)).toBe('2027-01-04');
});

test('a weekly Repeat with weekdays moves to the next of them', () => {
  const repeat = { every: 1, unit: 'week', days: ['mon', 'thu'] } as const;
  // Monday the 21st, completed on Monday: Thursday the 24th.
  expect(nextDue('2026-12-21', repeat, at(2026, 12, 21))).toBe('2026-12-24');
  // Completed on Friday the 25th: Monday the 28th.
  expect(nextDue('2026-12-21', repeat, now)).toBe('2026-12-28');
});

test('every 2 weeks on weekdays stays in weeks that are 2 on from the week of the Due date', () => {
  const repeat = { every: 2, unit: 'week', days: ['mon', 'thu'] } as const;
  // Thursday the 24th is in the week of the 21st; the next such week starts on 4 January.
  expect(nextDue('2026-12-24', repeat, now)).toBe('2027-01-04');
  expect(nextDue('2026-12-21', repeat, at(2026, 12, 21))).toBe('2026-12-24');
});

test('a monthly Repeat on the 31st falls on the last day of a shorter month and returns to the 31st', () => {
  const repeat = { every: 1, unit: 'month', day: 31 } as const;
  expect(nextDue('2027-01-31', repeat, at(2027, 1, 31))).toBe('2027-02-28');
  expect(nextDue('2027-02-28', repeat, at(2027, 2, 28))).toBe('2027-03-31');
  expect(nextDue('2027-03-31', repeat, at(2027, 3, 31))).toBe('2027-04-30');
});

test('a monthly Repeat with no day kept aims at the day of its Due date', () => {
  expect(nextDue('2026-12-25', { every: 2, unit: 'month' }, now)).toBe('2027-02-25');
});

test('a yearly Repeat on 29 February falls on the 28th in other years', () => {
  const repeat = { every: 1, unit: 'year', day: 29 } as const;
  expect(nextDue('2028-02-29', repeat, at(2028, 2, 29))).toBe('2029-02-28');
  expect(nextDue('2031-02-28', repeat, at(2031, 2, 28))).toBe('2032-02-29');
});

test('the chips next change at midnight, or sooner when a due time arrives today', () => {
  const evening = at(2026, 12, 25, 22, 0);
  expect(nextTurn(['2026-12-28', '2026-12-25T09:00'], evening)).toEqual(at(2026, 12, 26, 0, 0));
  expect(nextTurn(['2026-12-25T23:30', '2026-12-25T22:15'], evening)).toEqual(
    at(2026, 12, 25, 22, 15),
  );
  expect(nextTurn([], evening)).toEqual(at(2026, 12, 26, 0, 0));
});

test('a time typed in the picker is read as a time of day, however it is written', () => {
  const read = Object.fromEntries(
    ['9', '09:00', '9:05', '930', '0930', '16.30', '4pm', '4:30 PM', '12am', '12pm', ' 7 '].map(
      (typed) => [typed, timeOf(typed)],
    ),
  );
  expect(read).toEqual({
    '9': '09:00',
    '09:00': '09:00',
    '9:05': '09:05',
    '930': '09:30',
    '0930': '09:30',
    '16.30': '16:30',
    '4pm': '16:00',
    '4:30 PM': '16:30',
    '12am': '00:00',
    '12pm': '12:00',
    ' 7 ': '07:00',
  });
});

test('nothing typed is no time, and what is no time of day is refused', () => {
  expect(timeOf('')).toBeNull();
  expect(timeOf('   ')).toBeNull();
  for (const typed of ['25', '9:60', '13pm', '0pm', 'soon', '9:5', '12345', '-1'])
    expect([typed, timeOf(typed)]).toEqual([typed, undefined]);
});

test("the picker's Repeat choice names a plain Repeat by its unit and any other as Custom", () => {
  expect(repeatChoice(undefined)).toBe('none');
  expect(repeatChoice({ every: 1, unit: 'day' })).toBe('day');
  expect(repeatChoice({ every: 1, unit: 'week' })).toBe('week');
  expect(repeatChoice({ every: 1, unit: 'month', day: 28 })).toBe('month');
  expect(repeatChoice({ every: 1, unit: 'year', day: 28 })).toBe('year');
  expect(repeatChoice({ every: 2, unit: 'week' })).toBe('custom');
  expect(repeatChoice({ every: 1, unit: 'week', days: ['mon', 'thu'] })).toBe('custom');
});

test('the weekday of a Due date, for the Custom Repeat to start from', () => {
  expect(weekdayOfDue('2026-12-28')).toBe('mon');
  expect(weekdayOfDue('2026-12-27T09:00')).toBe('sun');
});
