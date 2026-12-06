import { expect, test } from 'vitest';
import { matchQuery } from './search-query';

test('every word must match, and the last matches as a beginning', () => {
  expect(matchQuery('garden proj')).toEqual(['"garden"', '"proj"*']);
});

test('quotes match an exact phrase, and an unfinished one matches its last word as a beginning', () => {
  expect(matchQuery('"river window" plan')).toEqual(['"river window"', '"plan"*']);
  expect(matchQuery('plan "river win')).toEqual(['"plan"', '"river win"*']);
});

test('a finished phrase at the end is not a beginning', () => {
  expect(matchQuery('plan "river"')).toEqual(['"plan"', '"river"']);
});

test('an empty query, or one with no letters or digits, matches nothing', () => {
  expect(matchQuery('')).toEqual([]);
  expect(matchQuery('  - "" ')).toEqual([]);
});

test('punctuation never reaches FTS5 as syntax', () => {
  expect(matchQuery('NOT a* (b) #work c:d')).toEqual([
    '"NOT"',
    '"a*"',
    '"(b)"',
    '"#work"',
    '"c:d"*',
  ]);
});
