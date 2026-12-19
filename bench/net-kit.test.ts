import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { checksum, runNet, skip, writeNotebook } from './net-kit';

const made: string[] = [];
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'neuron-net-kit-'));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('two Notebooks with the same files byte for byte have the same checksum', async () => {
  const files = {
    'Plan.md': '# Plan\n',
    'Work/Ideas.md': 'ideas',
    'Work/pic.png': Buffer.from([0, 255]),
  };
  const [a, b] = [folder(), folder()];
  await writeNotebook(a, files);
  await writeNotebook(b, files);
  expect(await checksum(a)).toBe(await checksum(b));
});

test('a changed byte, a moved file or an added file changes the checksum; an empty Folder does not', async () => {
  const root = folder();
  await writeNotebook(root, { 'Plan.md': 'plan', 'Work/Ideas.md': 'ideas' });
  const before = await checksum(root);
  writeFileSync(join(root, 'Plan.md'), 'plaN');
  expect(await checksum(root)).not.toBe(before);
  writeFileSync(join(root, 'Plan.md'), 'plan');
  expect(await checksum(root)).toBe(before);
  await writeNotebook(root, { 'Archive/Work/Ideas.md': 'ideas' });
  rmSync(join(root, 'Work/Ideas.md'));
  expect(await checksum(root)).not.toBe(before);
  await writeNotebook(root, { 'Work/Ideas.md': 'ideas' });
  rmSync(join(root, 'Archive/Work/Ideas.md'));
  expect(await checksum(root)).toBe(before); // Archive/Work is left, empty
  await writeNotebook(root, { 'New.md': '' });
  expect(await checksum(root)).not.toBe(before);
});

test('moving bytes from one file to the next changes the checksum', async () => {
  const [a, b] = [folder(), folder()];
  await writeNotebook(a, { 'a.md': 'xy', 'b.md': '' });
  await writeNotebook(b, { 'a.md': 'x', 'b.md': 'y' });
  expect(await checksum(a)).not.toBe(await checksum(b));
});

test('the net reports each check and counts the ones that failed, carrying on past them', async () => {
  const lines: string[] = [];
  const failed = await runNet(
    [
      {
        name: 'Save',
        run: async (t) => {
          await t.check('typed text is on disk', async () => {});
          await t.check('Search finds it', async () => {
            throw new Error('no result');
          });
          await t.check('no Conflicted copy', async () => {});
        },
      },
      {
        name: 'Links',
        run: async () => {
          throw new Error('the app did not start');
        },
      },
    ],
    (line) => lines.push(line),
  );
  expect(failed).toBe(2);
  expect(lines).toEqual([
    'pass Save: typed text is on disk',
    'FAIL Save: Search finds it: no result',
    'pass Save: no Conflicted copy',
    'FAIL Links: the app did not start',
    '2 failed of 4',
  ]);
});

test('a check known to fail by an open issue is listed without failing the net, and its pass is a failure', async () => {
  const lines: string[] = [];
  const failed = await runNet(
    [
      {
        name: 'Trash',
        run: async (t) => {
          await t.check(
            'undo puts the Drawing back',
            async () => {
              throw new Error('bytes differ');
            },
            { known: '#176' },
          );
          await t.check('restore puts the Note back', async () => {}, { known: '#177' });
        },
      },
    ],
    (line) => lines.push(line),
  );
  expect(failed).toBe(1);
  expect(lines).toEqual([
    'known Trash: undo puts the Drawing back: bytes differ (#176)',
    'FAIL Trash: restore puts the Note back: passes now; remove its known mark for #177',
    '1 failed of 2, 1 known',
  ]);
});

test('a check that cannot run here is listed as skipped with its reason, not passed or failed', async () => {
  const lines: string[] = [];
  const failed = await runNet(
    [
      {
        name: 'Two windows',
        run: async (t) => {
          await t.check('switching Notebook', async () => skip('the app cannot be made frontmost'));
          await t.check('a change in one leaves the other alone', async () => {});
        },
      },
    ],
    (line) => lines.push(line),
  );
  expect(failed).toBe(0);
  expect(lines).toEqual([
    'skip Two windows: switching Notebook: the app cannot be made frontmost',
    'pass Two windows: a change in one leaves the other alone',
    '0 failed of 2, 1 skipped',
  ]);
});
