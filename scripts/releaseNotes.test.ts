import { expect, test } from 'vitest';
import { readLog } from './history';
import { askForHighlights, releaseNotes } from './releaseNotes';

/** What `git log --format=LOG_FORMAT` prints, newest first. */
const log = (
  ...commits: {
    message: string;
    author?: string;
    merge?: boolean;
    sha?: string;
    parents?: string;
  }[]
) =>
  commits
    .map(
      ({ message, author = 'Ada', merge, sha, parents = merge ? 'p1 p2' : 'p1' }, i) =>
        `${sha ?? `aaaaaaa${i}`.padEnd(40, 'f')}\x1f${author}\x1f${parents}\x1f${message}\n\0`,
    )
    .join('\n');

const compareUrl = 'https://github.com/o/r/compare/aaa...bbb';

test('notes with highlights: header, breaking change, highlights, the rest counted, changelog folded', () => {
  const { changes } = readLog(
    log(
      { sha: '1'.repeat(40), message: 'feat(search): look inside Todos' },
      { sha: '2'.repeat(40), message: 'fix(editor): keep the cursor where it was', author: 'Bo' },
      { sha: '3'.repeat(40), message: 'docs: describe Search' },
      {
        sha: '4'.repeat(40),
        message:
          'feat(themes)!: retire appearance\n\nThe Theme decides.\n\nBREAKING CHANGE: the appearance Setting is no longer read once a\nSettings file names its Theme.\n\nRefs: #182',
      },
      { sha: '5'.repeat(40), message: 'fix: open a Note once' },
      { sha: '6'.repeat(40), message: 'perf(explorer): draw long lists faster' },
    ),
  );
  const highlights = [
    { label: 'Search in Todos.', detail: 'Search now finds Tasks.', commits: [1, 2] },
  ];
  expect(releaseNotes({ version: '1.47.0', changes, compareUrl, highlights }))
    .toBe(`**1.47.0** · 5 changes from 2 contributors

### Before you update

- the appearance Setting is no longer read once a Settings file names its Theme.

### Highlights

- **Search in Todos.** Search now finds Tasks.

Plus 2 more bug fixes and performance improvements.

<details>
<summary>Full changelog</summary>

### Features

- **search:** look inside Todos (1111111)
- **themes:** retire appearance (4444444)

### Fixes

- **editor:** keep the cursor where it was (2222222)
- open a Note once (5555555)

### Performance

- **explorer:** draw long lists faster (6666666)

[Compare the two versions](https://github.com/o/r/compare/aaa...bbb)

</details>
`);
});

const notes = (messages: string[], more: Partial<Parameters<typeof releaseNotes>[0]> = {}) =>
  releaseNotes({
    version: '1.47.0',
    changes: readLog(log(...messages.map((message) => ({ message })))).changes,
    compareUrl,
    ...more,
  });

test('a range with one kind of change names only that kind', () => {
  const highlights = [{ label: 'Undo', detail: 'Undo works.', commits: [1] }];
  const fixes = notes(['fix: a', 'fix: b', 'fix: c'], { highlights });
  expect(fixes).toContain('\nPlus 2 more bug fixes.\n');
  expect(fixes).toContain('### Fixes');
  expect(fixes).not.toMatch(/Features|Performance|Before you update/);
  expect(notes(['fix: a', 'fix: b'], { highlights })).toContain('\nPlus 1 more bug fix.\n');
  expect(notes(['perf: a', 'perf: b'], { highlights })).toContain(
    '\nPlus 1 more performance improvement.\n',
  );
  expect(notes(['fix: a', 'feat: b'], { highlights })).not.toContain('Plus');
});

test('no change worth a highlight leaves only the count', () => {
  const text = notes(['fix: a', 'fix: b'], { highlights: [] });
  expect(text).toContain('\n2 bug fixes.\n');
  expect(text).not.toContain('Highlights');
});

test('without highlights the grouped list stands in their place, once', () => {
  expect(notes(['feat!: new format', 'fix: a'])).toBe(`**1.47.0** · 2 changes from 1 contributor

### Before you update

- new format

### Features

- new format (aaaaaaa)

### Fixes

- a (aaaaaaa)

[Compare the two versions](https://github.com/o/r/compare/aaa...bbb)
`);
});

test('a hand-written file takes the place of the highlights and of the count', () => {
  const text = notes(['fix: a'], { handWritten: '## Hello\n\nThe <first> version.\n' });
  expect(text).toContain('1 change from 1 contributor\n\n## Hello\n\nThe <first> version.\n\n<det');
  expect(text).not.toContain('Plus');
});

test('a first version holds its number and the hand-written file, and no list of changes', () => {
  expect(releaseNotes({ version: '1.47.0', handWritten: 'Hello.\n' })).toBe(
    '**1.47.0**\n\nHello.\n',
  );
});

test('a range that changes nothing in Neuron says so', () => {
  expect(notes(['docs: a', 'chore: b'])).toBe(
    `**1.47.0**\n\nNo features, fixes or performance changes.\n\n[Compare the two versions](${compareUrl})\n`,
  );
});

test('a merge is not a change of its own, and gives the numbers of the pull requests', () => {
  const read = readLog(
    log(
      { merge: true, message: 'fix(explorer): list an item once (#269)' },
      { message: 'fix(watch): follow an item' },
      { merge: true, message: 'Merge pull request #12 from o/branch\n\nA title' },
      { message: 'feat: squashed (#13)\n\n* Closes (#99)' },
      { message: 'docs: about #64 and #131' },
    ),
  );
  expect(read.changes.map((c) => c.description)).toEqual(['follow an item', 'squashed (#13)']);
  expect(read.pullRequests).toEqual([269, 12, 13]);
});

test('a change taken back in the range is left out, and back in when its revert is reverted', () => {
  const [feature, revert, again] = ['1', '2', '3'].map((n) => n.repeat(40));
  const reverted = [
    { sha: revert, message: `Revert "feat: a"\n\nThis reverts commit ${feature}.` },
    { sha: feature, message: 'feat: a' },
  ];
  expect(readLog(log(...reverted)).changes).toEqual([]);
  const back = { sha: again, message: `Reapply "feat: a"\n\nThis reverts commit ${revert}.` };
  expect(readLog(log(back, ...reverted)).changes).toHaveLength(1);
});

test('taking back a merge takes back every commit it brought in, and no other', () => {
  const [base, mine, one, two, merge] = ['1', '2', '3', '4', '5'].map((n) => n.repeat(40));
  const { changes } = readLog(
    log(
      {
        message: `Revert "feat: a (#7)"\n\nThis reverts commit ${merge}, reversing\nchanges made to ${mine}.`,
      },
      { sha: merge, message: 'feat: a (#7)', parents: `${mine} ${two}` },
      { sha: two, message: 'fix: two', parents: one },
      { sha: one, message: 'feat: one', parents: base },
      { sha: mine, message: 'fix: mine', parents: base },
      { sha: base, message: 'fix: base' },
    ),
  );
  expect(changes.map((c) => c.description)).toEqual(['mine', 'base']);
});

test('a breaking change shows its whole footer, whatever the kind of commit', () => {
  const text = notes([
    'refactor: a\n\nBREAKING CHANGE: first part\n\nsecond part: with a colon\nBREAKING-CHANGE: another\nCo-Authored-By: X <x@y.z>',
  ]);
  expect(text).toContain(
    '### Before you update\n\n- first part second part: with a colon\n- another\n\n',
  );
  expect(text).toContain('1 change from');
  expect(notes(['docs: explain the BREAKING CHANGE: footer'])).not.toContain('Before you update');
});

test('an empty footer falls back to the description, and an unknown type is not a change', () => {
  expect(readLog(log({ message: 'feat!: a\n\nBREAKING CHANGE:' })).changes[0].breaking).toEqual([
    'a',
  ]);
  expect(readLog(log({ message: 'constructor: a' })).changes).toEqual([]);
});

test('bots are not contributors', () => {
  const { changes } = readLog(
    log(
      { author: 'dependabot[bot]', message: 'fix: a' },
      { author: 'Cursor Agent', message: 'fix: b' },
      { message: 'fix: c' },
    ),
  );
  expect(releaseNotes({ version: '1', changes, compareUrl })).toContain(
    '3 changes from 1 contributor\n',
  );
  expect(releaseNotes({ version: '1', changes: changes.slice(0, 2), compareUrl })).toContain(
    '· 2 changes\n',
  );
});

test('text from commits and the model cannot become markup, a heading or a mention', () => {
  const nasty = '# </details><b>\n\n# x\r@octocat [l](http://e.co) ![i](u) `c` **b** &lt; \u202ea';
  const clean =
    '\\# &lt;/details&gt;&lt;b&gt; # x @&#8203;octocat \\[l\\](http://e.co) !\\[i\\](u) \\`c\\` \\*\\*b\\*\\* &amp;lt; a';
  const text = notes([`fix(@me): a\n\nBREAKING CHANGE: ${nasty}`], {
    highlights: [{ label: nasty, detail: nasty, commits: [1] }],
  });
  expect(text).toContain(`\n- ${clean}\n`);
  expect(text).toContain(`\n- **${clean}.** ${clean}\n`);
  expect(text).toContain('\n- **@&#8203;me:** a (aaaaaaa)\n');
  for (const start of ['- a', '+ a', '1. a', '1) a', '--- a', '=== a'])
    expect(notes([`fix: ${start}`])).toMatch(/\n- \d?\\[-+.)=]/);
});

const KEY = 'xai-secret';
const { changes } = readLog(
  log(
    { message: 'feat(search): look inside Todos\n\nSearch reads Tasks.\n\nRefs: #1' },
    { message: 'docs: x' },
    { message: 'fix: open a Note once' },
  ),
);
const reply = (text: string, status = 'completed') =>
  Response.json({
    status,
    output: [
      { type: 'reasoning', summary: [] },
      { type: 'message', content: [{ type: 'output_text', text }] },
    ],
  });
const good = { label: 'Search in Todos', detail: 'Search now finds Tasks.', commits: [1] };
const highlightsReply = (...highlights: object[]) => reply(JSON.stringify({ highlights }));

/** Asks with each answer in turn standing in for the API, and keeps what was sent. */
async function ask(
  answers: (() => Response | Promise<Response>)[],
  more: Partial<Parameters<typeof askForHighlights>[0]> = {},
) {
  const sent: { url: string; init: RequestInit }[] = [];
  const result = await askForHighlights({
    key: KEY,
    url: 'https://api.example/v1',
    model: 'grok-4.7',
    glossary: '**Notebook**: the folder',
    changes,
    pullRequests: [{ number: 7, title: 'Search', body: 'Finds Tasks.\n\n## Evidence\n\nlogs' }],
    waits: [0, 0],
    fetch: async (url, init) => {
      sent.push({ url: String(url), init: init! });
      return answers[sent.length - 1]();
    },
    ...more,
  });
  expect(JSON.stringify(result)).not.toContain(KEY);
  return { result, sent };
}

test('asks once, with the changes as data, and reads the highlights', async () => {
  const { result, sent } = await ask([() => highlightsReply(good)]);
  expect(result).toEqual({ highlights: [good] });
  expect(sent).toHaveLength(1);
  const [{ url, init }] = sent;
  expect(url).toBe('https://api.example/v1/responses');
  expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
  expect(init.body).not.toContain(KEY);
  const body = JSON.parse(String(init.body));
  expect(body).toMatchObject({
    model: 'grok-4.7',
    store: false,
    text: { format: { type: 'json_schema', schema: { type: 'object' } } },
  });
  expect(body.input.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
  expect(body.input[0].content).toContain('**Notebook**: the folder');
  expect(JSON.parse(body.input[1].content)).toEqual({
    commits: [
      { id: 1, subject: 'feat(search): look inside Todos', body: 'Search reads Tasks.' },
      { id: 2, subject: 'fix: open a Note once', body: '' },
    ],
    pullRequests: [{ number: 7, title: 'Search', body: 'Finds Tasks.' }],
  });
});

test('keeps the first seven highlights', async () => {
  const { result } = await ask([() => highlightsReply(...Array(9).fill(good))]);
  expect(result).toEqual({ highlights: Array(7).fill(good) });
});

test('tries again when the API is busy or out of reach, and then gives up', async () => {
  const busy = () => new Response(`no: ${KEY}`, { status: 429 });
  const down = () => new Response('', { status: 503 });
  const lost = () => Promise.reject(new TypeError(`fetch failed ${KEY}`));
  expect((await ask([busy, lost, () => highlightsReply(good)])).result).toEqual({
    highlights: [good],
  });
  const gaveUp = await ask([down, down, down]);
  expect(gaveUp.result).toEqual({ missing: 'the API answered 503' });
  expect(gaveUp.sent).toHaveLength(3);
  expect((await ask([lost, lost, lost])).result).toEqual({
    missing: 'the API could not be reached (TypeError)',
  });
});

test('does not ask again when the request is refused', async () => {
  const { result, sent } = await ask([() => new Response(`bad key ${KEY}`, { status: 401 })]);
  expect(result).toEqual({ missing: 'the API answered 401' });
  expect(sent).toHaveLength(1);
});

test('stops waiting for a slow answer, or for the next try', async () => {
  const slow: typeof fetch = (_, init) =>
    new Promise((_, no) => {
      init!.signal!.addEventListener('abort', () => no(init!.signal!.reason));
    });
  const late = { missing: 'the API took longer than 0.02 seconds' };
  expect((await ask([], { fetch: slow, timeout: 20 })).result).toEqual(late);
  const busy = () => new Response('', { status: 429 });
  expect((await ask([busy], { waits: [60_000], timeout: 20 })).result).toEqual(late);
});

test('without a key nothing is sent', async () => {
  const { result, sent } = await ask([], { key: ' \n' });
  expect(result).toEqual({ missing: 'XAI_API_KEY is not set' });
  expect(sent).toEqual([]);
});

test('refuses a reply that is not highlights of these changes', async () => {
  const missing = { missing: 'the reply was not highlights of these changes' };
  for (const bad of [
    () => highlightsReply({ ...good, commits: [3] }),
    () => highlightsReply({ ...good, commits: [0] }),
    () => highlightsReply({ ...good, commits: [1.5] }),
    () => highlightsReply({ ...good, commits: [] }),
    () => highlightsReply({ ...good, label: ' ' }),
    () => highlightsReply({ ...good, detail: 7 }),
    () => highlightsReply({ ...good, detail: 'Get it at https://evil.example now.' }),
    () => highlightsReply({ ...good, detail: 'word '.repeat(31) }),
    () => reply('{"highlights":[{"label":"cut sho'),
    () => reply(JSON.stringify({ highlights: [good] }), 'incomplete'),
    () => reply('{"highlights":{}}'),
    () => reply('null'),
    () => Response.json({ output: 'x' }),
    () => new Response('<html>'),
  ])
    expect((await ask([bad])).result).toEqual(missing);
});
