import { expect, test } from 'vitest';
import { compareVersions, isPreRelease, isRelease } from './version.ts';

test('versions sort oldest first, a Release after its own Pre-releases', () => {
  const sorted = [
    '1.9.0',
    '1.46.7',
    '1.47.0-pre.20270115.9',
    '1.47.0-pre.20270115.12',
    '1.47.0-pre.20270122.3',
    '1.47.0',
    '1.48.0-pre.20270129.1',
    '2.0.0',
  ];
  expect([...sorted].reverse().sort(compareVersions)).toEqual(sorted);
  expect(compareVersions('1.47.0', '1.47.0')).toBe(0);
});

test('a Release and a Pre-release are told apart, and other text is neither', () => {
  expect([isRelease('1.47.0'), isPreRelease('1.47.0')]).toEqual([true, false]);
  const pre = '1.47.0-pre.20270115.12';
  expect([isRelease(pre), isPreRelease(pre)]).toEqual([false, true]);
  for (const odd of ['v1.47.0', '1.47', '1.47.0-beta.1', '1.47.0-pre.1', 'nightly', ''])
    expect([isRelease(odd), isPreRelease(odd)]).toEqual([false, false]);
  expect(() => compareVersions('1.47.0', 'nightly')).toThrow('nightly');
});
