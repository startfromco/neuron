import { expect, test } from 'vitest';
import { isReleasable, lastRelease, nextVersion } from './version';

const after = (lastRelease: string, messages: string[]) =>
  nextVersion({ lastRelease, packageVersion: '9.9.9', messages });

test('only the biggest change since the last Release counts, once', () => {
  expect(after('1.46.7', ['feat: a', 'feat(search): b', 'fix: c', 'feat: d'])).toBe('1.47.0');
  expect(after('1.46.7', ['fix: a', 'docs: b', 'perf(editor): c'])).toBe('1.46.8');
  expect(after('1.46.7', ['feat: a', 'refactor(main)!: drop old api', 'fix: b'])).toBe('2.0.0');
  expect(after('1.46.7', ['fix: z\n\nwhy\n\nBREAKING CHANGE: settings moved'])).toBe('2.0.0');
  expect(after('1.46.7', ['chore: z\n\nBREAKING-CHANGE: settings moved'])).toBe('2.0.0');
});

test('a range with no feat, fix, perf or breaking change has nothing to release', () => {
  const messages = ['docs: explain the BREAKING CHANGE: footer', 'chore(deps): y', 'feature: z'];
  expect(after('1.46.7', messages)).toBeNull();
  expect(after('1.46.7', [])).toBeNull();
  expect(isReleasable(messages)).toBe(false);
  expect(isReleasable([...messages, 'fix: a'])).toBe(true);
});

test('with no earlier Release, the version in package.json is the next one', () => {
  expect(nextVersion({ packageVersion: '1.46.7', messages: ['feat: a', 'fix!: b'] })).toBe(
    '1.46.7',
  );
});

test("a Pre-release is the next Release's number with its date and run after it", () => {
  const next = { packageVersion: '1.46.7', messages: ['feat: a'], pre: '20270115.12' };
  expect(nextVersion(next)).toBe('1.46.7-pre.20270115.12');
  expect(nextVersion({ ...next, lastRelease: '1.46.7' })).toBe('1.47.0-pre.20270115.12');
  expect(nextVersion({ ...next, lastRelease: '1.46.7', messages: ['docs: a'] })).toBeNull();
  for (const pre of ['', '20270115', '2027-01-15.12'])
    expect(() => nextVersion({ ...next, pre })).toThrow('not a date and run number');
});

test('a version given by hand replaces the worked-out one', () => {
  const next = { lastRelease: '1.46.7', packageVersion: '1.46.7', messages: ['docs: a'] };
  expect(nextVersion({ ...next, byHand: '2.0.0' })).toBe('2.0.0');
  expect(nextVersion({ ...next, byHand: '2.0.0', pre: '20270115.12' })).toBe(
    '2.0.0-pre.20270115.12',
  );
  expect(nextVersion({ ...next, lastRelease: undefined, byHand: '1.0.0' })).toBe('1.0.0');
  for (const byHand of ['v2.0.0', '2.0', '2.0.0-pre.20270115.12'])
    expect(() => nextVersion({ ...next, byHand })).toThrow('not a plain version number');
  for (const byHand of ['1.46.7', '1.9.0'])
    expect(() => nextVersion({ ...next, byHand })).toThrow(
      'not higher than the last Release, 1.46.7',
    );
});

test('the last Release is the highest plain number among the tags', () => {
  const tags = ['1.9.0', '1.47.0', '1.46.7', '1.48.0-pre.20270122.3', 'v2.0.0', 'spike'];
  expect(lastRelease(tags)).toBe('1.47.0');
  expect(lastRelease(['1.47.0-pre.20270115.12'])).toBeUndefined();
});
