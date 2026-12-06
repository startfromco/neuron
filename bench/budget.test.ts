import { expect, test } from 'vitest';
import { verdict } from './budget';

test('a check passes up to 20% over budget and fails beyond it', () => {
  expect(verdict(500, 800)).toBe('pass');
  expect(verdict(960, 800)).toBe('pass');
  expect(verdict(961, 800)).toBe('FAIL');
});
