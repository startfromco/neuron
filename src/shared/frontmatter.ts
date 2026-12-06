/**
 * Frontmatter (spec section 5): reads Properties and edits the lines Neuron owns (`created`, `tags`,
 * `favourite`, `trashed`) one line at a time. Every other byte of the block is kept as written.
 * shortcut: assumes `\n` line ends, as CodeMirror hands them over; main-process callers (Trash) with CRLF files need them kept.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** A moment as `created` and `trashed` hold it: local date, time and offset (spec section 5). */
export function stamp(d: Date) {
  const offset = -d.getTimezoneOffset();
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${zone}`;
}

/** Where the body starts: just past the closing `---` line, or -1 when the Note has no block. */
export function frontmatterEnd(text: string): number {
  if (!text.startsWith('---\n')) return -1;
  const close = /\n---[ \t]*(\n|$)/.exec(text.slice(3));
  return close ? 3 + close.index + close[0].length : -1;
}

/** The block as lines, from the opening `---` to the closing one, and a way to put it back. */
function block(text: string) {
  const end = frontmatterEnd(text);
  if (end < 0) return undefined;
  const head = text.slice(0, end);
  const nl = head.endsWith('\n') ? '\n' : '';
  const lines = (nl ? head.slice(0, -1) : head).split('\n');
  const join = (next: string[]) =>
    // A block left with nothing inside is dropped, so untagging leaves no empty block behind.
    next.length === 2 ? text.slice(end) : next.join('\n') + nl + text.slice(end);
  return { lines, join };
}

/** The Property `key`: its line, and the end of the indented or `- ` lines under it. */
function span(lines: string[], key: string) {
  const at = lines.findIndex((l, i) => i > 0 && i < lines.length - 1 && keyLine(key).test(l));
  if (at < 0) return undefined;
  let end = at + 1;
  while (end < lines.length - 1 && /^([ \t]|-([ \t]|$))/.test(lines[end]!)) end++;
  return { at, end };
}

const keyLine = (key: string) => new RegExp(`^(${key}[ \\t]*:[ \\t]*)(.*)$`);
const comment = /[ \t]+#.*$/;
const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2');
const valueOf = (line: string, key: string) => keyLine(key).exec(line)![2]!.replace(comment, '');

/** A Property's value as written, unquoted; undefined when it is missing. */
export function property(text: string, key: string): string | undefined {
  const b = block(text);
  const s = b && span(b.lines, key);
  return s && unquote(valueOf(b.lines[s.at]!, key));
}

/** Sets an owned one-line Property, changing only its value, or adding it at the end of the block. */
export function setProperty(text: string, key: string, value: string): string {
  const b = block(text);
  if (!b) return `---\n${key}: ${value}\n---\n${text}`;
  const lines = [...b.lines];
  const s = span(lines, key);
  if (!s) lines.splice(lines.length - 1, 0, `${key}: ${value}`);
  else lines.splice(s.at, s.end - s.at, lines[s.at]!.replace(keyLine(key), `$1${value}`));
  return b.join(lines);
}

/** Removes a Property's lines. */
export function removeProperty(text: string, key: string): string {
  const b = block(text);
  const s = b && span(b.lines, key);
  if (!b || !s) return text;
  return b.join(b.lines.toSpliced(s.at, s.end - s.at));
}

const item = /^([ \t]*-[ \t]*)(.*)$/;

/** The `tags` Property, from a block list, an inline list or a single string. */
export function tags(text: string): string[] {
  const b = block(text);
  const s = b && span(b.lines, 'tags');
  if (!s) return [];
  const value = valueOf(b.lines[s.at]!, 'tags').trim();
  if (value.startsWith('[')) return inlineList(value);
  if (value) return [unquote(value)];
  return b.lines
    .slice(s.at + 1, s.end)
    .map((l) => item.exec(l))
    .filter((m) => m !== null)
    .map((m) => unquote(m[2]!.replace(comment, '')))
    .filter(Boolean);
}

const inlineList = (value: string) =>
  value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map(unquote)
    .filter(Boolean);

/** Rewrites the `tags:` line's value as an inline list, keeping its spacing and comment. */
function rewriteInline(text: string, next: string[]) {
  const b = block(text)!;
  const s = span(b.lines, 'tags')!;
  const line = b.lines[s.at]!;
  const note = comment.exec(keyLine('tags').exec(line)![2]!)?.[0] ?? '';
  const lines = b.lines.toSpliced(
    s.at,
    1,
    line.replace(keyLine('tags'), `$1[${next.join(', ')}]${note}`),
  );
  return b.join(lines);
}

/** Adds a Tag, keeping the list's shape; a Note with no `tags` gets a block list. */
export function addTag(text: string, tag: string): string {
  const now = tags(text);
  if (now.includes(tag)) return text;
  const b = block(text);
  if (!b) return `---\ntags:\n  - ${tag}\n---\n${text}`;
  const s = span(b.lines, 'tags');
  if (!s) return b.join(b.lines.toSpliced(b.lines.length - 1, 0, 'tags:', `  - ${tag}`));
  if (valueOf(b.lines[s.at]!, 'tags').trim()) return rewriteInline(text, [...now, tag]);
  const last = s.end > s.at + 1 ? item.exec(b.lines[s.end - 1]!)?.[1] : undefined;
  return b.join(b.lines.toSpliced(s.end, 0, `${last ?? '  - '}${tag}`));
}

/** Removes a Tag; the `tags` Property goes when its last Tag does. */
export function removeTag(text: string, tag: string): string {
  const now = tags(text);
  if (!now.includes(tag)) return text;
  if (now.length === 1) return removeProperty(text, 'tags');
  const b = block(text)!;
  const s = span(b.lines, 'tags')!;
  if (valueOf(b.lines[s.at]!, 'tags').trim())
    return rewriteInline(
      text,
      now.filter((t) => t !== tag),
    );
  const at = b.lines.findIndex(
    (l, i) =>
      i > s.at && i < s.end && unquote(item.exec(l)?.[2]?.replace(comment, '') ?? '') === tag,
  );
  return b.join(b.lines.toSpliced(at, 1));
}

/** Whether the Note is a Favourite: `favourite: true`. */
export const isFavourite = (text: string) => property(text, 'favourite') === 'true';

/** Favourites or unfavourites: writes `favourite: true`, or removes the line. */
export const toggleFavourite = (text: string) =>
  isFavourite(text) ? removeProperty(text, 'favourite') : setProperty(text, 'favourite', 'true');
