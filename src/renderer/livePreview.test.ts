import { history, redo, undo } from '@codemirror/commands';
import { ensureSyntaxTree, LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightTree } from '@lezer/highlight';
import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorState, RangeSet, type TransactionSpec } from '@codemirror/state';
import type { WidgetType } from '@codemirror/view';
import { expect, test, vi } from 'vitest';
import { resolverOf } from '../shared/resolver';
import {
  attachmentAt,
  headingLine,
  insertLink,
  linkAt,
  linkContext,
  setLinkContext,
  suggestTitles,
  webAddressAt,
} from './links';
import {
  bodyStart,
  codeHighlighter,
  codeLanguage,
  embedState,
  embedDues,
  embedsIn,
  hiddenRanges,
  inline,
  itemLines,
  livePreview,
  preview,
  readMode,
  setEmbeds,
  TableWidget,
  tickTask,
  toggleReadMode,
  walkIn,
  turned,
} from './livePreview';
import { markLines, pressed, released } from './press';

const NOTES = ['Work/Plan.md', 'Roadmap.md', 'Ideas/Roadmap.md'];
const FILES = ['.attachment/photo.png', 'Work/img/chart one.png', 'notes.pdf'];

/** A Note at Work/Plan.md with the cursor at `|` (removed from the text). */
function note(text: string, notes = NOTES) {
  const at = text.indexOf('|');
  return EditorState.create({
    doc: text.replace('|', ''),
    selection: { anchor: Math.max(at, 0) },
    extensions: [
      livePreview,
      linkContext.init(() => ({
        path: 'Work/Plan.md',
        resolver: resolverOf(notes, { files: FILES }),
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

test('code in a fenced block is highlighted by its language; the markdown around it is not', async () => {
  await LanguageDescription.matchLanguageName(languages, 'js')!.load();
  const s = note('|# Title <!-- aside -->\n[a](b.md "c")\n\n```js\nconst a = "b"; // note\n```');
  const styled = new Map<string, string>();
  highlightTree(ensureSyntaxTree(s, s.doc.length)!, codeHighlighter, (from, to, cls) =>
    styled.set(s.sliceDoc(from, to), cls),
  );
  const code = ['const', '"b"', '// note'].map((text) => styled.get(text));
  expect(code.every(Boolean)).toBe(true);
  expect(new Set(code).size).toBe(3);
  expect([...styled.keys()].filter((text) => !['const', '"b"', '// note'].includes(text))).toEqual(
    [],
  );
});

test('each kind of token in a code block is styled apart: keyword, string, number, function, type and comment', async () => {
  await LanguageDescription.matchLanguageName(languages, 'ts')!.load();
  const s = note('|\n```ts\nclass Box { size = 42; }\nfunction run() { return "x"; } // note\n```');
  const styled = new Map<string, string>();
  highlightTree(ensureSyntaxTree(s, s.doc.length)!, codeHighlighter, (from, to, cls) =>
    styled.set(s.sliceDoc(from, to), cls),
  );
  const kinds = ['class', '"x"', '42', 'run', 'Box', '// note'].map((text) => styled.get(text));
  expect(kinds.every(Boolean)).toBe(true);
  expect(new Set(kinds).size).toBe(6);
  expect(styled.get('function')).toBe(styled.get('class'));
  // Plain names and punctuation stay the text colour.
  expect(styled.has('size')).toBe(false);
  expect(styled.has('{')).toBe(false);
});

test('a fence names its language by name, by alias or as a file extension', () => {
  const named = (info: string) => codeLanguage(info)?.name;
  expect(['python', 'py', 'Python'].map(named)).toEqual(['Python', 'Python', 'Python']);
  expect(['ts', 'typescript', 'js', 'sh', 'yml'].map(named)).toEqual([
    'TypeScript',
    'TypeScript',
    'JavaScript',
    'Shell',
    'YAML',
  ]);
  expect(['rs', 'kt', 'hs'].map(named)).toEqual(['Rust', 'Kotlin', 'Haskell']);
  expect(codeLanguage('nonsense')).toBe(null);
});

test('code in a block fenced by a file extension is highlighted', async () => {
  await codeLanguage('py')!.load();
  const s = note('|\n```py\ndef f(x):\n    return 1\n```');
  const styled: string[] = [];
  highlightTree(ensureSyntaxTree(s, s.doc.length)!, codeHighlighter, (from, to) =>
    styled.push(s.sliceDoc(from, to)),
  );
  expect(styled).toEqual(['def', 'f', 'return', '1']);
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

/**
 * The median time of 30 keystrokes at the end of `start`, redrawing about a screenful, best of up to
 * 10 runs, stopping at the first inside the budget: a busy machine (the rest of the suite in
 * parallel) slows a run but never speeds one.
 */
function keystrokeMs(start: EditorState) {
  ensureSyntaxTree(start, start.doc.length, 5000);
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
  const s = note(para.repeat(Math.ceil(100_000 / para.length)) + '|');
  expect(keystrokeMs(s)).toBeLessThan(8);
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

test('[text](note.md) renders as a Link; an Embed is not a Link', () => {
  const s = note('|\n[the plan](Plan.md) ![[Roadmap]]');
  expect(shown(s, 2)).toBe('the plan ![[Roadmap]]');
  expect(classesAt(s, textAt(s, 'the plan'), textAt(s, 'the plan') + 8)).toEqual(['md-link']);
  expect(linkAt(s, textAt(s, 'the plan'))).toEqual({ target: 'Work/Plan', heading: null });
});

test('[text](web address) shows its text, underlined; the cursor line shows it raw', () => {
  const s = note('|\n[Site](https://example.com/a?b=1) and [mail](mailto:me@example.com)');
  expect(shown(s, 2)).toBe('Site and mail');
  expect(classesAt(s, textAt(s, 'Site'), textAt(s, 'Site') + 4)).toEqual(['md-link']);
  expect(webAddressAt(s, textAt(s, 'Site'))).toBe('https://example.com/a?b=1');
  expect(linkAt(s, textAt(s, 'Site'))).toBeNull();
  expect(shown(note('|[Site](https://example.com/a?b=1)'), 1)).toBe(
    '[Site](https://example.com/a?b=1)',
  );
});

test('a web address that is not http, https or mailto is left as text', () => {
  const s = note('|\n[x](javascript:alert(1)) [y](file:///etc/passwd)');
  expect(shown(s, 2)).toBe('[x](javascript:alert(1)) [y](file:///etc/passwd)');
  expect(webAddressAt(s, textAt(s, 'x]'))).toBeNull();
  expect(webAddressAt(s, textAt(s, 'y]'))).toBeNull();
});

test('a web address written on its own is underlined and followed, without its closing punctuation', () => {
  const s = note(
    '|\nSee https://example.com/page. Or (http://example.com/a), mailto:me@example.com',
  );
  expect(shown(s, 2)).toBe(
    'See https://example.com/page. Or (http://example.com/a), mailto:me@example.com',
  );
  const page = textAt(s, 'https://example.com/page');
  expect(classesAt(s, page, page + 'https://example.com/page'.length)).toEqual(['md-link']);
  expect(
    classesAt(
      s,
      page + 'https://example.com/page'.length,
      page + 'https://example.com/page.'.length,
    ),
  ).toEqual([]);
  expect(webAddressAt(s, page)).toBe('https://example.com/page');
  expect(webAddressAt(s, page + 10)).toBe('https://example.com/page');
  expect(webAddressAt(s, textAt(s, 'http://example.com/a') + 3)).toBe('http://example.com/a');
  expect(webAddressAt(s, textAt(s, 'mailto:') + 3)).toBe('mailto:me@example.com');
  expect(linkAt(s, page)).toBeNull();
  // Enter after an address just typed starts a new line; it does not open the address.
  expect(webAddressAt(s, page + 'https://example.com/page'.length)).toBeNull();
});

test('<address> is underlined and followed, its angle brackets hidden off the cursor line and faint on it', () => {
  const s = note('|\n<https://example.com/p> and <mailto:me@example.com>');
  expect(shown(s, 2)).toBe('https://example.com/p and mailto:me@example.com');
  const at = textAt(s, 'https://example.com/p');
  expect(classesAt(s, at, at + 'https://example.com/p'.length)).toEqual(['md-link']);
  expect(webAddressAt(s, at)).toBe('https://example.com/p');
  expect(webAddressAt(s, at - 1)).toBe('https://example.com/p');
  expect(webAddressAt(s, textAt(s, 'mailto:'))).toBe('mailto:me@example.com');
  const on = note('<https://example.com/p>|');
  expect(shown(on, 1)).toBe('<https://example.com/p>');
  expect(classesAt(on, 0, 1)).toEqual(['md-mark']);
  expect(classesAt(on, 22, 23)).toEqual(['md-mark']);
  expect(classesAt(on, 1, 22)).toEqual(['md-link']);
});

test('what closes around a web address written on its own is not part of it, however much there is', () => {
  const followed = (text: string) => {
    const s = note(`|\n${text}`);
    return webAddressAt(s, textAt(s, 'https://') + 3);
  };
  expect(followed('"(https://example.com/a)"')).toBe('https://example.com/a');
  expect(followed('[(see https://example.com/a.)]')).toBe('https://example.com/a');
  expect(followed('(https://example.com/a);')).toBe('https://example.com/a');
  // Brackets the address opens stay in it.
  expect(followed('"https://example.com/a_(b)"')).toBe('https://example.com/a_(b)');
  expect(followed('"https://example.com/a[1]"')).toBe('https://example.com/a[1]');
  expect(followed('[https://example.com/a[1]]')).toBe('https://example.com/a[1]');
});

test('only an http, https or mailto address written on its own is underlined and followed', () => {
  const text =
    'www.example.com me@example.com ftp://example.com/a <javascript:alert(1)> <file:///etc/passwd> <me@example.com>';
  const s = note(`|\n${text}`);
  expect(shown(s, 2)).toBe(text);
  for (let pos = s.doc.line(2).from; pos < s.doc.length; pos++) {
    expect(classesAt(s, pos, pos + 1)).toEqual([]);
    expect(webAddressAt(s, pos)).toBeNull();
  }
});

test('a web address in inline code or a code block stays plain text', () => {
  const s = note(
    '|\n`https://example.com/a`\n\n```\nhttps://example.com/b\n```\n\n    https://example.com/c',
  );
  for (const address of [
    'https://example.com/a',
    'https://example.com/b',
    'https://example.com/c',
  ]) {
    const at = textAt(s, address);
    expect(classesAt(s, at, at + address.length)).not.toContain('md-link');
    expect(webAddressAt(s, at + 3)).toBeNull();
  }
});

test('a bracket, quote or semicolon that closes around a web address is not part of it', () => {
  const text =
    '[https://example.com/a] "https://example.com/b". (see https://example.com/c]; https://example.com/d;';
  const s = note(`|\n${text}`);
  expect(shown(s, 2)).toBe(text);
  for (const address of [
    'https://example.com/a',
    'https://example.com/b',
    'https://example.com/c',
    'https://example.com/d',
  ]) {
    const at = textAt(s, address);
    expect(classesAt(s, at, at + address.length)).toEqual(['md-link']);
    expect(classesAt(s, at + address.length, at + address.length + 1)).toEqual([]);
    expect(webAddressAt(s, at + 3)).toBe(address);
    expect(webAddressAt(s, at + address.length)).toBeNull();
  }
  const kept = note('|\n<https://example.com/a;>');
  expect(webAddressAt(kept, textAt(kept, 'https://') + 3)).toBe('https://example.com/a;');
});

test('a web address inside the text of a [text](address) belongs to that link', () => {
  const s = note(
    '|\n[see https://in.example.com](https://out.example.com) [at https://in.example.com](Plan.md)',
  );
  expect(shown(s, 2)).toBe('see https://in.example.com at https://in.example.com');
  expect(webAddressAt(s, textAt(s, 'https://in'))).toBe('https://out.example.com');
  expect(webAddressAt(s, textAt(s, 'see'))).toBe('https://out.example.com');
  const at = textAt(s, 'at https://in');
  expect(classesAt(s, at, at + 'at https://in.example.com'.length)).toEqual(['md-link']);
  expect(linkAt(s, at + 5)).toEqual({ target: 'Work/Plan', heading: null });
  expect(webAddressAt(s, at + 5)).toBeNull();
  const styled = note(
    '|\n[*https://in.example.com*](https://out.example.com) ![*https://in.example.com*](a.png)',
  );
  expect(webAddressAt(styled, textAt(styled, 'https://in') + 3)).toBe('https://out.example.com');
  const alt = styled.doc.toString().lastIndexOf('https://in');
  expect(classesAt(styled, alt, alt + 5)).not.toContain('md-link');
  expect(webAddressAt(styled, alt + 3)).toBeNull();
});

test('a web address written on its own is underlined in a heading, a table cell, Read mode and an embedded Note', () => {
  const text = '# https://example.com/h\n\n| a |\n|---|\n| https://example.com/t |\n';
  const s = note(`|\n${text}`);
  const h = textAt(s, 'https://example.com/h');
  expect(classesAt(s, h, h + 'https://example.com/h'.length)).toEqual(['md-link']);
  expect(grid(s, 4)!.rows[1]![0]!.parts).toEqual([
    {
      text: 'https://example.com/t',
      cls: 'md-link',
      at: textAt(s, 'https://example.com/t') - textAt(s, '| a |'),
    },
  ]);
  const read = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(classesAt(read, h, h + 'https://example.com/h'.length)).toEqual(['md-link']);
  const embedded = embedState('Roadmap.md', 'at https://example.com/e.', s.field(linkContext));
  expect(classesAt(embedded, 3, 3 + 'https://example.com/e'.length)).toEqual(['md-link']);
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

/** Types `text` at the cursor as a keystroke would. */
const type = (s: EditorState, text: string) =>
  s.update(s.replaceSelection(text), { userEvent: 'input.type' }).state;

test('typing -- at the very start of a Note leaves its Frontmatter whole', () => {
  for (const text of ['---\ntags:\n  - a\n---\n', '---\ntags:\n  - a\n---\nBody']) {
    const s = note(text).update({ selection: { anchor: 0 } }).state;
    const t = type(s, '--');
    expect(t.doc.toString().startsWith('---\ntags:\n  - a\n---\n')).toBe(true);
    expect(t.field(bodyStart)).toBe(s.field(bodyStart));
  }
});

test('typing after a closing fence with no newline puts the text on its own line', () => {
  const s = note('---\ntags:\n  - a\n---|');
  const t = type(s, '--');
  expect(t.field(bodyStart)).toBeGreaterThan(0);
  expect(t.doc.toString()).toBe('---\ntags:\n  - a\n---\n--');
  expect(t.selection.main.head).toBe(t.doc.length);
});

test('undo and redo of text typed after a bare closing fence keep the fence whole', () => {
  let s = EditorState.create({
    doc: '---\na: 1\n---',
    selection: { anchor: 12 },
    extensions: [livePreview, history()],
  });
  const run = (cmd: typeof undo) =>
    expect(cmd({ state: s, dispatch: (tr) => void (s = tr.state) })).toBe(true);
  s = type(s, '--');
  run(undo);
  expect(s.doc.toString().startsWith('---\na: 1\n---')).toBe(true);
  expect(s.field(bodyStart)).toBeGreaterThan(0);
  run(redo);
  expect(s.doc.toString()).toBe('---\na: 1\n---\n--');
});

test('the tag row can still write at the very start of the Note', () => {
  const s = note('---\na: 1\n---\n|Body');
  expect(s.update({ changes: { from: 0, insert: 'x' }, filter: false }).state.sliceDoc(0, 1)).toBe(
    'x',
  );
});

test('the newline after the closing fence cannot be deleted', () => {
  const s = note('---\na: 1\n---\n|');
  const t = s.update({ changes: { from: 12, to: 13 }, userEvent: 'delete.backward' }).state;
  expect(t.doc.toString()).toBe('---\na: 1\n---\n');
});

test('the cursor stays out of hidden Frontmatter; a Note without one is typable at 0', () => {
  const s = note('---\na: 1\n---\n|Body').update({ selection: { anchor: 0 } }).state;
  expect(s.selection.main.head).toBe(s.field(bodyStart));
  expect(type(note('|Body'), '--').doc.toString()).toBe('--Body');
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

test('starting a list under a line leaves that line alone; a setext heading shows once the cursor leaves its underline', () => {
  let s = note('-> this is one\n|');
  for (const key of ['-', ' ', 'item']) {
    s = type(s, key);
    expect(lineClasses(s, 1)).toEqual([]);
  }
  for (const [mark, cls] of [
    ['---', 'md-h2'],
    ['===', 'md-h1'],
  ]) {
    const t = note(`Title\n${mark}|\nnext`);
    expect(lineClasses(t, 1)).toEqual([]);
    expect(lineClasses(move(t, t.doc.length), 1)).toEqual([cls]);
  }
});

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
  const s = note(block.repeat(Math.ceil(100_000 / block.length)) + '|');
  expect(keystrokeMs(s)).toBeLessThan(8);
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
    effects: setLinkContext.of({
      path: 'Work/Plan.md',
      resolver: resolverOf([...NOTES, 'Later.md']),
    }),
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

test('a press moves the cursor but nothing it would redraw until the mouse button is up', () => {
  const text = `![[photo.png]]|\n\n${TABLE}\n\nSetext\n===\n\n**bold** [[Roadmap]]`;
  const at = note(text);
  const lines = (state: EditorState) => [1, 3, 8, 9, 11].map((n) => shown(state, n));
  const before = lines(at);
  expect(before).toEqual(['![[photo.png]]', '[table]', 'Setext', '', 'bold Roadmap']);
  // Down on the last line, then a drag up into the table and onto the heading's underline.
  let s = at.update({ effects: pressed.of(markLines(at)) }).state;
  s = s.update({ selection: { anchor: s.doc.length }, userEvent: 'select.pointer' }).state;
  const sink = { anchor: s.doc.length, head: textAt(s, 'Sink') };
  s = s.update({ selection: sink, userEvent: 'select.pointer' }).state;
  expect(s.selection.main.head).toBe(textAt(s, 'Sink'));
  expect(lines(s)).toEqual(before);
  expect(lineClasses(s, 8)).toEqual(['md-h1']);
  s = s.update({ effects: released.of(null) }).state;
  expect(lines(s)).toEqual(['[image]', '| Item | Cost |', 'Setext', '===', '**bold** [[Roadmap]]']);
  // A click below a table the cursor is in: the table is a grid again once the button is up.
  s = s.update({ selection: { anchor: textAt(s, 'Sink') } }).state;
  s = s.update({ effects: pressed.of(markLines(s)) }).state;
  s = s.update({ selection: { anchor: s.doc.length }, userEvent: 'select.pointer' }).state;
  expect(grid(s, 3)).toBeNull();
  s = s.update({ effects: released.of(null) }).state;
  expect(grid(s, 3)).not.toBeNull();
});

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

test('![[file.pdf]] shows as a Link; ![[Note]] beside text stays text', () => {
  const s = note('|\n![[notes.pdf]] and ![[Roadmap]]');
  expect(shown(s, 2)).toBe('notes.pdf and ![[Roadmap]]');
  expect(classesAt(s, textAt(s, 'notes.pdf'), textAt(s, 'notes.pdf') + 9)).toEqual(['md-link']);
  expect(attachmentAt(s, textAt(s, 'notes.pdf'))).toBe('notes.pdf');
  expect(attachmentAt(s, textAt(s, 'Roadmap'))).toBeNull();
});

/** The Note Embeds drawn, as [title, text, missing]. */
function embedsDrawn(state: EditorState) {
  const out: [string, string | undefined, boolean][] = [];
  state.field(preview).between(0, state.doc.length, (_f, _t, d) => {
    const w = d.spec.widget;
    if (w?.name === 'embed' || w?.name === 'missing embed')
      out.push([w.title, w.text, w.name === 'missing embed']);
  });
  return out;
}

test('![[Title]] on its own line shows the whole Note, its Title above; the cursor line shows the text', () => {
  let s = note('|\n![[Roadmap]]\n\n![[Nope]]');
  expect(embedsIn(s)).toEqual(['Roadmap.md']);
  s = s.update({ effects: setEmbeds.of(new Map([['Roadmap.md', '# Q1\nShip it']])) }).state;
  expect(embedsIn(s, true)).toEqual([]);
  expect(embedsIn(s)).toEqual(['Roadmap.md']);
  expect(shown(s, 2)).toBe('[embed]');
  expect(embedsDrawn(s)).toEqual([
    ['Roadmap', '# Q1\nShip it', false],
    ['Nope', undefined, true],
  ]);
  s = s.update({ selection: { anchor: textAt(s, 'Roadmap') } }).state;
  expect(embedsDrawn(s)).toEqual([['Nope', undefined, true]]);
  expect(shown(s, 2)).toBe('![[Roadmap]]');
});

test('Embeds render in Read mode, even on the cursor line', () => {
  let s = note('![[Roadmap]]|');
  s = s.update({ effects: toggleReadMode.of(null) }).state;
  expect(embedsDrawn(s)).toEqual([['Roadmap', undefined, false]]);
});

test('the Embed updates when the embedded Note is saved', () => {
  let s = note('|\n![[Roadmap]]');
  s = s.update({ effects: setEmbeds.of(new Map([['Roadmap.md', 'old']])) }).state;
  s = s.update({ effects: setEmbeds.of(new Map([['Roadmap.md', 'new']])) }).state;
  expect(embedsDrawn(s)).toEqual([['Roadmap', 'new', false]]);
});

test("an embedded Note's own Embeds show as plain Links", () => {
  const s = embedState('Roadmap.md', 'Intro\n![[Plan]]\n![[Nope]]', {
    path: 'Work/Plan.md',
    resolver: resolverOf(NOTES, { files: FILES }),
  });
  expect(s.field(readMode)).toBe(true);
  expect(embedsDrawn(s)).toEqual([]);
  expect(shown(s, 2)).toBe('Plan');
  expect(classesAt(s, textAt(s, 'Plan'), textAt(s, 'Plan') + 4)).toEqual(['md-link']);
  expect(classesAt(s, textAt(s, 'Nope'), textAt(s, 'Nope') + 4)).toEqual([
    'md-link',
    'md-link-broken',
  ]);
});

test('an arrow key that would pass over an Embed lands on its line instead', () => {
  const s = note('one\n![[Roadmap]]\nthree\nfour');
  const [one, embed, three, four] = [1, 2, 3, 4].map((n) => s.doc.line(n).from);
  expect(walkIn(s, one, three)).toBe(embed);
  expect(walkIn(s, four - 1, one)).toBe(embed);
  expect(walkIn(s, three, four)).toBeNull();
  expect(walkIn(s, one, one + 2)).toBeNull(); // a wrapped screen line inside the same line
});

const WITH_DRAWINGS = [...NOTES, 'Work/Sketch.excalidraw', 'Roadmap.excalidraw'];

test('a Link to a Drawing shows its Title without the extension; [[Title]] never finds a Drawing', () => {
  const s = note(
    '|\n[[Sketch.excalidraw]] [[Sketch.excalidraw|the board]] [[Gone.excalidraw]] [[Sketch]]',
    WITH_DRAWINGS,
  );
  expect(shown(s, 2)).toBe('Sketch the board Gone Sketch');
  expect(classesAt(s, textAt(s, 'Sketch'), textAt(s, 'Sketch') + 6)).toEqual(['md-link']);
  const gone = textAt(s, 'Gone');
  expect(classesAt(s, gone, gone + 4)).toEqual(['md-link', 'md-link-broken']);
  const bare = s.doc.toString().lastIndexOf('Sketch');
  expect(classesAt(s, bare, bare + 6)).toEqual(['md-link', 'md-link-broken']);
});

test('![[Drawing.excalidraw]] is not a Note Embed: it stays as written', () => {
  expect(shown(note('|\n![[Sketch.excalidraw]]', WITH_DRAWINGS), 2)).toBe('![[Sketch.excalidraw]]');
});

test('[[ completion offers Drawings, labelled, and inserts the extension', () => {
  const s = note('See [[ske|]]', WITH_DRAWINGS);
  const result = suggestTitles(
    new CompletionContext(s, s.selection.main.head, true),
  ) as CompletionResult;
  const sketch = result.options.find((o) => o.label === 'Sketch')!;
  expect(sketch.detail).toBe('Work · drawing');
  let after = s;
  const view = { state: s, dispatch: (tr: TransactionSpec) => void (after = s.update(tr).state) };
  (sketch.apply as (v: unknown, c: unknown, from: number, to: number) => void)(
    view,
    sketch,
    result.from,
    s.selection.main.head,
  );
  expect(after.doc.toString()).toBe('See [[Sketch.excalidraw]]');
});

test('every list item line hangs from where its text starts, outside quotes and code', () => {
  const text = [
    '- bullet',
    '  - nested',
    '1. number',
    '\t- [x] task',
    '- ',
    '> - quoted',
    '```',
    '- code',
    '```',
    'plain',
  ].join('\n');
  const state = note(text);
  ensureSyntaxTree(state, state.doc.length);
  const got = [...itemLines(state, [{ from: 0, to: state.doc.length }])].map(([line, start]) =>
    state.sliceDoc(line, start),
  );
  expect(got).toEqual(['- ', '  - ', '1. ', '\t- [x] ']);
  // An indented item's node starts at its parent's text column, not at its marker.
  for (const [text, want] of [
    ['- x\n   1. y', ['- ', '   1. ']],
    [' - x', [' - ']],
  ] as const) {
    const s = note(text);
    ensureSyntaxTree(s, s.doc.length);
    const lines = [...itemLines(s, [{ from: 0, to: s.doc.length }])];
    expect(lines.map(([line, start]) => s.sliceDoc(line, start))).toEqual(want);
  }
});

const WITH_TODOS = [...NOTES, 'Work/Moving.todo'];
const MOVING = JSON.stringify({
  type: 'neuron-todo',
  version: 1,
  tasks: [
    { id: 'a', title: 'Book the van', due: '2026-12-28', created: '2026-12-20T09:00' },
    { id: 'b', title: 'Renew passport', details: 'Photos', created: '2026-12-20T09:00' },
    { id: 'c', title: 'Sell the desk', created: '2026-12-20T09:00', completed: '2026-12-21T09:00' },
  ],
});

/** The Todo Embeds drawn, as [title, the Open tasks' titles or undefined until read, missing]. */
function todoEmbedsDrawn(state: EditorState) {
  const out: [string, string[] | undefined, boolean][] = [];
  state.field(preview).between(0, state.doc.length, (_f, _t, d) => {
    const w = d.spec.widget;
    if (w?.name === 'todo embed' || w?.name === 'missing todo embed')
      out.push([
        w.title,
        w.tasks?.map((task: { title: string }) => task.title),
        w.name === 'missing todo embed',
      ]);
  });
  return out;
}

test('a Link to a Todo shows its Title without the extension', () => {
  const s = note(
    '|\n[[Moving.todo]] [[Moving.todo|the list]] [[Gone.todo]] [[Moving]]',
    WITH_TODOS,
  );
  expect(shown(s, 2)).toBe('Moving the list Gone Moving');
  expect(classesAt(s, textAt(s, 'Moving'), textAt(s, 'Moving') + 6)).toEqual(['md-link']);
  const gone = textAt(s, 'Gone');
  expect(classesAt(s, gone, gone + 4)).toEqual(['md-link', 'md-link-broken']);
  // Without the extension it names a Note, and there is none.
  const bare = s.doc.toString().lastIndexOf('Moving');
  expect(classesAt(s, bare, bare + 6)).toEqual(['md-link', 'md-link-broken']);
});

test('![[Todo.todo]] on its own line shows the Open tasks of the Todo, once its file is read', () => {
  let s = note('|\n![[Moving.todo]]\n\n![[Gone.todo]]', WITH_TODOS);
  expect(embedsIn(s)).toEqual(['Work/Moving.todo']);
  expect(todoEmbedsDrawn(s)).toEqual([
    ['Moving', undefined, false],
    ['Gone', undefined, true],
  ]);
  s = s.update({ effects: setEmbeds.of(new Map([['Work/Moving.todo', MOVING]])) }).state;
  expect(embedsIn(s, true)).toEqual([]);
  // Completed tasks are not shown.
  expect(todoEmbedsDrawn(s)[0]).toEqual(['Moving', ['Book the van', 'Renew passport'], false]);
  expect(shown(s, 2)).toBe('[todo embed]');
});

test('a Todo Embed is drawn again when a due time arrives, and not before', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 28, 8, 50));
    const due = MOVING.replace('2026-12-28', '2026-12-28T09:00');
    const s = note('|\n![[Moving.todo]]', WITH_TODOS).update({
      effects: setEmbeds.of(new Map([['Work/Moving.todo', due]])),
    }).state;
    const drawn = (state: EditorState) => {
      const out: WidgetType[] = [];
      state.field(preview).between(0, state.doc.length, (_f, _t, d) => {
        if (d.spec.widget) out.push(d.spec.widget);
      });
      return out[0]!;
    };
    expect(embedDues(s)).toEqual(['2026-12-28T09:00']);
    vi.setSystemTime(new Date(2026, 11, 28, 8, 59));
    const before = s.update({ effects: turned.of(null) }).state;
    expect(drawn(before).eq(drawn(s))).toBe(true);
    vi.setSystemTime(new Date(2026, 11, 28, 9, 1));
    const after = s.update({ effects: turned.of(null) }).state;
    expect(drawn(after).eq(drawn(s))).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test('a Todo Embed whose file cannot be read shows no Tasks', () => {
  let s = note('|\n![[Moving.todo]]', WITH_TODOS);
  s = s.update({ effects: setEmbeds.of(new Map([['Work/Moving.todo', 'not json']])) }).state;
  expect(todoEmbedsDrawn(s)).toEqual([['Moving', [], false]]);
});

test('[[ completion offers Todos, labelled, and inserts the extension', () => {
  const s = note('See [[mov|]]', WITH_TODOS);
  const result = suggestTitles(
    new CompletionContext(s, s.selection.main.head, true),
  ) as CompletionResult;
  const option = result.options.find((o) => o.label === 'Moving')!;
  expect(option.detail).toBe('Work · todo');
  let after = s;
  (option.apply as Function)(
    { state: s, dispatch: (tr: TransactionSpec) => (after = s.update(tr).state) },
    option,
    result.from,
    s.selection.main.head,
  );
  expect(after.doc.toString()).toBe('See [[Moving.todo]]');
});
