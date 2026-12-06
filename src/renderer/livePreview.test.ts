import { ensureSyntaxTree } from '@codemirror/language';
import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorState, RangeSet, type TransactionSpec } from '@codemirror/state';
import { expect, test } from 'vitest';
import {
  attachmentAt,
  headingLine,
  insertLink,
  linkAt,
  linkContext,
  setLinkContext,
  suggestTitles,
} from './links';
import {
  hiddenRanges,
  inline,
  livePreview,
  preview,
  readMode,
  TableWidget,
  tickTask,
  toggleReadMode,
  walkIn,
} from './livePreview';

const NOTES = ['Work/Plan.md', 'Roadmap.md', 'Ideas/Roadmap.md'];
const FILES = ['.attachment/photo.png', 'Work/img/chart one.png', 'notes.pdf'];

/** A Note at Work/Plan.md with the cursor at `|` (removed from the text). */
function note(text: string) {
  const at = text.indexOf('|');
  return EditorState.create({
    doc: text.replace('|', ''),
    selection: { anchor: Math.max(at, 0) },
    extensions: [
      livePreview,
      linkContext.init(() => ({
        path: 'Work/Plan.md',
        notes: NOTES,
        files: FILES,
        root: '/Users/me/My Notes',
      })),
    ],
  });
}

/** What one line shows: its text with hidden ranges dropped and widgets as [name]. */
function shown(state: EditorState, n: number) {
  const line = state.doc.line(n);
  const cuts: { from: number; to: number; as: string }[] = [];
  drawn(state).between(line.from, line.to, (from, to, d) => {
    if (d.spec.widget || (to > from && !d.spec.class))
      cuts.push({ from, to, as: d.spec.widget ? `[${d.spec.widget.name}]` : '' });
  });
  let out = '';
  let pos = line.from;
  for (const c of cuts.sort((a, b) => a.from - b.from)) {
    out += state.sliceDoc(pos, Math.max(pos, c.from)) + c.as;
    pos = Math.max(pos, c.to);
  }
  return out + state.sliceDoc(pos, line.to);
}

/** The classes on marks covering from..to. */
function classesAt(state: EditorState, from: number, to = from) {
  const out = new Set<string>();
  drawn(state).between(from, to, (f, t, d) => {
    if (d.spec.class && t > f && f <= from && t >= to)
      for (const c of d.spec.class.split(' ')) out.add(c);
  });
  return [...out];
}
const lineClasses = (state: EditorState, n: number) => {
  const out: string[] = [];
  const at = state.doc.line(n).from;
  drawn(state).between(at, at, (f, t, d) => {
    if (f === at && t === at && d.spec.class) out.push(d.spec.class);
  });
  return out;
};
/** Everything drawn: the line-height field plus the inline marks for the whole Note. */
const drawn = (state: EditorState) =>
  RangeSet.join([state.field(preview), inline(state, [{ from: 0, to: state.doc.length }])]);
const textAt = (state: EditorState, s: string) => state.doc.toString().indexOf(s);

test('marks show only on the cursor line; every other line is rendered', () => {
  const s = note('# Title\n**bold** and *it*|\n~~gone~~ ==lit== `code`');
  expect(shown(s, 1)).toBe('Title');
  expect(shown(s, 2)).toBe('**bold** and *it*');
  expect(classesAt(s, 8, 10)).toContain('md-mark');
  expect(shown(s, 3)).toBe('gone lit code');
  expect(classesAt(s, textAt(s, 'gone'), textAt(s, 'gone') + 4)).toContain('md-strike');
  expect(classesAt(s, textAt(s, 'lit'), textAt(s, 'lit') + 3)).toContain('md-highlight');
  expect(classesAt(s, textAt(s, 'code'), textAt(s, 'code') + 4)).toContain('md-code');
});

test('the cursor line shows its marks in the faint grey', () => {
  const s = note('**bo|ld**');
  expect(shown(s, 1)).toBe('**bold**');
  expect(classesAt(s, 0, 2)).toContain('md-mark');
  expect(classesAt(s, 2, 6)).toContain('md-strong');
});

test('headings are sized by level, levels past 3 at body size', () => {
  const s = note('|\n# One\n## Two\n### Three\n#### Four');
  expect([2, 3, 4, 5].map((n) => lineClasses(s, n))).toEqual([
    ['md-h1'],
    ['md-h2'],
    ['md-h3'],
    ['md-h3'],
  ]);
});

test('bullets, numbers, quotes, rules and code blocks render', () => {
  const s = note('|\n- item\n1. first\n> said\n\n---\n\n```js\nx\n```');
  expect(shown(s, 2)).toBe('[bullet]item');
  expect(shown(s, 3)).toBe('1. first');
  expect(shown(s, 4)).toBe('said');
  expect(lineClasses(s, 4)).toEqual(['md-quote']);
  expect(shown(s, 6)).toBe('');
  expect(lineClasses(s, 6)).toEqual(['md-hr']);
  expect([8, 9, 10].map((n) => shown(s, n))).toEqual(['', 'x', '']);
  expect(lineClasses(s, 9)).toEqual(['md-codeblock']);
});

test('task boxes render; a done task is struck through', () => {
  const s = note('|\n- [ ] todo\n- [x] done');
  expect(shown(s, 2)).toBe('[box]todo');
  expect(shown(s, 3)).toBe('[box done]done');
  expect(classesAt(s, textAt(s, 'done'), textAt(s, 'done') + 4)).toContain('md-done');
});

test('a #tag in the body is muted; a heading mark is not a tag', () => {
  const s = note('|\nsee #work/hiring and #2 # x');
  const at = textAt(s, '#work');
  expect(classesAt(s, at, at + '#work/hiring'.length)).toContain('md-tag');
  expect(classesAt(s, textAt(s, '#2'), textAt(s, '#2') + 2)).not.toContain('md-tag');
});

test('a Callout shows as a Quote and a Footnote as its plain text', () => {
  const s = note('|\n> [!note] Heads up\n\nSee[^1].\n\n[^1]: The source.');
  expect(lineClasses(s, 2)).toEqual(['md-quote']);
  expect(shown(s, 2)).toBe('[!note] Heads up');
  expect(shown(s, 4)).toBe('See[^1].');
  expect(shown(s, 6)).toBe('[^1]: The source.');
});

test('Read mode shows no marks, even on the cursor line, and cannot be edited', () => {
  let s = note('**bo|ld**');
  s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(s.field(readMode)).toBe(true);
  expect(s.readOnly).toBe(true);
  expect(shown(s, 1)).toBe('bold');
  s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(shown(s, 1)).toBe('**bold**');
});

test('a click on a task box ticks it in Edit mode and does nothing in Read mode', () => {
  let s = note('|\n- [ ] todo');
  const view = { state: s, dispatch: (tr: TransactionSpec) => void (s = s.update(tr).state) };
  expect(tickTask(view, textAt(s, '['))).toBe(true);
  expect(s.doc.toString()).toBe('\n- [x] todo');
  view.state = s;
  expect(tickTask(view, textAt(s, '['))).toBe(true);
  expect(s.doc.toString()).toBe('\n- [ ] todo');
  view.state = s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(tickTask(view, textAt(s, '['))).toBe(false);
  expect(s.doc.toString()).toBe('\n- [ ] todo');
});

test('a keystroke in a 100 KB Note redraws the preview well inside a frame', () => {
  const para =
    '## Heading\nSome **bold**, *italic* and `code` with a #tag.\n- [ ] a task\n> a quote\n\n';
  let s = note(para.repeat(Math.ceil(100_000 / para.length)) + '|');
  ensureSyntaxTree(s, s.doc.length, 5000);
  const times: number[] = [];
  for (let i = 0; i < 30; i++) {
    const t = performance.now();
    s = s.update({
      changes: { from: s.doc.length, insert: 'x' },
      selection: { anchor: s.doc.length + 1 },
    }).state;
    s.field(preview);
    inline(s, [{ from: s.doc.length - 3000, to: s.doc.length }]); // about a screenful
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  expect(times[15]).toBeLessThan(8);
});

test('a Link shows its Title, underlined; a Broken link is dashed', () => {
  const s = note('|\nSee [[roadmap]] and [[Sync conflicts]].');
  expect(shown(s, 2)).toBe('See roadmap and Sync conflicts.');
  expect(classesAt(s, textAt(s, 'roadmap'), textAt(s, 'roadmap') + 7)).toEqual(['md-link']);
  const broken = textAt(s, 'Sync');
  expect(classesAt(s, broken, broken + 4)).toEqual(['md-link', 'md-link-broken']);
});

test('[[Title|shown text]] shows only the text after the bar; the cursor line shows it all', () => {
  const s = note('|\n[[Ideas/Roadmap#Q1|Q1 ideas]]');
  expect(shown(s, 2)).toBe('Q1 ideas');
  expect(classesAt(s, textAt(s, 'Q1 ideas'), textAt(s, 'Q1 ideas') + 8)).toEqual(['md-link']);
  expect(shown(note('|[[Roadmap|r]]'), 1)).toBe('[[Roadmap|r]]');
});

test('[text](note.md) renders as a Link; a web address is left alone; an Embed is not a Link', () => {
  const s = note('|\n[the plan](Plan.md) [web](https://x.org) ![[Roadmap]]');
  expect(shown(s, 2)).toBe('the plan [web](https://x.org) ![[Roadmap]]');
  expect(classesAt(s, textAt(s, 'the plan'), textAt(s, 'the plan') + 8)).toEqual(['md-link']);
});

test('linkAt finds the Link at a position, with its heading', () => {
  const s = note('|[[Roadmap#Next|r]] and [x](../Roadmap.md) and [[New]]');
  expect(linkAt(s, 3)).toEqual({ target: 'Roadmap', heading: 'Next' });
  expect(linkAt(s, textAt(s, 'x]'))).toEqual({ target: 'Roadmap', heading: null });
  expect(linkAt(s, textAt(s, 'New'))).toEqual({ target: 'New', heading: null });
  expect(linkAt(s, textAt(s, ' and'))).toBeNull();
});

test('headingLine finds a heading by its text, ignoring case', () => {
  const s = note('# Top\ntext\n## Next steps ##\n|');
  expect(headingLine(s, 'next STEPS')).toBe(3);
  expect(headingLine(s, 'missing')).toBeNull();
});

test('typing inside [[ suggests Note Titles and writes the Link Neuron writes', () => {
  const s = note('See [[road|]]');
  const result = suggestTitles(
    new CompletionContext(s, s.selection.main.head, true),
  ) as CompletionResult;
  expect(result.from).toBe(textAt(s, 'road'));
  expect(result.options.map((o) => [o.label, o.detail])).toEqual([
    ['Plan', 'Work'],
    ['Roadmap', ''],
    ['Roadmap', 'Ideas'],
  ]);
  let after = s;
  const view = {
    state: s,
    dispatch: (tr: TransactionSpec) => void (after = s.update(tr).state),
  };
  const apply = result.options[2]!.apply as (
    v: unknown,
    c: unknown,
    from: number,
    to: number,
  ) => void;
  apply(view, result.options[2], result.from, s.selection.main.head);
  expect(after.doc.toString()).toBe('See [[Ideas/Roadmap|Roadmap]]');
  expect(after.selection.main.head).toBe(after.doc.length);
  expect(suggestTitles(new CompletionContext(note('no link|'), 7, true))).toBeNull();
});

test('Insert: Link writes [[]] with the cursor inside', () => {
  let s = note('a |b');
  insertLink({ state: s, dispatch: (tr: TransactionSpec) => void (s = s.update(tr).state) });
  expect(s.doc.toString()).toBe('a [[]]b');
  expect(s.selection.main.head).toBe(4);
});

test('Frontmatter is never shown, in either mode, and the body renders as usual', () => {
  for (const read of [false, true]) {
    let s = note('---\ntags:\n  - a\ntitle: x\n---\n# Body|');
    if (read) s = s.update({ effects: toggleReadMode.of(null) }).state;
    const hide = [] as [number, number][];
    drawn(s).between(0, s.doc.length, (f, t, d) => {
      if (d.spec.block && t > f) hide.push([f, t]);
    });
    expect(hide).toEqual([[0, textAt(s, '# Body') - 1]]);
    for (const n of [1, 2, 3, 4, 5]) expect(lineClasses(s, n)).toEqual([]);
    expect(lineClasses(s, 6)).toEqual(['md-h1']);
  }
});

test('typing cannot change Frontmatter; the tag row can', () => {
  const s = note('---\na: 1\n---\n|Body');
  expect(s.update({ changes: { from: 4, insert: 'x' } }).state.doc.toString()).toBe(
    '---\na: 1\n---\nBody',
  );
  expect(s.update({ changes: { from: 4, insert: 'x' }, filter: false }).state.sliceDoc(0, 5)).toBe(
    '---\nx',
  );
});

const TABLE = '| Item | Cost |\n| --- | ---: |\n| **Cabinets** | [[Roadmap]] |\n| Sink |  |';
/** The rendered grid at line n, if any. */
const grid = (state: EditorState, n: number) => {
  let out: TableWidget | null = null;
  state.field(preview).between(state.doc.line(n).from, state.doc.line(n).from, (_f, _t, d) => {
    if (d.spec.widget instanceof TableWidget) out = d.spec.widget;
  });
  return out as TableWidget | null;
};
const move = (s: EditorState, at: number) => s.update({ selection: { anchor: at } }).state;

test('a table off the cursor shows as a grid; the cursor inside shows its raw pipe text', () => {
  let s = note(`Above|\n${TABLE}\n\nBelow`);
  expect(shown(s, 2)).toBe('[table]');
  s = move(s, textAt(s, 'Sink'));
  expect(grid(s, 2)).toBeNull();
  expect([2, 3, 4, 5].map((n) => lineClasses(s, n))).toEqual([
    ['md-table-raw'],
    ['md-table-raw'],
    ['md-table-raw'],
    ['md-table-raw'],
  ]);
  expect(shown(s, 3)).toBe('| --- | ---: |');
  s = move(s, s.doc.length);
  expect(grid(s, 2)).not.toBeNull();
});

test('a grid has a header row and cells with their marks hidden and Links kept', () => {
  const s = note(`|\n${TABLE}`);
  const rows = grid(s, 2)!.rows;
  const text = rows.map((r) => r.map((c) => c.parts.map((p) => p.text).join('')));
  expect(text).toEqual([
    ['Item', 'Cost'],
    ['Cabinets', 'Roadmap'],
    ['Sink', ''],
  ]);
  expect(rows[1]![0]!.parts[0]!.cls).toContain('md-strong');
  expect(rows[1]![1]!.parts[0]!.cls).toContain('md-link');
});

test("clicking a cell puts the cursor in that cell's text", () => {
  const s = note(`|\n${TABLE}`);
  const table = s.doc.line(2).from;
  const rows = grid(s, 2)!.rows;
  expect(table + rows[1]![0]!.at).toBe(textAt(s, '**Cabinets'));
  expect(table + rows[0]![1]!.at).toBe(textAt(s, 'Cost'));
  const empty = table + rows[2]![1]!.at;
  expect(s.doc.lineAt(empty).number).toBe(5);
  expect(s.sliceDoc(empty - 2, empty)).toBe('| ');
});

test('Read mode renders the grid even with the cursor inside, and a cell click cannot edit', () => {
  let s = note(`|\n${TABLE}`);
  s = move(s, textAt(s, 'Sink'));
  s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(grid(s, 2)).not.toBeNull();
  expect(s.readOnly).toBe(true);
});

test('arrow keys walk into a table instead of over it', () => {
  const s = note(`Above|\n${TABLE}\n\nBelow`);
  const first = s.doc.line(2).from;
  const last = s.doc.line(5).from;
  // CodeMirror's own move from the line above lands past the grid; walking in stops at its first line.
  expect(walkIn(s, s.doc.line(1).to, s.doc.line(7).from)).toBe(first);
  expect(walkIn(s, s.doc.line(7).from, s.doc.line(1).to)).toBe(last);
  // A move that stays on a wrapped line above, or never reaches the grid, is left alone.
  expect(walkIn(s, 0, 3)).toBeNull();
});

test('moving through a table never rewrites its pipe text', () => {
  const text = `Above\n${TABLE}\n\nBelow`;
  let s = note(`|${text}`);
  for (let at = 0; at <= s.doc.length; at++) s = move(s, at);
  s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(s.doc.toString()).toBe(text);
});

test('a keystroke in a 100 KB Note of tables redraws well inside a frame', () => {
  const block = `${TABLE}\n\nSome text with a #tag.\n\n`;
  let s = note(block.repeat(Math.ceil(100_000 / block.length)) + '|');
  ensureSyntaxTree(s, s.doc.length, 5000);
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
  times.sort((a, b) => a - b);
  expect(times[15]).toBeLessThan(8);
});

test('Search in Note finds text inside a grid', () => {
  const s = note(`|\n${TABLE}`);
  const at = textAt(s, 'Sink');
  expect(hiddenRanges(s).some((h) => h.from <= at && at < h.to)).toBe(false);
});

test('a grid redraws its Links when the Link context changes', () => {
  let s = note(`|\n| A |\n| --- |\n| [[Later]] |`);
  expect(grid(s, 2)!.rows[1]![0]!.parts[0]!.cls).toContain('md-link-broken');
  s = s.update({
    effects: setLinkContext.of({ path: 'Work/Plan.md', notes: [...NOTES, 'Later.md'] }),
  }).state;
  expect(grid(s, 2)!.rows[1]![0]!.parts[0]!.cls).toBe('md-link');
});

/** The image widgets drawn, as [src, width]. */
function images(state: EditorState) {
  const out: [string, number | null][] = [];
  drawn(state).between(0, state.doc.length, (_f, _t, d) => {
    if (d.spec.widget?.name === 'image') out.push([d.spec.widget.src, d.spec.widget.width]);
  });
  return out;
}
const PHOTO = 'neuron-file://notebook/Users/me/My%20Notes/.attachment/photo.png';

test('![[image.png]] shows the image off the cursor line, found by filename; |300 sets the width', () => {
  const s = note('|\n![[photo.png]]\n![[Photo.PNG|300]]\n![[missing.png]]');
  expect(images(s)).toEqual([
    [PHOTO, null],
    [PHOTO, 300],
  ]);
  expect(shown(s, 2)).toBe('[image]');
  expect(shown(s, 4)).toBe('![[missing.png]]');
  const drawnBlock: boolean[] = [];
  s.field(preview).between(0, s.doc.length, (_f, _t, d) => void drawnBlock.push(!!d.spec.block));
  expect(drawnBlock).toEqual([true, true]);
});

test('on the cursor line an image shows its ![[...]] text for editing; Read mode shows the image', () => {
  let s = note('![[photo.png]]|\nnext');
  expect(images(s)).toEqual([]);
  expect(shown(s, 1)).toBe('![[photo.png]]');
  s = s.update({ selection: { anchor: s.doc.length } }).state;
  expect(images(s)).toEqual([[PHOTO, null]]);
  s = s.update({ selection: { anchor: 0 } }).state;
  expect(images(s)).toEqual([]);
  s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(images(s)).toEqual([[PHOTO, null]]);
});

test('a standard image link is read as written, relative to the Note', () => {
  const s = note('|\n![a chart](img/chart%20one.png)\n![web](https://x.org/a.png)');
  expect(images(s)).toEqual([
    ['neuron-file://notebook/Users/me/My%20Notes/Work/img/chart%20one.png', null],
  ]);
  expect(shown(s, 3)).toBe('![web](https://x.org/a.png)');
});

test('![[file.pdf]] shows as a Link; ![[Note]] is left for Note Embeds', () => {
  const s = note('|\n![[notes.pdf]] and ![[Roadmap]]');
  expect(shown(s, 2)).toBe('notes.pdf and ![[Roadmap]]');
  expect(classesAt(s, textAt(s, 'notes.pdf'), textAt(s, 'notes.pdf') + 9)).toEqual(['md-link']);
  expect(attachmentAt(s, textAt(s, 'notes.pdf'))).toBe('notes.pdf');
  expect(attachmentAt(s, textAt(s, 'Roadmap'))).toBeNull();
});
