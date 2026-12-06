import { expect, test } from 'vitest';
import { pastedName } from './attachments';

test('a pasted image is named Pasted image <yyyymmddhhmmss>, in local time', () => {
  expect(pastedName(new Date(2026, 11, 6, 14, 30, 15), 'png')).toBe(
    'Pasted image 20261206143015.png',
  );
  expect(pastedName(new Date(2026, 0, 2, 3, 4, 5), 'jpeg')).toBe(
    'Pasted image 20260102030405.jpeg',
  );
});
