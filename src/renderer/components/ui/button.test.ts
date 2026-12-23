import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Read as source: vitest has no `@/` alias, so the component itself can't be imported here.
const source = readFileSync(join(import.meta.dirname, 'button.tsx'), 'utf8');

test('plain stays a word: no fill, no edge', () => {
  expect(source).toContain('border-none bg-transparent');
  expect(source).toContain("defaultVariants: { size: 'default', variant: 'plain' }");
});

test('filled is the accent on paper and bordered has the edge of a field: ink and graphite in every Theme of greys', () => {
  expect(source).toMatch(/filled: '[^']*bg-lit[^']*text-paper/);
  expect(source).toMatch(/bordered:\s*'[^']*border-field/);
  expect(source).not.toMatch(/animate-|transition|duration-|primary|destructive/);
});
