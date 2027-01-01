import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'neuron-notes-'));
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=a@b.c', ...args], { cwd: dir });

beforeAll(() => {
  git('init', '--quiet');
  for (const message of ['feat: first', 'fix(editor): second', 'docs: third'])
    git('commit', '--quiet', '--allow-empty', '--no-verify', '--no-gpg-sign', '-m', message);
  git('tag', '--no-sign', '1.0.0', 'HEAD~2');
  writeFileSync(join(dir, 'first.md'), 'Hello.\n');
});
afterAll(() => rmSync(dir, { recursive: true }));

/** Runs the command in the test's own repo, with no key, as a workflow step would. */
function notes(...args: string[]) {
  const output = join(dir, 'output');
  writeFileSync(output, '');
  const { XAI_API_KEY: _, ...env } = process.env;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', resolve('scripts/notes.ts'), ...args],
    { cwd: dir, encoding: 'utf8', env: { ...env, GITHUB_OUTPUT: output } },
  );
  return { status, stdout, stderr, output: readFileSync(output, 'utf8') };
}

test('without a key it writes the plain list and tells the workflow the highlights are missing', () => {
  const run = notes('--version', '1.0.1', '--from', '1.0.0', '--to', 'HEAD');
  expect(run.status).toBe(0);
  expect(run.stdout).toMatch(
    /^\*\*1\.0\.1\*\* · 1 change from 1 contributor\n\n### Fixes\n\n- \*\*editor:\*\* second \(\w{7}\)\n\n\[Compare/,
  );
  expect(run.stderr).toContain(
    'no highlights, so the notes hold the plain list: XAI_API_KEY is not',
  );
  expect(run.output).toBe('highlights=missing\n');
});

test('a first version needs hand-written highlights, and lists no changes', () => {
  const without = notes('--version', '1.0.0', '--from', '', '--to', 'HEAD');
  expect(without).toMatchObject({ status: 1, stdout: '', output: '' });
  expect(without.stderr).toContain('no earlier version to compare to');
  const run = notes('--version', '1.0.0', '--to', 'HEAD', '--highlights', 'first.md');
  expect(run).toMatchObject({
    status: 0,
    stdout: '**1.0.0**\n\nHello.\n',
    output: 'highlights=ok\n',
  });
});

test('names a ref that does not exist', () => {
  const run = notes('--version', '1.0.1', '--from', '--output=x', '--to', 'HEAD');
  expect(run.status).toBe(1);
  const gone = notes('--version', '1.0.1', '--from=0.9.9', '--to', 'HEAD');
  expect(gone).toMatchObject({ status: 1, stdout: '' });
  expect(gone.stderr).toContain('no such commit: 0.9.9');
});
