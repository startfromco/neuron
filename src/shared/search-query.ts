/** A Tag's name after `#` (spec section 6): letters, digits, `_`, `/` and `-`, not only digits. */
export const TAG = /^[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*/u;

/** The Notebook's Tags (lower-cased) that start with what was typed and are not on the Note yet. */
export function tagSuggestions(typed: string, onNote: string[], notebook: string[]): string[] {
  const start = typed.trim().replace(/^#/, '').toLowerCase();
  const has = new Set(onNote.map((t) => t.toLowerCase()));
  return notebook.filter((t) => t.startsWith(start) && !has.has(t));
}

const isTag = (word: string) =>
  word.startsWith('#') && TAG.exec(word.slice(1))?.[0] === word.slice(1);

/** Each quoted phrase or word typed, in order; `#tag` words are left to `tagFilters`. */
function terms(text: string) {
  return [...text.matchAll(/"([^"]*)("?)|(\S+)/g)]
    .filter(([, , , word]) => word === undefined || !isTag(word))
    .map(([, phrase, closed, word]) => ({
      text: word ?? phrase!,
      finished: word === undefined && closed === '"',
    }))
    .filter((term) => /[\p{L}\p{N}]/u.test(term.text));
}

/**
 * What the user typed in Search, as FTS5 phrases that must all match (spec section 11).
 * Each word or quoted phrase becomes one FTS5 string, so no punctuation is read as FTS5 syntax.
 * The last one matches as a beginning, unless it is a finished quoted phrase. Empty when nothing can match.
 */
export function matchQuery(text: string): string[] {
  const all = terms(text);
  return all.map((term, i) => {
    const quoted = `"${term.text.replaceAll('"', '""')}"`;
    return i === all.length - 1 && !term.finished ? `${quoted}*` : quoted;
  });
}

/** The `#tag` words typed in Search, lowercased and once each: a Note must have every one. */
export const tagFilters = (text: string) => [
  ...new Set(
    [...text.matchAll(/"[^"]*"?|(\S+)/g)]
      .map(([, word]) => word)
      .filter((word) => word !== undefined && isTag(word))
      .map((word) => word!.slice(1).toLowerCase()),
  ),
];

/** The `#tag`s typed in a Note's body, lowercased: `#` after a space or at a line start. */
export const tagsIn = (body: string) =>
  [...body.matchAll(/(?<!\S)#([\p{L}\p{N}_/-]+)/gu)]
    .map(([, name]) => TAG.exec(name!)?.[0])
    .filter((name) => name !== undefined)
    .map((name) => name.toLowerCase());

/** What carries into Search in Note when a result opens: the first word or phrase typed, without quotes. */
export const findQuery = (text: string) => terms(text)[0]?.text ?? '';
