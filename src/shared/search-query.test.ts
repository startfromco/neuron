import { expect, test } from 'vitest';
import { findQuery, matchQuery, tagFilters, tagsIn, tagSuggestions } from './search-query';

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
  expect(matchQuery('NOT a* (b) #1 c:d')).toEqual(['"NOT"', '"a*"', '"(b)"', '"#1"', '"c:d"*']);
});

test('#tag anywhere is a filter, not a word to match; Tags ignore case; two Tags mean both', () => {
  expect(matchQuery('#work plan #Home')).toEqual(['"plan"*']);
  expect(tagFilters('#work plan #Home #work')).toEqual(['work', 'home']);
  expect(tagFilters('#work/hiring "#quoted" a#b #2026')).toEqual(['work/hiring']);
  expect(matchQuery('#work')).toEqual([]);
});

test('Tags typed in the body: after a space or line start, not only digits', () => {
  expect(tagsIn('# Heading\n#work and #Home/Office, not a#b or #2026.\n- #todo')).toEqual([
    'work',
    'home/office',
    'todo',
  ]);
});

test('what carries into Search in Note: the first word or phrase, without quotes or Tags', () => {
  expect(findQuery('#work "river window" plan')).toEqual('river window');
  expect(findQuery('proj garden')).toEqual('proj');
  expect(findQuery('#work')).toEqual('');
});

test('suggests the Notebook’s Tags that start with what was typed and are not on the Note', () => {
  expect(tagSuggestions('ne', ['news'], ['neuron', 'news', 'idea'])).toEqual(['neuron']);
  expect(tagSuggestions('#NE', ['News'], ['neuron', 'news'])).toEqual(['neuron']);
});
