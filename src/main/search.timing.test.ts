import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { fastest } from '../shared/fastest';
import { MATCH_END, MATCH_START } from '../shared/notebook';
import { readTree } from './notebook';
import { searchIndex } from './search';

let notebook: string;
let support: string;
let index: ReturnType<typeof searchIndex>;

beforeEach(async () => {
  notebook = await mkdtemp(join(tmpdir(), 'neuron-notebook-'));
  support = await mkdtemp(join(tmpdir(), 'neuron-support-'));
});

afterEach(async () => {
  index?.close();
  await rm(notebook, { recursive: true, force: true });
  await rm(support, { recursive: true, force: true });
});

test('a 1 MB Note matching a word on every line still gets its excerpt within the budget', async () => {
  await writeFile(
    join(notebook, 'Long.md'),
    `${'sun over the quiet water and the long road home\n'.repeat(20_000)}the quiet lantern glows\n`,
  );
  index = searchIndex(join(support, 'search.db'), notebook);
  await index.sync(await readTree(notebook));

  let hit: ReturnType<typeof index.search>['hits'][number] | undefined;
  const took = fastest(200, () => {
    [hit] = index.search('s', 0).hits;
  });
  expect(took).toBeLessThan(200); // FTS5's snippet() took 1.6 s here
  expect(hit!.excerpt).toContain(`${MATCH_START}sun${MATCH_END} over the quiet water`);
  expect(hit!.excerpt.length).toBeLessThan(200);
  expect(index.search('quiet lant', 0).hits[0]!.excerpt).toContain(
    `the ${MATCH_START}quiet${MATCH_END} ${MATCH_START}lantern${MATCH_END} glows`,
  );
});
