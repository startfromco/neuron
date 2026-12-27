import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MATCH_END, MATCH_START } from '../shared/notebook';
import { readTree } from './notebook';
import { searchIndex } from './search';
import { contentHash } from './watch';

let notebook: string;
let file: string;
let index: ReturnType<typeof searchIndex>;

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-notebook-'));
  file = join(await mkdtemp(join(tmpdir(), 'neuron-support-')), 'search.db');
});

afterEach(async () => {
  index?.close();
  await rm(notebook, { recursive: true, force: true });
  await rm(join(file, '..'), { recursive: true, force: true });
});

async function put(path: string, content: string, modified?: Date) {
  await mkdir(join(notebook, path, '..'), { recursive: true });
  await writeFile(join(notebook, path), content);
  if (modified) await utimes(join(notebook, path), modified, modified);
}

async function indexed() {
  index = searchIndex(file, notebook);
  await index.sync(await readTree(notebook));
  return index;
}

const paths = (query: string) => index.search(query, 0).hits.map((hit) => hit.path);

test('finds Notes by Title, body and Tags, but not by unknown Properties', async () => {
  await put('Garden plan.md', 'Nothing else.');
  await put('Projects/Notes.md', 'The river runs past the window.');
  await put(
    'Block.md',
    '---\ncreated: 2026-01-01\ntags:\n  - travel\n  - work/hiring\n---\n\nText.',
  );
  await put('Inline.md', '---\ntags: [lantern, orbit]\n---\nText.');
  await put('Single.md', '---\ntags: harbour\nauthor: secretauthor\n---\nText.');
  await indexed();

  expect(paths('garden')).toEqual(['Garden plan.md']);
  expect(paths('river window')).toEqual(['Projects/Notes.md']);
  expect(paths('hiring')).toEqual(['Block.md']);
  expect(paths('orbit')).toEqual(['Inline.md']);
  expect(paths('harbour')).toEqual(['Single.md']);
  expect(paths('secretauthor')).toEqual([]);
  expect(paths('created')).toEqual([]);
});

test('ignores case and accents; no mid-word matching or stemming; the last word is a beginning', async () => {
  await put('Café.md', 'Planning the RÉSUMÉ.');
  await indexed();

  expect(paths('cafe resume')).toEqual(['Café.md']);
  expect(paths('plann')).toEqual(['Café.md']);
  expect(paths('plan resume')).toEqual([]); // "plan" is not the last word, so it must be whole
  expect(paths('lanning')).toEqual([]);
  expect(paths('"planning the"')).toEqual(['Café.md']);
  expect(paths('"the planning"')).toEqual([]);
});

test('ranks Notes with the words in the Title first, then by body match, newer first on a tie', async () => {
  await put('Old body.md', 'signal', new Date('2026-01-01'));
  await put('New body.md', 'signal', new Date('2026-06-01'));
  await put('Signal.md', 'nothing', new Date('2025-01-01'));
  await put('Dense.md', 'signal signal signal signal', new Date('2025-01-01'));
  await indexed();

  expect(paths('signal')).toEqual(['Signal.md', 'Dense.md', 'New body.md', 'Old body.md']);
});

test('marks matched words in the Title and in a one-line excerpt around the best match', async () => {
  await put(
    'Quiet harbour.md',
    `${'filler '.repeat(40)}the quiet lantern glows${' filler'.repeat(40)}`,
  );
  await indexed();

  const [hit] = index.search('lantern', 0).hits;
  expect(hit!.title).toBe('Quiet harbour');
  expect(hit!.excerpt).toContain(`the quiet ${MATCH_START}lantern${MATCH_END} glows`);
  expect(hit!.excerpt.length).toBeLessThan(200);
  expect(index.search('quiet', 0).hits[0]!.title).toBe(`${MATCH_START}Quiet${MATCH_END} harbour`);
});

test('a 1 MB Note matching a word on every line still gets its excerpt within the budget', async () => {
  await put(
    'Long.md',
    `${'sun over the quiet water and the long road home\n'.repeat(20_000)}the quiet lantern glows\n`,
  );
  await indexed();

  // Best of up to 10 runs: the rest of the suite in parallel slows a run but never speeds one.
  let took = Infinity;
  let hit: ReturnType<typeof index.search>['hits'][number] | undefined;
  for (let run = 0; run < 10 && took >= 200; run++) {
    const start = performance.now();
    [hit] = index.search('s', 0).hits;
    took = Math.min(took, performance.now() - start);
  }
  expect(took).toBeLessThan(200); // FTS5's snippet() took 1.6 s here
  expect(hit!.excerpt).toContain(`${MATCH_START}sun${MATCH_END} over the quiet water`);
  expect(hit!.excerpt.length).toBeLessThan(200);
  expect(index.search('quiet lant', 0).hits[0]!.excerpt).toContain(
    `the ${MATCH_START}quiet${MATCH_END} ${MATCH_START}lantern${MATCH_END} glows`,
  );
});

test('gives the best 50, then the next ones from an offset', async () => {
  for (let i = 0; i < 60; i++) await put(`Note ${i}.md`, 'paper');
  await indexed();

  expect(index.search('paper', 0).hits).toHaveLength(50);
  expect(index.search('paper', 50).hits).toHaveLength(10);
  expect(index.search('', 0).hits).toEqual([]);
});

test('follows moved Notes without reading them, retitling a renamed one; a Note it never had is read', async () => {
  await put('Plan.md', 'meeting');
  await put('Work/Goals.md', 'review');
  await put('Late.md', 'harbour');
  await indexed();
  // Only the files Search never had are on disk at their new paths: the others must not be read.
  await rm(join(notebook, 'Plan.md'));
  await rm(join(notebook, 'Work/Goals.md'));
  await put('Inbox/Late.md', 'harbour');
  index.drop('Late.md');

  await index.apply({
    moved: [
      ['Plan.md', 'Inbox/Plan.md'],
      ['Work/Goals.md', 'Inbox/Aims.md'],
      ['Late.md', 'Inbox/Late.md'],
    ],
  });
  expect(paths('meeting')).toEqual(['Inbox/Plan.md']);
  expect(paths('review')).toEqual(['Inbox/Aims.md']);
  expect(paths('aims')).toEqual(['Inbox/Aims.md']);
  expect(paths('goals')).toEqual([]);
  expect(paths('harbour')).toEqual(['Inbox/Late.md']);
});

test('reindexes many Notes in one go', async () => {
  await put('a.md', 'meeting');
  await put('b.md', 'meeting');
  await indexed();
  await put('a.md', 'review');
  await rm(join(notebook, 'b.md'));
  await put('c.md', 'review');
  await index.apply({ changed: ['a.md', 'b.md', 'c.md'] });
  expect(paths('meeting')).toEqual([]);
  expect(paths('review').sort()).toEqual(['a.md', 'c.md']);
});

test('remembers the contents it last saw of each Note, for the change detector', async () => {
  await put('Plan.md', 'meeting');
  await put('Projects/Deep/Site.md', 'site');
  await indexed();
  expect(index.hashOf('Plan.md')).toBe(contentHash('meeting'));
  expect(index.under('Projects')).toEqual(['Projects/Deep/Site.md']);
  expect(index.under('Proj')).toEqual([]);

  await put('Plan.md', 'review');
  await index.apply({ changed: ['Plan.md'] });
  expect(index.hashOf('Plan.md')).toBe(contentHash('review'));

  await rm(join(notebook, 'Plan.md'));
  await index.apply({ changed: ['Plan.md'] });
  expect(index.hashOf('Plan.md')).toBeUndefined();
});

test('rebuilds cleanly from the files when the database is deleted or broken', async () => {
  await put('Plan.md', 'meeting');
  await indexed();
  index.close();

  await rm(file);
  await indexed();
  expect(paths('meeting')).toEqual(['Plan.md']);
  index.close();

  await writeFile(file, 'not a database at all, just some text that is long enough');
  await indexed();
  expect(paths('meeting')).toEqual(['Plan.md']);
});

test('answers with what it has so far while the first indexing runs', async () => {
  for (let i = 0; i < 450; i++) await put(`Note ${i}.md`, 'window');
  index = searchIndex(file, notebook);
  const seen: unknown[] = [];
  await index.sync(await readTree(notebook), () => {
    const { indexing } = index.search('window', 0);
    seen.push(indexing && indexing.done < indexing.total);
  });

  expect(seen.filter(Boolean).length).toBeGreaterThan(0);
  expect(index.search('window', 0).indexing).toBeNull();
});

test('#tag limits results to Notes with that Tag, from Frontmatter or the body; two Tags mean both', async () => {
  await put('Front.md', '---\ntags: [work, Home]\n---\nplan');
  await put('Body.md', 'plan for #Work today');
  await put('Hiring.md', '---\ntags: [work/hiring]\n---\nplan');
  await put('Words.md', 'plan the work');
  await indexed();

  expect(paths('plan #work').sort()).toEqual(['Body.md', 'Front.md']);
  expect(paths('#work #home plan')).toEqual(['Front.md']);
  expect(paths('#work/hiring')).toEqual(['Hiring.md']);
  expect(paths('#hiring')).toEqual([]);
  expect(paths('#work missing')).toEqual([]);
});

test('#tag alone lists every Note with that Tag, newest first, with the start of the body', async () => {
  await put('Old.md', '#idea first thought', new Date('2026-01-01'));
  await put('New.md', '---\ntags: [idea]\n---\nsecond thought', new Date('2026-06-01'));
  await put('Mid.md', 'third #idea', new Date('2026-03-01'));
  await put('Other.md', 'no tag', new Date('2026-09-01'));
  await indexed();

  expect(paths('#idea')).toEqual(['New.md', 'Mid.md', 'Old.md']);
  const [hit] = index.search('#idea', 0).hits;
  expect(hit).toEqual({ path: 'New.md', title: 'New', excerpt: 'second thought' });
});

test('a saved Note drops the Tags it no longer has', async () => {
  await put('Plan.md', '#work');
  await indexed();
  await put('Plan.md', '#home');
  await index.apply({ changed: ['Plan.md'] });
  expect(paths('#work')).toEqual([]);
  expect(paths('#home')).toEqual(['Plan.md']);
});

test('archived Notes are indexed but kept apart: counted with the first page, listed only on request', async () => {
  await put('Garden.md', 'Roses in the garden.');
  await put('.archive/Old/Garden notes.md', 'An old garden. #plants');
  await put('.archive/Seeds.md', 'Garden seeds.');
  index = searchIndex(file, notebook);
  const tree = await readTree(notebook);
  await index.sync({
    ...tree,
    children: [...tree.children, await readTree(notebook, [], '.archive')],
  });
  const first = index.search('garden', 0, '.archive');
  expect(first.hits.map((hit) => hit.path)).toEqual(['Garden.md']);
  expect(first.archived).toBe(2);
  expect(index.search('garden', 0, '.archive', true).hits.map((hit) => hit.path)).toEqual([
    '.archive/Old/Garden notes.md',
    '.archive/Seeds.md',
  ]);
  expect(index.search('#plants', 0, '.archive')).toMatchObject({ hits: [], archived: 1 });
  expect(index.search('roses', 0, '.archive').archived).toBe(0);
});

test('lists the bookmarked Notes, and follows a Bookmark added or removed since; an old favourite line is not one', async () => {
  await put('Plain.md', 'Text.');
  await put('Projects/Liked.md', '---\nbookmark: true\n---\nText.');
  await put('Odd.md', '---\nbookmark: false\n---\nText.');
  await put('Old.md', '---\nfavourite: true\n---\nText.');
  await indexed();
  expect(index.bookmarks()).toEqual(['Projects/Liked.md']);

  await put('Plain.md', '---\nbookmark: true\n---\nText.');
  await put('Projects/Liked.md', 'Text.');
  await index.apply({ changed: ['Plain.md'] });
  await index.apply({ changed: ['Projects/Liked.md'] });
  expect(index.bookmarks()).toEqual(['Plain.md']);
});

test('lists the Notebook’s Tags once each, lower-cased, from Frontmatter and the body', async () => {
  await put('A.md', '---\ntags: [neuron]\n---\nText.');
  await put('B.md', '---\ntags: [Neuron]\n---\nText.');
  await put('C.md', 'A thought. #idea');
  await indexed();

  expect(index.tags()).toEqual(['idea', 'neuron']);
});

/** A Todo's file holding `tasks`, each a Task title or a whole Task. */
const todoText = (
  tasks: (string | Record<string, unknown>)[],
  rest: Record<string, unknown> = {},
) =>
  JSON.stringify({
    type: 'neuron-todo',
    version: 1,
    ...rest,
    tasks: tasks.map((task, i) => ({
      id: `t${i}`,
      created: '2026-12-25T10:12',
      ...(typeof task === 'string' ? { title: task } : task),
    })),
  });

test('finds a Todo by its Title and by the text of its Tasks, Open and Completed, never by its JSON', async () => {
  await put(
    'Moving house.todo',
    todoText([
      { title: 'Renew passport', details: 'Photos are in the drawer' },
      { title: 'Give notice on the flat', completed: '2026-12-26T09:00' },
    ]),
  );
  await put('Sketch.excalidraw', '{"type":"excalidraw","elements":["passport"]}');
  await indexed();

  expect(paths('moving')).toEqual(['Moving house.todo']);
  expect(paths('passport')).toEqual(['Moving house.todo']);
  expect(paths('drawer')).toEqual(['Moving house.todo']);
  expect(paths('notice')).toEqual(['Moving house.todo']);
  expect(paths('neuron')).toEqual([]);
  expect(paths('created')).toEqual([]);
  const [hit] = index.search('drawer', 0).hits;
  expect(hit!.title).toBe('Moving house');
  expect(hit!.excerpt).toContain(`${MATCH_START}drawer${MATCH_END}`);
});

test("finds a Todo by a Subtask's title and by the name of a Task's Attachment, each its own excerpt", async () => {
  await put(
    'Moving house.todo',
    todoText([
      {
        title: 'Collect boxes',
        subtasks: [
          { id: 'a', title: 'Ten large' },
          { id: 'b', title: 'Two rolls of tape', completed: '2026-12-26T09:00' },
        ],
      },
      { title: 'Give notice', attachments: ['tenancy-agreement.pdf'] },
    ]),
  );
  await indexed();
  expect(paths('subtasks')).toEqual([]);
  expect(paths('attachments')).toEqual([]);
  expect(index.search('tape', 0).hits[0]!.excerpt).toBe(
    `Two rolls of ${MATCH_START}tape${MATCH_END}`,
  );
  expect(index.search('tenancy', 0).hits[0]!.excerpt).toMatch(
    new RegExp(`^${MATCH_START}tenancy${MATCH_END}-agreement`),
  );
  // What a person sees on the chip, typed as it stands.
  expect(paths('tenancy-agreement.pdf')).toEqual(['Moving house.todo']);
});

test("a Todo's excerpt is the matching Task alone, its title or its Details", async () => {
  await put(
    'Moving house.todo',
    todoText([
      'Measure the new kitchen',
      { title: 'Renew passport', details: 'Photos are in the drawer' },
      'Book the van',
    ]),
  );
  await indexed();
  expect(index.search('passport', 0).hits[0]!.excerpt).toBe(
    `Renew ${MATCH_START}passport${MATCH_END}`,
  );
  expect(index.search('drawer', 0).hits[0]!.excerpt).toBe(
    `Photos are in the ${MATCH_START}drawer${MATCH_END}`,
  );
  // Found by its Title alone: the first Task stands for it.
  expect(index.search('moving', 0).hits[0]!.excerpt).toBe('Measure the new kitchen');
});

test('a Todo is found by its Tags and listed among the Bookmarks; a Tag typed in a Task is not one', async () => {
  await put('Moving house.todo', todoText(['Call #agency'], { tags: ['Home'], bookmark: true }));
  await put('Errands.todo', todoText(['Post the keys']));
  await indexed();

  expect(paths('#home')).toEqual(['Moving house.todo']);
  expect(paths('#agency')).toEqual([]);
  expect(index.tags()).toEqual(['home']);
  expect(index.bookmarks()).toEqual(['Moving house.todo']);
});

test("keeps each Todo's Scheduled tasks: its Open tasks with a Due date", async () => {
  await put(
    'Moving house.todo',
    todoText([
      { title: 'Book the van', due: '2026-12-26' },
      'Cancel the broadband',
      { title: 'Water the plants', due: '2026-12-28T09:00', repeat: { every: 1, unit: 'day' } },
      { title: 'Give notice', due: '2026-12-20', completed: '2026-12-21T09:00' },
    ]),
  );
  await put('Errands.todo', todoText(['Post the keys']));
  await indexed();

  expect(index.scheduled()).toEqual({
    'Moving house.todo': [
      { id: 't0', title: 'Book the van', due: '2026-12-26' },
      {
        id: 't2',
        title: 'Water the plants',
        due: '2026-12-28T09:00',
        repeat: { every: 1, unit: 'day' },
      },
    ],
  });
});

test('the Scheduled tasks of a Todo that failed its check are marked, as they cannot be completed', async () => {
  const later = { type: 'neuron-todo', version: 2, tasks: [{ title: 'Call', due: '2026-12-28' }] };
  await put('Later.todo', JSON.stringify(later));
  await indexed();

  expect(index.scheduled()).toEqual({
    'Later.todo': [{ id: 'task-0', title: 'Call', due: '2026-12-28', locked: true }],
  });
});

test('a Todo that cannot be read as one is listed by its Title alone', async () => {
  await put('Broken.todo', 'not json about passports');
  await indexed();

  expect(paths('broken')).toEqual(['Broken.todo']);
  expect(paths('passports')).toEqual([]);
});

test('links() returns only Notes that hold Links, omitting linkless Notes and Todos', async () => {
  await put('Has.md', 'See [[Target]].');
  await put('Plain.md', 'No links here.');
  await put('List.todo', todoText(['Task mentioning [[Target]]']));
  await indexed();

  expect(index.links()).toEqual(new Map([['Has.md', ['Target']]]));

  index.saved('Has.md', Date.now(), 'Links removed.');
  expect(index.links()).toEqual(new Map());
});
