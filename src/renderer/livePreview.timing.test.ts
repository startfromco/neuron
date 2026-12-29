import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';
import { resolverOf } from '../shared/resolver';
import { linkContext } from './links';
import { inline, livePreview, preview } from './livePreview';
import { parsed } from './parsed';

/** A Note of about 100 KB that repeats `block`, the cursor at its end. */
function note(block: string) {
  const doc = block.repeat(Math.ceil(100_000 / block.length));
  const context = { path: 'Work/Plan.md', resolver: resolverOf(['Work/Plan.md', 'Roadmap.md']) };
  const extensions = [livePreview, linkContext.init(() => context)];
  return parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions }), 5000);
}

/**
 * The median time of 30 keystrokes at the end of `start`, redrawing about a screenful, best of up to
 * 10 runs, stopping at the first inside the budget: a busy machine (the rest of the suite in
 * parallel) slows a run but never speeds one.
 */
function keystrokeMs(start: EditorState) {
  let best = Infinity;
  for (let run = 0; run < 10 && best >= 8; run++) {
    let s = start;
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      s = s.update({
        changes: { from: s.doc.length, insert: 'x' },
        selection: { anchor: s.doc.length + 1 },
      }).state;
      s.field(preview);
      inline(s, [{ from: s.doc.length - 3000, to: s.doc.length }]);
      times.push(performance.now() - t);
    }
    best = Math.min(best, times.sort((a, b) => a - b)[15]!);
  }
  return best;
}

test('a keystroke in a 100 KB Note redraws the preview well inside a frame', () => {
  const para =
    '## Heading\nSome **bold**, *italic* and `code` with a #tag.\n- [ ] a task\n> a quote\n\n';
  const s = note(para);
  expect(keystrokeMs(s)).toBeLessThan(8);
});

test('a keystroke in a 100 KB Note of tables redraws well inside a frame', () => {
  const block = `| Item | Cost |\n| --- | ---: |\n| **Cabinets** | [[Roadmap]] |\n| Sink |  |\n\nSome text with a #tag.\n\n`;
  const s = note(block);
  expect(keystrokeMs(s)).toBeLessThan(8);
});
