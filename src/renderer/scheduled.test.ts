import { expect, test } from 'vitest';
import type { Scheduled } from '../shared/todo';
import {
  countByDay,
  dayLabel,
  headingOf,
  listOf,
  monthPaged,
  nameOf,
  onDay,
  whenOf,
} from './scheduled';

const now = new Date(2026, 11, 25, 10, 12); // Friday 25 December 2026
const task = (title: string, due: string, more: Partial<Scheduled> = {}): Scheduled => ({
  id: title,
  title,
  due,
  ...more,
});
const titles = (byTodo: Record<string, Scheduled[]>) => listOf(byTodo).map((row) => row.title);

test('the list goes by day, then time, with those without a time last in their day', () => {
  expect(
    titles({
      'Home/Errands.todo': [
        task('Return books', '2026-12-28T10:00'),
        task('Any time today', '2026-12-25'),
        task('Twine', '2026-12-25T16:00'),
      ],
      'Garden plan.todo': [
        task('Seed potatoes', '2026-12-24'),
        task('Early', '2026-12-25T09:00'),
        task('Next year', '2027-01-01'),
      ],
    }),
  ).toEqual(['Seed potatoes', 'Early', 'Twine', 'Any time today', 'Return books', 'Next year']);
});

test('Tasks due at one moment keep their Todo’s order, one Todo after another by Title', () => {
  const due = '2026-12-26';
  expect(
    titles({
      'Z/Alpha.todo': [task('second', due), task('first', due)],
      'A/Beta.todo': [task('third', due)],
    }),
  ).toEqual(['second', 'first', 'third']);
});

test('a row says when its Task is due, with the time it has', () => {
  const words = (due: string) => whenOf(due, now);
  expect(words('2026-12-24')).toBe('Yesterday');
  expect(words('2026-12-25T16:00')).toBe('Today, 16:00');
  expect(words('2026-12-26T09:00')).toBe('Tomorrow, 09:00');
  expect(words('2026-12-28')).toBe('Mon 28 Dec');
  expect(words('2026-12-28T10:00')).toBe('Mon 28 Dec, 10:00');
  // Another year is said, or last January would read as the next.
  expect(words('2027-01-03')).toBe('Sun 3 Jan 2027');
  expect(words('2025-12-28')).toBe('Sun 28 Dec 2025');
});

test('the heading is Upcoming, or the day picked', () => {
  expect(headingOf(null, now)).toBe('Upcoming');
  expect(headingOf('2026-12-28', now)).toBe('Monday 28 December');
  expect(headingOf('2027-01-04', now)).toBe('Monday 4 January 2027');
});

test('a picked day lists only what is due on it, and each day with something due is counted', () => {
  const rows = listOf({
    'Errands.todo': [task('Books', '2026-12-28T10:00'), task('Twine', '2026-12-25')],
    'Garden plan.todo': [task('Seed shop', '2026-12-28')],
  });
  expect(onDay(rows, '2026-12-28').map((row) => row.title)).toEqual(['Books', 'Seed shop']);
  expect(onDay(rows, '2026-12-29')).toEqual([]);
  expect(onDay(rows, null)).toHaveLength(3);
  expect([...countByDay(rows)]).toEqual([
    ['2026-12-25', 1],
    ['2026-12-28', 2],
  ]);
});

test('each row and day is named in full for VoiceOver', () => {
  const name = (due: string, more?: Partial<Scheduled>) =>
    nameOf(listOf({ 'Home/Errands.todo': [task('Call', due, more)] })[0]!, now);
  expect(name('2026-12-28T10:00')).toBe('Call, due Monday 28 December 2026 at 10:00, in Errands');
  expect(name('2026-12-25T10:00', { repeat: { every: 1, unit: 'week' } })).toBe(
    'Call, Overdue, due Friday 25 December 2026 at 10:00, weekly, in Errands',
  );
  expect(dayLabel('2026-12-29', 0, now)).toBe('Tuesday 29 December 2026');
  expect(dayLabel('2026-12-28', 1, now)).toBe('Monday 28 December 2026, 1 Scheduled task');
  expect(dayLabel('2026-12-25', 2, now)).toBe('Today, Friday 25 December 2026, 2 Scheduled tasks');
});

test('the calendar paged back to this month follows today into the next one; paged to another it stays', () => {
  const december = new Date(2026, 11, 1);
  const january = new Date(2027, 0, 1);
  expect(monthPaged(january, now)).toBe(january);
  expect(monthPaged(december, now)).toBeNull();
  expect(monthPaged(new Date(2025, 11, 1), now)).not.toBeNull(); // last December
  // Today came into the month paged to.
  expect(monthPaged(january, new Date(2027, 0, 1, 0, 0))).toBeNull();
  expect(monthPaged(null, now)).toBeNull();
});
