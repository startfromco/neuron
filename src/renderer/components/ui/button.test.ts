import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Read as source: vitest has no `@/` alias, so the component itself can't be imported here.
const source = readFileSync(join(import.meta.dirname, 'button.tsx'), 'utf8');

test('plain stays a word: no fill, no edge', () => {
  expect(source).toContain('border-none bg-transparent');
  expect(source).toContain("defaultVariants: { size: 'default', variant: 'plain' }");
});

test('filled is ink on paper and bordered has a graphite edge, both greys only', () => {
  expect(source).toMatch(/filled: '[^']*bg-ink[^']*text-paper/);
  expect(source).toMatch(/bordered:\s*'[^']*border-graphite/);
  expect(source).not.toMatch(/animate-|transition|duration-|primary|destructive/);
});
