import { expect, test } from 'vitest';
import type { Change } from './history';
import { lastRelease, nextRelease, versionFor } from './version';

const change = (type: string, breaking: string[] = []): Change => ({
  sha: 'a'.repeat(40),
  author: 'Ada',
  message: '',
  type,
  description: '',
  breaking,
});
const [feat, fix, perf] = ['feat', 'fix', 'perf'].map((type) => change(type));
const after = (tags: string[], changes: Change[]) =>
  nextRelease({ tags, changes, packageVersion: '9.9.9' });

test('only the biggest change since the last Release counts, once', () => {
  expect(after(['1.46.7'], [feat, feat, fix, feat])).toBe('1.47.0');
  expect(after(['1.46.7'], [fix, perf])).toBe('1.46.8');
  expect(after(['1.46.7'], [feat, change('refactor', ['old api gone']), fix])).toBe('2.0.0');
});

test('with no change to count, the next Release is a patch', () => {
  expect(after(['1.46.7'], [])).toBe('1.46.8');
});

test('with no earlier Release, the version in package.json is the next one', () => {
  const first = { changes: [feat], packageVersion: '1.46.7' };
  expect(nextRelease({ ...first, tags: [''] })).toBe('1.46.7');
  expect(nextRelease({ ...first, tags: ['1.46.7-pre.20270115.12'] })).toBe('1.46.7');
});

test("a Pre-release's number is a floor until a Release reaches it", () => {
  const pre = '2.0.0-pre.20270115.12';
  expect(after(['1.46.7', pre], [feat])).toBe('2.0.0');
  expect(after(['1.46.7', pre], [change('feat', ['x'])])).toBe('2.0.0');
  expect(after(['1.46.7', '1.46.8-pre.20270115.12'], [feat])).toBe('1.47.0');
  expect(after(['1.46.7', pre, '2.0.0'], [feat])).toBe('2.1.0');
  expect(nextRelease({ tags: [pre], changes: [], packageVersion: '1.46.7' })).toBe('2.0.0');
});

test("a Pre-release is the next Release's number with its date and run after it", () => {
  expect(versionFor('1.47.0', ['1.46.7'], '20270115.12')).toBe('1.47.0-pre.20270115.12');
  expect(versionFor('1.47.0', ['1.47.0-pre.20270115.12'])).toBe('1.47.0');
  for (const pre of ['', '20270115', '2027-01-15.12'])
    expect(() => versionFor('1.47.0', [], pre)).toThrow('not a date and run number');
});

test('refuses what is not a plain number, or not higher than every version', () => {
  for (const number of ['', 'v2.0.0', '2.0', '2.0.0-pre.20270115.12'])
    expect(() => versionFor(number, [])).toThrow('not a plain version number');
  for (const number of ['1.46.7', '1.9.0'])
    expect(() => versionFor(number, ['1.0.0', '1.46.7'])).toThrow('not higher than 1.46.7');
  expect(() => versionFor('1.47.0', ['2.0.0-pre.20270115.12'], '20270122.13')).toThrow(
    'not higher than 2.0.0-pre.20270115.12',
  );
});

test('the last Release is the highest plain number among the tags', () => {
  const tags = ['1.9.0', '1.47.0', '1.46.7', '1.48.0-pre.20270122.3', 'v2.0.0', 'spike'];
  expect(lastRelease(tags)).toBe('1.47.0');
  expect(lastRelease(['1.47.0-pre.20270115.12'])).toBeUndefined();
});
