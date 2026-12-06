/**
 * What the user typed in Search, as FTS5 phrases that must all match (spec section 11).
 * Each word or quoted phrase becomes one FTS5 string, so no punctuation is read as FTS5 syntax.
 * The last one matches as a beginning, unless it is a finished quoted phrase. Empty when nothing can match.
 */
export function matchQuery(text: string): string[] {
  const terms = [...text.matchAll(/"([^"]*)("?)|(\S+)/g)]
    .map(([, phrase, closed, word]) => ({
      text: word ?? phrase!,
      finished: word === undefined && closed === '"',
    }))
    .filter((term) => /[\p{L}\p{N}]/u.test(term.text));
  return terms.map((term, i) => {
    const quoted = `"${term.text.replaceAll('"', '""')}"`;
    return i === terms.length - 1 && !term.finished ? `${quoted}*` : quoted;
  });
}
