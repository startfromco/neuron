import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// The one list row, as DESIGN.md draws it in every list.
const source = readFileSync(join(import.meta.dirname, 'item.tsx'), 'utf8');

test('a row is 30px tall with 10px padding and 6px corners', () => {
  expect(source).toMatch(/\bh-7\.5\b/);
  expect(source).toMatch(/\bpx-2\.5\b/);
  expect(source).toMatch(/\brounded-row\b/);
});

test('a selected row is on highlight, and on code paper once its list loses focus', () => {
  expect(source).toMatch(/aria-selected:bg-highlight/);
  expect(source).toMatch(/aria-selected:group-not-focus-within\/list:bg-code-paper/);
});

test('no motion, no second focus ring, no hue', () => {
  expect(source).not.toMatch(/animate-|transition|duration-|\bring-|fade-|zoom-|slide-/);
  expect(source).not.toMatch(/primary|destructive/);
});
