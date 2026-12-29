import { describe, expect, test } from 'vitest';
import { detailsSegments } from './detailsLinks';

describe('detailsSegments', () => {
  test('empty and plain text without web addresses', () => {
    expect(detailsSegments('')).toEqual([]);
    expect(detailsSegments('Photos are in the drawer')).toEqual([
      { text: 'Photos are in the drawer' },
    ]);
  });

  test('bare http, https and mailto addresses with sentence punctuation stripped', () => {
    expect(
      detailsSegments(
        'See https://example.com/page. Or (http://example.com/a), mailto:me@example.com!',
      ),
    ).toEqual([
      { text: 'See ' },
      { text: 'https://example.com/page', url: 'https://example.com/page' },
      { text: '. Or (' },
      { text: 'http://example.com/a', url: 'http://example.com/a' },
      { text: '), ' },
      { text: 'mailto:me@example.com', url: 'mailto:me@example.com' },
      { text: '!' },
    ]);
  });

  test('closing punctuation, quotes, semicolons and unbalanced brackets are stripped while balanced ones stay', () => {
    expect(detailsSegments('"(https://example.com/a)"')).toEqual([
      { text: '"(' },
      { text: 'https://example.com/a', url: 'https://example.com/a' },
      { text: ')"' },
    ]);
    expect(detailsSegments('[(see https://example.com/a.)]')).toEqual([
      { text: '[(see ' },
      { text: 'https://example.com/a', url: 'https://example.com/a' },
      { text: '.)]' },
    ]);
    expect(detailsSegments('(https://example.com/a);')).toEqual([
      { text: '(' },
      { text: 'https://example.com/a', url: 'https://example.com/a' },
      { text: ');' },
    ]);
    expect(detailsSegments('https://en.wikipedia.org/wiki/Foo_(bar).')).toEqual([
      {
        text: 'https://en.wikipedia.org/wiki/Foo_(bar)',
        url: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      },
      { text: '.' },
    ]);
    expect(detailsSegments('(https://en.wikipedia.org/wiki/Foo_(bar))')).toEqual([
      { text: '(' },
      {
        text: 'https://en.wikipedia.org/wiki/Foo_(bar)',
        url: 'https://en.wikipedia.org/wiki/Foo_(bar)',
      },
      { text: ')' },
    ]);
    expect(detailsSegments('[https://example.com/a[1]]')).toEqual([
      { text: '[' },
      { text: 'https://example.com/a[1]', url: 'https://example.com/a[1]' },
      { text: ']' },
    ]);
    expect(detailsSegments('"https://example.com/a","https://example.com/b"')).toEqual([
      { text: '"' },
      { text: 'https://example.com/a', url: 'https://example.com/a' },
      { text: '","' },
      { text: 'https://example.com/b', url: 'https://example.com/b' },
      { text: '"' },
    ]);
  });

  test('bare http(s) addresses require a dot in the host name; <url> does not', () => {
    expect(detailsSegments('Dev at https://localhost:3000 or http://intranet/docs')).toEqual([
      { text: 'Dev at https://localhost:3000 or http://intranet/docs' },
    ]);
    expect(detailsSegments('Dev at <https://localhost:3000> and <http://intranet/docs>')).toEqual([
      { text: 'Dev at ' },
      { text: 'https://localhost:3000', url: 'https://localhost:3000' },
      { text: ' and ' },
      { text: 'http://intranet/docs', url: 'http://intranet/docs' },
    ]);
    expect(detailsSegments('Loopback https://127.0.0.1:8080/health')).toEqual([
      { text: 'Loopback ' },
      { text: 'https://127.0.0.1:8080/health', url: 'https://127.0.0.1:8080/health' },
    ]);
  });

  test('angle-bracketed addresses display without angle brackets and keep trailing punctuation inside', () => {
    expect(detailsSegments('<https://example.com/a;> and <mailto:me@example.com>')).toEqual([
      { text: 'https://example.com/a;', url: 'https://example.com/a;' },
      { text: ' and ' },
      { text: 'mailto:me@example.com', url: 'mailto:me@example.com' },
    ]);
  });

  test('markdown links display label, open url, keep balanced parens, and own any URL inside label', () => {
    expect(
      detailsSegments('Read [the docs](https://example.com/docs) or [mail](mailto:hi@example.com)'),
    ).toEqual([
      { text: 'Read ' },
      { text: 'the docs', url: 'https://example.com/docs' },
      { text: ' or ' },
      { text: 'mail', url: 'mailto:hi@example.com' },
    ]);
    expect(detailsSegments('[Wikipedia](https://en.wikipedia.org/wiki/Foo_(bar)) is good')).toEqual(
      [{ text: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Foo_(bar)' }, { text: ' is good' }],
    );
    expect(detailsSegments('[see https://in.example.com](https://out.example.com)')).toEqual([
      { text: 'see https://in.example.com', url: 'https://out.example.com' },
    ]);
    expect(detailsSegments('[see [1]](https://example.com/ref)')).toEqual([
      { text: 'see [1]', url: 'https://example.com/ref' },
    ]);
    expect(detailsSegments('[note [more](https://example.com)]')).toEqual([
      { text: '[note ' },
      { text: 'more', url: 'https://example.com' },
      { text: ']' },
    ]);
  });

  test('unsafe schemes and non-addresses remain plain text', () => {
    const plain = [
      'www.example.com',
      'me@example.com',
      'ftp://example.com/a',
      'javascript:alert(1)',
      'file:///etc/passwd',
      '[x](javascript:alert(1))',
      '[y](file:///etc/passwd)',
      '[z](ftp://example.com/a)',
      '[see https://in.example.com](javascript:alert(1))',
      '[see https://in.example.com](Plan.md)',
      '<javascript:alert(1)>',
      '<file:///etc/passwd>',
      '<ftp://example.com/a>',
      '<me@example.com>',
      '<mailto:>',
      'mailto:',
      'foohttps://example.com',
    ];
    for (const text of plain) expect(detailsSegments(text)).toEqual([{ text }]);
  });

  test('multiline Details preserve line breaks and find links on every line', () => {
    const text =
      'Line 1: https://one.example.com\nLine 2: [two](https://two.example.com)\n<https://localhost:3000>';
    expect(detailsSegments(text)).toEqual([
      { text: 'Line 1: ' },
      { text: 'https://one.example.com', url: 'https://one.example.com' },
      { text: '\nLine 2: ' },
      { text: 'two', url: 'https://two.example.com' },
      { text: '\n' },
      { text: 'https://localhost:3000', url: 'https://localhost:3000' },
    ]);
  });
});
