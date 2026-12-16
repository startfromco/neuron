/**
 * Frontmatter (spec section 5): reads Properties and edits the lines Neuron owns (`created`, `tags`,
 * `bookmark`, `trashed`) one line at a time. Every other byte of the block is kept as written.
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
const valueOf = (line: string, key: string) => keyLine(key).exec(line)![2]!.replace(comment, '');

/** A Property's value as written, unquoted; undefined when it is missing. */
export function property(text: string, key: string): string | undefined {
  const b = block(text);
  const s = b && span(b.lines, key);
  return s && scalar(valueOf(b.lines[s.at]!, key));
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

/** Removes a Property's lines, every time the key is written, so none is left to read. */
export function removeProperty(text: string, key: string): string {
  const b = block(text);
  if (!b) return text;
  let lines = b.lines;
  for (let s = span(lines, key); s; s = span(lines, key))
    lines = lines.toSpliced(s.at, s.end - s.at);
  return lines === b.lines ? text : b.join(lines);
}

const item = /^([ \t]*-[ \t]*)(.*)$/;

/** A YAML scalar as written: a quoted one unquoted and unescaped, a plain one trimmed. */
function scalar(raw: string) {
  const s = raw.trim();
  if (/^"[^]*"$/.test(s)) {
    try {
      return JSON.parse(s) as string;
    } catch {
      return s.slice(1, -1);
    }
  }
  return /^'[^]*'$/.test(s) ? s.slice(1, -1).replaceAll("''", "'") : s;
}

/** A Tag as an inline or block list item: quoted when YAML would read it as something else. */
const written = (tag: string) =>
  /[,[\]{}#"':]|^[\s\-?!&*|>%@`]|\s$/.test(tag) ? JSON.stringify(tag) : tag;

/**
 * The `tags` line's value as items, each as written and as read, plus what follows them (the `]`
 * of an inline list is dropped, a comment kept). Commas, `]` and `#` inside quotes belong to the item.
 */
function inlineOf(line: string) {
  const value = keyLine('tags').exec(line)![2]!;
  const items: { raw: string; tag: string }[] = [];
  const push = (raw: string) => raw.trim() && items.push({ raw: raw.trim(), tag: scalar(raw) });
  if (!value.trimStart().startsWith('[')) {
    push(value.replace(comment, '')); // a single string
    return { items, rest: comment.exec(value)?.[0] ?? '' };
  }
  let i = value.indexOf('[') + 1;
  let start = i;
  for (; i < value.length && value[i] !== ']'; i++) {
    const quote = value[i];
    if (quote === '"' || quote === "'") {
      // To the closing quote; a `''` inside single quotes reopens at once, so it reads through.
      for (i++; i < value.length && value[i] !== quote; i++)
        if (quote === '"' && value[i] === '\\') i++;
    } else if (quote === ',') {
      push(value.slice(start, i));
      start = i + 1;
    }
  }
  push(value.slice(start, i));
  return { items, rest: value.slice(i + 1) };
}

/** The `tags` Property, from a block list, an inline list or a single string. */
export function tags(text: string): string[] {
  const b = block(text);
  const s = b && span(b.lines, 'tags');
  if (!s) return [];
  if (valueOf(b.lines[s.at]!, 'tags').trim())
    return inlineOf(b.lines[s.at]!)
      .items.map((i) => i.tag)
      .filter(Boolean);
  return b.lines
    .slice(s.at + 1, s.end)
    .map((l) => item.exec(l))
    .filter((m) => m !== null)
    .map((m) => scalar(m[2]!.replace(comment, '')))
    .filter(Boolean);
}

/** Rewrites the `tags:` line's value as an inline list of `next`, items as written, keeping its spacing and comment. */
function rewriteInline(text: string, next: (items: { raw: string; tag: string }[]) => string[]) {
  const b = block(text)!;
  const s = span(b.lines, 'tags')!;
  const line = b.lines[s.at]!;
  const { items, rest } = inlineOf(line);
  const lines = b.lines.toSpliced(
    s.at,
    1,
    `${keyLine('tags').exec(line)![1]}[${next(items).join(', ')}]${rest}`,
  );
  return b.join(lines);
}

/** Adds a Tag, keeping the list's shape; a Note with no `tags` gets a block list. */
export function addTag(text: string, tag: string): string {
  const now = tags(text);
  if (now.includes(tag)) return text;
  const b = block(text);
  if (!b) return `---\ntags:\n  - ${written(tag)}\n---\n${text}`;
  const s = span(b.lines, 'tags');
  if (!s) return b.join(b.lines.toSpliced(b.lines.length - 1, 0, 'tags:', `  - ${written(tag)}`));
  if (valueOf(b.lines[s.at]!, 'tags').trim())
    return rewriteInline(text, (items) => [...items.map((i) => i.raw), written(tag)]);
  const last = s.end > s.at + 1 ? item.exec(b.lines[s.end - 1]!)?.[1] : undefined;
  return b.join(b.lines.toSpliced(s.end, 0, `${last ?? '  - '}${written(tag)}`));
}

/** Removes a Tag; the `tags` Property goes when its last Tag does. */
export function removeTag(text: string, tag: string): string {
  const now = tags(text);
  if (!now.includes(tag)) return text;
  if (now.length === 1) return removeProperty(text, 'tags');
  const b = block(text)!;
  const s = span(b.lines, 'tags')!;
  if (valueOf(b.lines[s.at]!, 'tags').trim())
    return rewriteInline(text, (items) => items.filter((i) => i.tag !== tag).map((i) => i.raw));
  const at = b.lines.findIndex(
    (l, i) =>
      i > s.at && i < s.end && scalar(item.exec(l)?.[2]?.replace(comment, '') ?? '') === tag,
  );
  return b.join(b.lines.toSpliced(at, 1));
}

/** Whether the Note is a Bookmark: `bookmark: true`, and no other line (docs/adr/0006). */
export const isBookmarked = (text: string) => property(text, 'bookmark') === 'true';

/** Bookmarks the Note or removes its Bookmark: writes `bookmark: true`, or removes the line. */
export const toggleBookmark = (text: string) =>
  isBookmarked(text) ? removeProperty(text, 'bookmark') : setProperty(text, 'bookmark', 'true');
