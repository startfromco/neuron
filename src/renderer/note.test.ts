import { expect, test } from 'vitest';
import { created } from './note';

test('created is the local date, time and timezone offset, ISO 8601, in Frontmatter', () => {
  const at = new Date(2026, 11, 6, 9, 5, 7);
  const text = created(at);
  const value = /^---\ncreated: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d)\n---\n$/.exec(
    text,
  )?.[1];
  expect(value?.slice(0, 19)).toBe('2026-12-06T09:05:07');
  expect(new Date(value!).getTime()).toBe(at.getTime());
});
