import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

const SUM = 'ab'.repeat(32);
let dir: string;
let release: { draft: boolean; prerelease: boolean; assets: { name: string; digest: string }[] };
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=a@b.c', ...args], { cwd: dir });
const commit = (message: string) =>
  git('commit', '--quiet', '--allow-empty', '--no-verify', '--no-gpg-sign', '-m', message);
const tag = (name: string) => git('tag', '--no-sign', name);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'neuron-after-'));
  // Answers `gh api repos/a/b/releases/tags/1.47.0` alone.
  writeFileSync(
    join(dir, 'gh'),
    `#!/bin/sh\n[ "$*" = "api repos/a/b/releases/tags/1.47.0" ] && cat "${dir}/release.json"\n`,
  );
  chmodSync(join(dir, 'gh'), 0o755);
  git('init', '--quiet');
  commit('feat: first');
  tag('1.47.0-pre.20270108.11');
  commit('fix: second');
  tag('1.47.0-pre.20270115.12');
  tag('1.47.0');
  release = {
    draft: false,
    prerelease: false,
    assets: [
      { name: 'other.zip', digest: 'sha256:no' },
      { name: 'Neuron-1.47.0-arm64.zip', digest: `sha256:${SUM}` },
    ],
  };
});
afterEach(() => rmSync(dir, { recursive: true }));

function plan(TAG = '1.47.0') {
  const output = join(dir, 'output');
  writeFileSync(output, '');
  writeFileSync(join(dir, 'release.json'), JSON.stringify(release));
  const { status, stdout } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', resolve('scripts/after-release.ts')],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'a/b',
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: '',
        TAG,
      },
    },
  );
  const lines = readFileSync(output, 'utf8').split('\n').filter(Boolean);
  const { version, sha256, casks } = Object.fromEntries(lines.map((l) => l.split('=')));
  return { status, said: stdout, version, sha256, casks };
}

test('a published Release goes to both casks, with the checksum GitHub has for its zip', () => {
  expect(plan()).toMatchObject({
    status: 0,
    version: '1.47.0',
    sha256: SUM,
    casks: '["neuron","neuron@pre"]',
  });
});

test('neuron@pre stays when the newest Pre-release has code the Release lacks', () => {
  commit('feat: third');
  tag('1.47.0-pre.20270122.14');
  const run = plan();
  expect(run).toMatchObject({ status: 0, version: '1.47.0', casks: '["neuron"]' });
  expect(run.said).toMatch(/::warning::neuron@pre stays .*1\.47\.0-pre\.20270122\.14/);
});

test('anything but a public Release is ignored', () => {
  const ignored = { status: 0, said: expect.stringContaining('::notice::'), version: undefined };
  for (const name of ['1.47.0-pre.20270115.12', 'v1.47.0', 'nightly'])
    expect(plan(name)).toMatchObject(ignored);
  release.prerelease = true;
  expect(plan()).toMatchObject(ignored);
  Object.assign(release, { draft: true, prerelease: false });
  expect(plan()).toMatchObject(ignored);
});

test('stops when git cannot answer, rather than move neuron@pre on a guess', () => {
  rmSync(join(dir, '.git'), { recursive: true });
  expect(plan()).toMatchObject({
    status: 1,
    said: expect.stringContaining('::error::'),
    version: undefined,
  });
});

test('a Release of code that is not on main stops', () => {
  git('checkout', '--quiet', '--detach');
  commit('feat: never reviewed');
  git('tag', '--no-sign', '--force', '1.47.0');
  git('checkout', '--quiet', '-');
  expect(plan()).toMatchObject({
    status: 1,
    said: expect.stringContaining('::error::1.47.0 is not on main'),
    version: undefined,
  });
});

test('a Release without its zip stops', () => {
  release.assets.pop();
  const run = plan();
  expect(run).toMatchObject({ status: 1, version: undefined });
  expect(run.said).toContain('::error::1.47.0 has no Neuron-1.47.0-arm64.zip');
});
