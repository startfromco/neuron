import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

let dir: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=a@b.c', ...args], {
    cwd: dir,
    encoding: 'utf8',
  }).trim();
const commit = (message: string) =>
  git('commit', '--quiet', '--allow-empty', '--no-verify', '--no-gpg-sign', '-m', message);
const tag = (name: string) => git('tag', '--no-sign', name);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'neuron-plan-'));
  git('init', '--quiet');
  mkdirSync(join(dir, 'packaging'));
  writeFileSync(join(dir, 'package.json'), '{ "version": "1.46.7" }');
  writeFileSync(join(dir, 'packaging', 'first-version.md'), 'Hello.\n');
  git('add', '.');
  commit('feat: first');
});
afterEach(() => rmSync(dir, { recursive: true }));

/** Plans a run started on `main`, by hand unless `env` says otherwise, as the workflow does. */
function plan(env: Record<string, string> = {}) {
  const output = `${dir}.output`;
  writeFileSync(output, '');
  const { status, stdout } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', resolve('scripts/plan.ts')],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REF: 'refs/heads/main',
        GITHUB_RUN_NUMBER: '12',
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: '',
        TRIAL: 'false',
        PAUSED: 'true',
        VERSION: '',
        KIND: 'Pre-release',
        WAITING: '',
        ...env,
      },
    },
  );
  const lines = readFileSync(output, 'utf8').split('\n').filter(Boolean);
  rmSync(output);
  const { version, previous, commit, trial, kind } = Object.fromEntries(
    lines.map((l) => l.split('=')),
  );
  return { status, said: stdout, version, previous, commit, trial, kind };
}
const friday = { GITHUB_EVENT_NAME: 'schedule', PAUSED: '', TRIAL: '', KIND: '' };
const release = { KIND: 'Release' };
const pullRequest = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/9/merge' };

test('fixes the version, the one before it and the commit once for the whole run', () => {
  tag('1.46.7');
  commit('feat: second');
  expect(plan(friday)).toMatchObject({
    status: 0,
    version: expect.stringMatching(/^1\.47\.0-pre\.\d{8}\.12$/),
    previous: '1.46.7',
    commit: git('rev-parse', 'HEAD'),
    trial: 'false',
    kind: 'Pre-release',
  });
});

test('the first version needs its notes written by hand', () => {
  expect(plan()).toMatchObject({
    status: 0,
    version: expect.stringMatching(/^1\.46\.7-pre\./),
    previous: '',
  });
  git('rm', '--quiet', 'packaging/first-version.md');
  commit('chore: drop it');
  const run = plan();
  expect(run).toMatchObject({ status: 1, version: undefined });
  expect(run.said).toContain('::error::there is no earlier version to compare to');
});

test('a paused Friday and a quiet week are skipped', () => {
  const paused = plan({ ...friday, PAUSED: 'true' });
  expect(paused).toMatchObject({ status: 0, version: undefined });
  expect(paused.said).toContain('PAUSE_PRERELEASE');
  tag('1.47.0-pre.20260101.3');
  commit('docs: explain');
  const quiet = plan(friday);
  expect(quiet).toMatchObject({ status: 0, version: undefined });
  expect(quiet.said).toContain('since 1.47.0-pre.20260101.3');
});

test('by hand, pausing does not count, and any new commit is enough', () => {
  tag('1.46.7');
  commit('feat: second');
  expect(plan()).toMatchObject({ status: 0, previous: '1.46.7' });
  tag('1.47.0-pre.20260101.3');
  commit('ci: change a workflow');
  expect(plan()).toMatchObject({
    version: expect.stringMatching(/^1\.47\.0-pre\./),
    previous: '1.47.0-pre.20260101.3',
  });
  expect(plan({ VERSION: '2.0.0' }).version).toMatch(/^2\.0\.0-pre\./);
});

test('by hand, the commit of the last version stops the run, whatever number it is given', () => {
  for (const last of ['1.47.0-pre.20260101.3', '1.47.0']) {
    tag(last);
    for (const VERSION of ['', '2.0.0']) {
      const run = plan({ VERSION });
      expect(run).toMatchObject({ status: 1, version: undefined });
      expect(run.said).toMatch(new RegExp(`::error::nothing to publish: .* ${last}`));
    }
    expect(plan({ TRIAL: 'true' })).toMatchObject({ status: 0, trial: 'true' });
  }
});

test('straight after a Release, a run by hand leads to the next patch', () => {
  tag('1.47.0');
  commit('chore(release): prepare 1.47.0');
  expect(plan().version).toMatch(/^1\.47\.1-pre\./);
});

test('a feature taken back before it came out counts for nothing', () => {
  tag('1.46.7');
  commit('feat: second');
  commit(`Revert "feat: second"\n\nThis reverts commit ${git('rev-parse', 'HEAD')}.`);
  expect(plan(friday)).toMatchObject({ status: 0, version: undefined });
  commit('fix: third');
  expect(plan(friday).version).toMatch(/^1\.46\.8-pre\./);
});

test('only main can publish; another branch can start a trial', () => {
  const branch = { GITHUB_REF: 'refs/heads/idea' };
  const run = plan(branch);
  expect(run).toMatchObject({ status: 1, version: undefined });
  expect(run.said).toContain('::error::only main can publish');
  expect(plan({ ...branch, TRIAL: 'true' })).toMatchObject({ status: 0, trial: 'true' });
});

test('a pull request is always a trial, even with nothing to release', () => {
  tag('1.46.7');
  commit('ci: change the workflow');
  expect(plan(pullRequest)).toMatchObject({
    status: 0,
    version: expect.stringMatching(/^1\.46\.8-pre\./),
    trial: 'true',
  });
});

test('a version given by hand is used when it is higher than every other', () => {
  tag('1.46.7');
  commit('feat: second');
  expect(plan({ VERSION: '2.0.0' }).version).toMatch(/^2\.0\.0-pre\./);
  const typo = plan({ VERSION: '-2.0' });
  expect(typo).toMatchObject({ status: 1, version: undefined });
  expect(typo.said).toContain('::error::not a plain version number: -2.0\n');
  tag('3.0.0-pre.20260101.3');
  commit('feat: third');
  const lower = plan({ VERSION: '2.0.0' });
  expect(lower).toMatchObject({ status: 1, version: undefined });
  expect(lower.said).toContain('is not higher than 3.0.0-pre.20260101.3');
});

test('a number given by hand is kept until a Release reaches it', () => {
  tag('1.46.7');
  commit('feat: second');
  tag('2.0.0-pre.20260101.3');
  commit('fix: third');
  expect(plan(friday).version).toMatch(/^2\.0\.0-pre\./);
  tag('2.0.0-pre.20260108.10');
  expect(plan(release).version).toBe('2.0.0');
  commit('feat!: fourth');
  tag('2.0.0');
  commit('fix: fifth');
  expect(plan(friday).version).toMatch(/^2\.0\.1-pre\./);
});

test('an old run started again cannot publish older code over newer', () => {
  const old = git('rev-parse', 'HEAD');
  commit('feat: second');
  tag('1.46.7-pre.20260101.13');
  git('checkout', '--quiet', old);
  const run = plan();
  expect(run).toMatchObject({ status: 1, version: undefined });
  expect(run.said).toContain('does not hold the code of 1.46.7-pre.20260101.13');
});

test('a Release is the code of the latest Pre-release, whatever main holds', () => {
  tag('1.46.7');
  commit('feat: second');
  tag('1.47.0-pre.20260101.3');
  commit('fix: third');
  tag('1.47.0-pre.20260108.10');
  const promoted = git('rev-parse', 'HEAD');
  commit('feat!: fourth');
  expect(plan(release)).toMatchObject({
    status: 0,
    version: '1.47.0',
    previous: '1.46.7',
    commit: promoted,
    trial: 'false',
    kind: 'Release',
  });
  expect(plan({ ...release, VERSION: '2.0.0' })).toMatchObject({
    version: '2.0.0',
    commit: promoted,
  });
  for (const VERSION of ['1.46.8', '1.47.0-pre.20260108.10', 'next'])
    expect(plan({ ...release, VERSION })).toMatchObject({ status: 1, version: undefined });
});

test('a Pre-release tagged on code that is not on main stops the run', () => {
  tag('1.47.0-pre.20260101.3');
  git('checkout', '--quiet', '-b', 'elsewhere');
  commit('feat: never reviewed');
  tag('99.0.0-pre.20260108.4');
  git('checkout', '--quiet', '-');
  commit('feat: second');
  for (const env of [release, friday]) {
    const run = plan(env);
    expect(run).toMatchObject({ status: 1, version: undefined });
    expect(run.said).toMatch(/::error::.* does not hold the code of 99\.0\.0-pre\.20260108\.4/);
  }
});

test('the first Release has nothing before it, and needs its notes written by hand', () => {
  tag('1.46.7-pre.20260101.3');
  commit('feat: second');
  expect(plan(release)).toMatchObject({ status: 0, version: '1.46.7', previous: '' });
});

test('there is nothing to promote without a Pre-release newer than the last Release', () => {
  for (const VERSION of ['', '2.0.0']) {
    const none = plan({ ...release, VERSION });
    expect(none).toMatchObject({ status: 1, version: undefined });
    expect(none.said).toContain('::error::there is no Pre-release to promote');
  }
  tag('1.46.7-pre.20260101.3');
  tag('1.46.7');
  commit('feat: second');
  const run = plan(release);
  expect(run).toMatchObject({ status: 1, version: undefined });
  expect(run.said).toContain('none is newer than 1.46.7');
});

test('nothing is published while the draft of a Release waits', () => {
  tag('1.46.7');
  commit('feat: second');
  const waiting = { WAITING: '1.47.0' };
  const skipped = plan({ ...friday, ...waiting });
  expect(skipped).toMatchObject({ status: 0, version: undefined });
  expect(skipped.said).toMatch(/::notice::Skipped: .*draft of 1\.47\.0/);
  tag('1.47.0-pre.20260101.3');
  for (const env of [waiting, { ...release, ...waiting }]) {
    const stopped = plan(env);
    expect(stopped).toMatchObject({ status: 1, version: undefined });
    expect(stopped.said).toMatch(/::error::.*draft of 1\.47\.0/);
    expect(plan({ ...env, TRIAL: 'true' })).toMatchObject({ status: 0, trial: 'true' });
  }
});

test('Pre-releases after a Release count from it, though main had moved on', () => {
  tag('1.46.7');
  commit('feat: second');
  tag('1.47.0-pre.20260101.3');
  const promoted = git('rev-parse', 'HEAD');
  commit('fix: third');
  git('tag', '--no-sign', '1.47.0', promoted);
  commit('chore(release): prepare 1.47.0');
  expect(plan()).toMatchObject({
    version: expect.stringMatching(/^1\.47\.1-pre\./),
    previous: '1.47.0',
  });
});
