/**
 * Web addresses in a Task's Details (spec section 6 and section 27): splits plain text into
 * ordered text and link segments without changing what the Todo file holds.
 */
import { webAddress, withoutClosing } from './links';

/** One run of a Task's Details: plain text, or a web address (`http:`, `https:`, `mailto:`) to open. */
export type DetailsSegment = { text: string; url?: string };

type Match = { end: number; segment: DetailsSegment };

const hasMailAddress = (url: string) => {
  const parsed = new URL(url);
  return parsed.protocol !== 'mailto:' || parsed.pathname.length > 0;
};

/** `[label](url)` starting at `from`, on one line. A URL inside `label` belongs to that link. */
function tryMarkdownLink(text: string, from: number): Match | null {
  let depth = 1;
  let close = from + 1;
  while (close < text.length && depth > 0) {
    const ch = text[close];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '[') depth++;
    else if (ch === ']') depth--;
    if (depth > 0) close++;
  }
  if (depth !== 0 || text[close + 1] !== '(') return null;
  const label = text.slice(from + 1, close);
  if (!label) return null;

  let urlEnd = close + 2;
  let parens = 0;
  while (urlEnd < text.length) {
    const ch = text[urlEnd]!;
    if (/\s/.test(ch)) return null;
    if (ch === '(') parens++;
    else if (ch === ')') {
      if (parens === 0) break;
      parens--;
    }
    urlEnd++;
  }
  if (urlEnd >= text.length || text[urlEnd] !== ')') return null;

  const rawUrl = text.slice(close + 2, urlEnd);
  const url = webAddress(rawUrl);
  if (url && hasMailAddress(url)) return { end: urlEnd + 1, segment: { text: label, url } };
  // A non-web target stays plain text, and any address inside its label stays with it rather than leaking out.
  return { end: urlEnd + 1, segment: { text: text.slice(from, urlEnd + 1) } };
}

/** `<url>` starting at `from`, shown without its angle brackets. Allows hosts without a dot, such as localhost. */
function tryAngleLink(text: string, from: number): Match | null {
  let end = from + 1;
  while (end < text.length) {
    const ch = text[end]!;
    if (ch === '>') break;
    if (ch === '<' || /\s/.test(ch)) return null;
    end++;
  }
  if (end >= text.length || text[end] !== '>') return null;
  const inner = text.slice(from + 1, end);
  const url = webAddress(inner);
  if (!url || !hasMailAddress(url)) return null;
  return { end: end + 1, segment: { text: inner, url } };
}

const BARE_SCHEME = /^(?:https?:\/\/|mailto:)/i;
const BARE_MAIL = /^[^\s@]+@[^\s@.]+\.[^\s@]+$/;

/** A bare `http://`, `https://` or `mailto:` address starting at `from`, stripped of closing punctuation. */
function tryBareLink(text: string, from: number): Match | null {
  const scheme = BARE_SCHEME.exec(text.slice(from))?.[0];
  if (!scheme) return null;
  let end = from + scheme.length;
  while (end < text.length && !/[\s<>"]/.test(text[end]!)) end++;
  const candidate = withoutClosing(text.slice(from, end));
  const url = webAddress(candidate);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.protocol === 'mailto:') {
    if (!BARE_MAIL.test(parsed.pathname)) return null;
  } else {
    const host = parsed.hostname;
    if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) return null;
  }
  return { end: from + candidate.length, segment: { text: candidate, url } };
}

/**
 * Splits `text` into plain-text and web-address segments, matching Note web addresses (spec section 6):
 * `[label](url)`, `<url>`, and bare `http://`, `https://` (with a dot in the host) and `mailto:` addresses.
 */
export function detailsSegments(text: string): DetailsSegment[] {
  if (!text) return [];
  const out: DetailsSegment[] = [];
  let plain = 0;
  const flush = (to: number) => {
    if (to > plain) out.push({ text: text.slice(plain, to) });
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    let match: Match | null = null;
    if (ch === '[') match = tryMarkdownLink(text, i);
    else if (ch === '<') match = tryAngleLink(text, i);
    else if (
      (ch === 'h' || ch === 'H' || ch === 'm' || ch === 'M') &&
      (i === 0 || !/[a-zA-Z0-9]/.test(text[i - 1]!))
    )
      match = tryBareLink(text, i);

    if (match) {
      if (match.segment.url) {
        flush(i);
        out.push(match.segment);
        plain = match.end;
      }
      i = match.end;
    } else {
      i++;
    }
  }
  flush(text.length);
  return out;
}
