import { webAddress } from '../shared/links';
import { addressOf, ownAddress } from './links';
import { noteParser } from './livePreview';

/** One run of a Task's Details: plain text, or a web address to open with the words that show it. */
export type DetailsSegment = { text: string; url?: string };

/**
 * A Task's Details (spec section 27) as plain text and web addresses, in order. They are found by
 * the parser a Note is read with, so the same ones open in both; all else stays as typed.
 */
export function detailsSegments(text: string): DetailsSegment[] {
  const segments: DetailsSegment[] = [];
  let done = 0;
  const add = (from: number, to: number, words: string, url: string) => {
    if (from > done) segments.push({ text: text.slice(done, from) });
    segments.push({ text: words, url });
    done = to;
  };
  noteParser.parse(text).iterate({
    enter({ name, node, from, to }) {
      if (name === 'Link') {
        const address = addressOf(node);
        const url = address && webAddress(text.slice(address.from, address.to));
        const [open, close] = node.getChildren('LinkMark');
        const words = open && close ? text.slice(open.to, close.from) : '';
        if (url && words) add(from, to, words, url);
      } else if (name === 'URL') {
        const own = ownAddress(text.slice(from, to), node);
        if (!own) return;
        const around = node.parent?.name === 'Autolink' ? node.parent : { from, to: own.to };
        add(around.from, around.to, own.address, own.address);
      }
    },
  });
  if (done < text.length) segments.push({ text: text.slice(done) });
  return segments;
}
