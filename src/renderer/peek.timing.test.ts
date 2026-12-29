import { expect, test } from 'vitest';
import { fastest } from '../shared/fastest';
import { resolverOf } from '../shared/resolver';
import { peekState } from './peek';
import { findIn } from './searchInNote';

const context = { path: 'Projects/Plan.md', resolver: resolverOf(['Projects/Plan.md']) };

test('a 1 MB Note shows with every match tinted inside the 50 ms budget', () => {
  const para = 'A plan with **bold**, a [[Link]] and a #tag in a paragraph.\n\n';
  const doc = para.repeat(Math.ceil(1_000_000 / para.length));
  let s = peekState(doc, 'plan', context); // warm up
  const took = fastest(50, () => {
    s = peekState(doc, 'plan', context);
  });
  expect(took).toBeLessThan(50);
  expect(findIn(s)!.matches.length).toBe(Math.ceil(1_000_000 / para.length));
});
