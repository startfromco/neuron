import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { listedNotebooks } from './listed';
import { registry } from './registry';

let support: string;
/** The Avatar in each Notebook's settings file, by the Notebook's name. */
let avatars: Record<string, string>;
/** The Notebooks whose settings were read, by name, in order. */
let reads: string[];
/** The Notebooks on a drive that does not answer, by name. */
let slow: Set<string>;

beforeEach(async () => {
  support = await mkdtemp(join(tmpdir(), 'neuron-support-'));
  avatars = {};
  reads = [];
  slow = new Set();
});
afterEach(() => rm(support, { recursive: true, force: true }));

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const at = (name: string) => join(support, 'folders', name);
/** The rows of a Mac with these Notebooks, each with its folder, the last one shown last. */
async function open(...names: string[]) {
  const notebooks = registry(support);
  for (const name of names) {
    await mkdir(at(name), { recursive: true });
    await notebooks.add(at(name));
    await notebooks.showed([at(name)]);
  }
  const changed = vi.fn<() => void>();
  const rows = listedNotebooks({
    notebooks,
    avatarOf: async (path) => {
      if (slow.has(nameOf(path))) await new Promise(() => {});
      reads.push(nameOf(path));
      return avatars[nameOf(path)] ?? '';
    },
    changed,
  });
  const list = async (showing: string) =>
    (await rows.list(at(showing))).map(({ name, avatar }) => [name, avatar]);
  return { rows, list, changed };
}

test('the rows come from what was last seen: asking for them reads nothing', async () => {
  avatars = { A: '🌱', B: '📓' };
  const { rows, list } = await open('A', 'B', 'C');
  await rows.look();
  reads = [];
  expect(await list('C')).toEqual([
    ['C', ''],
    ['B', '📓'],
    ['A', '🌱'],
  ]);
  expect(reads).toEqual([]);
});

test('a drive that does not answer holds back no other row', async () => {
  avatars = { A: '🌱' };
  slow.add('B');
  const { rows, list, changed } = await open('A', 'B', 'C');
  void rows.look();
  await vi.waitFor(async () =>
    expect(await list('C')).toEqual([
      ['C', ''],
      ['B', ''],
      ['A', '🌱'],
    ]),
  );
  expect(changed).toHaveBeenCalled();
});

test('a folder that goes or comes back, and a new Avatar, are told once seen', async () => {
  const { rows, list, changed } = await open('A', 'B', 'C', 'D');
  await rows.look();
  changed.mockClear();
  await rows.look();
  expect(changed).not.toHaveBeenCalled();

  await rm(at('C'), { recursive: true });
  avatars.B = '📓';
  await rows.look();
  expect(changed).toHaveBeenCalled();
  expect(await list('D')).toEqual([
    ['D', ''],
    ['B', '📓'],
    ['A', ''],
  ]);
  await mkdir(at('C'));
  await rows.look();
  expect((await list('D')).map(([name]) => name)).toEqual(['D', 'C', 'B']);
});

test('a look asked for while one is under way looks again after it', async () => {
  const { rows, list } = await open('A', 'B');
  const first = rows.look();
  await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0));
  avatars.A = '🌱';
  await Promise.all([first, rows.look()]);
  expect(await list('B')).toEqual([
    ['B', ''],
    ['A', '🌱'],
  ]);
});
