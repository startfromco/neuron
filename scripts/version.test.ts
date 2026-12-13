import { expect, test } from 'vitest';
import { nextVersion } from './version';

test('every commit bumps in turn, oldest first', () => {
  expect(nextVersion('0.1.0', ['docs: x', 'fix(editor): y'])).toBe('0.1.1');
  expect(nextVersion('0.1.3', ['fix: a', 'feat(search): b', 'fix: c', 'perf: d'])).toBe('0.2.2');
  expect(nextVersion('0.1.0', ['feat: a', 'feat: b', 'feat: c'])).toBe('0.4.0');
  expect(nextVersion('0.2.1', ['feat: a', 'refactor(main)!: drop old api', 'fix: b'])).toBe(
    '1.0.1',
  );
  expect(nextVersion('1.2.3', ['feat: z\n\nBREAKING CHANGE: settings moved'])).toBe('2.0.0');
});

test('commits that are not releasable keep the version', () => {
  expect(nextVersion('0.1.0', ['docs: x', 'chore(deps): y', 'test: z'])).toBe('0.1.0');
  expect(nextVersion('0.1.0', [])).toBe('0.1.0');
});

test('a breaking change mentioned in passing is not one', () => {
  expect(nextVersion('0.1.0', ['docs: explain the BREAKING CHANGE: footer'])).toBe('0.1.0');
});

test('refuses a version that is not plain numbers', () => {
  expect(() => nextVersion('v1.0.0', [])).toThrow('not a plain version number');
});
