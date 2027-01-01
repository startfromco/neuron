import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

/**
 * Stands in for `gh api` on a repo's contents, as GitHub's REST API documents them: a write names the blob it
 * replaces, and gets a 409 when that is no longer the one there. `moves` are writes by others, each landing just
 * before one of ours.
 */
const GH = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(3);
const state = JSON.parse(fs.readFileSync(process.env.GITHUB_STUB, 'utf8'));
const done = (code, body) => {
  fs.writeFileSync(process.env.GITHUB_STUB, JSON.stringify(state));
  if (body) console.log(JSON.stringify(body));
  process.exit(code);
};
const refuse = (status, message) => {
  console.error('gh: ' + message + ' (HTTP ' + status + ')');
  done(1, { message, status: String(status) });
};
const sha = (text) => require('node:crypto').createHash('sha1').update(text).digest('hex');
const [, repo, file] = /^repos\\/([^/]+\\/[^/]+)\\/contents\\/([^?]+)/.exec(args.find((a) => a.startsWith('repos/')));
const key = repo + ':' + file;
if (!args.includes('PUT')) {
  if (!(key in state.files)) refuse(404, 'Not Found');
  done(0, { content: Buffer.from(state.files[key]).toString('base64').replace(/.{60}/g, '$&\\n'), sha: sha(state.files[key]) });
}
if (state.moves.length) state.files[key] = state.moves.shift();
const put = JSON.parse(fs.readFileSync(0, 'utf8'));
if (put.branch !== 'main') refuse(422, 'wrong branch');
if (put.sha !== sha(state.files[key])) refuse(409, file + ' does not match ' + put.sha);
state.files[key] = Buffer.from(put.content, 'base64').toString();
state.commits.push(put.message);
done(0, { commit: { html_url: 'https://github.com/' + repo + '/commit/1' } });
`;

const SUM = 'ab'.repeat(32);
const ZERO = '0'.repeat(64);
const PRE = 'startfromco/homebrew-tap:Casks/neuron@pre.rb';
const CASK = 'startfromco/homebrew-tap:Casks/neuron.rb';
const PACKAGE = 'startfromco/neuron:package.json';
const cask = (version: string, sha256 = ZERO) => `# Do not edit the \`version\` line.
cask "neuron" do
  version "${version}"
  sha256 "${sha256}"

  url "https://example.com/#{version}/Neuron-#{version}-arm64.zip"
  desc "Nothing that “changes”"
end
`;
const pkg = (version: string) =>
  `{\n  "name": "neuron",\n  "version": "${version}",\n  "engines": {\n    "version": "9.9.9"\n  }\n}\n`;

let dir: string;
let github: { files: Record<string, string>; moves: string[]; commits: string[] };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'neuron-record-'));
  writeFileSync(join(dir, 'gh'), GH);
  chmodSync(join(dir, 'gh'), 0o755);
  github = {
    files: {
      [PRE]: cask('1.46.7-pre.20270101.0'),
      [CASK]: cask('1.46.7'),
      [PACKAGE]: pkg('1.46.7'),
    },
    moves: [],
    commits: [],
  };
});
afterEach(() => rmSync(dir, { recursive: true }));

function record(target: string, version: string, env: Record<string, string> = {}) {
  const state = join(dir, 'state.json');
  writeFileSync(state, JSON.stringify(github));
  const [repo, file] = target.split(':');
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', resolve('scripts/record-version.ts')],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_STUB: state,
        GITHUB_STEP_SUMMARY: '',
        REPO: repo!,
        FILE: file!,
        VERSION: version,
        SHA256: SUM,
        TRIAL: 'false',
        ...env,
      },
    },
  );
  github = JSON.parse(readFileSync(state, 'utf8'));
  return { status, said: stdout + stderr };
}

test('a cask gets the version and its checksum, and nothing else in it changes', () => {
  expect(record(PRE, '1.47.0-pre.20270115.12')).toMatchObject({ status: 0 });
  expect(github.files[PRE]).toBe(cask('1.47.0-pre.20270115.12', SUM));
  expect(github.commits).toEqual(['chore: update neuron@pre to 1.47.0-pre.20270115.12']);
});

test('package.json gets the version alone', () => {
  expect(record(PACKAGE, '1.47.0', { SHA256: '' })).toMatchObject({ status: 0 });
  expect(github.files[PACKAGE]).toBe(pkg('1.47.0'));
  expect(github.commits).toEqual(['chore(release): prepare 1.47.0']);
});

test('does nothing when the version is already there', () => {
  expect(record(PACKAGE, '1.46.7').said).toContain('::notice::');
  github.files[CASK] = cask('1.47.0', SUM);
  expect(record(CASK, '1.47.0')).toMatchObject({ status: 0 });
  expect(github.commits).toEqual([]);
});

test('a cask that waited with a placeholder checksum gets the real one', () => {
  expect(record(CASK, '1.46.7')).toMatchObject({ status: 0 });
  expect(github.files[CASK]).toBe(cask('1.46.7', SUM));
});

test('a late re-run never goes back to an older version', () => {
  github.files[PRE] = cask('1.47.0', ZERO);
  github.files[PACKAGE] = pkg('1.48.0');
  const late = record(PRE, '1.47.0-pre.20270115.12');
  expect(late).toMatchObject({ status: 0, said: expect.stringContaining('already at 1.47.0') });
  expect(record(PACKAGE, '1.47.0')).toMatchObject({ status: 0 });
  expect(github.commits).toEqual([]);
});

test('tries again from the new text when someone else changed the file', () => {
  const theirs = cask('1.46.7').replace('Nothing', 'Something');
  github.moves = [theirs];
  expect(record(CASK, '1.47.0')).toMatchObject({ status: 0 });
  expect(github.files[CASK]).toBe(theirs.replace('"1.46.7"', '"1.47.0"').replace(ZERO, SUM));
  // What the others wrote can be a newer version.
  github.moves = [cask('1.49.0')];
  expect(record(CASK, '1.48.0').said).toContain('already at 1.49.0');
  expect(github.files[CASK]).toBe(cask('1.49.0'));
  expect(github.commits).toHaveLength(1);
});

test('a cask that is not in the tap yet stops with the pull request to merge, and what goes in it', () => {
  delete github.files[PRE];
  const run = record(PRE, '1.47.0-pre.20270115.12');
  expect(run).toMatchObject({ status: 1, said: expect.stringContaining('feat/neuron-pre') });
  for (const text of ['::error::', 'version "1.47.0-pre.20270115.12"', `sha256 "${SUM}"`])
    expect(run.said).toContain(text);
  // Once it is merged with those two lines, the same job has nothing left to do.
  github.files[PRE] = cask('1.47.0-pre.20270115.12', SUM);
  expect(record(PRE, '1.47.0-pre.20270115.12')).toMatchObject({
    status: 0,
    said: expect.stringContaining('nothing to change'),
  });
  expect(github.commits).toEqual([]);
  delete github.files[CASK];
  expect(record(CASK, '1.47.0').said).toMatch(/feat\/neuron\b(?!-)/);
});

test('a trial shows the change and makes none, and a cask not there yet does not fail it', () => {
  const run = record(PRE, '1.47.0-pre.20270115.12', { TRIAL: 'true' });
  expect(run).toMatchObject({ status: 0 });
  expect(run.said).toContain(
    `-  version "1.46.7-pre.20270101.0"\n+  version "1.47.0-pre.20270115.12"\n-  sha256 "${ZERO}"\n+  sha256 "${SUM}"\n`,
  );
  expect(github.commits).toEqual([]);
  delete github.files[PRE];
  const missing = record(PRE, '1.47.0-pre.20270115.12', { TRIAL: 'true' });
  expect(missing).toMatchObject({ status: 0, said: expect.stringContaining('::notice::') });
});

test('refuses what is not a version for that file, or a file not laid out as expected', () => {
  for (const [target, version, sha256] of [
    [PRE, 'v1.0.0', SUM],
    [PRE, '1.47.0-pre.20270115.12', 'abc'],
    [CASK, '1.47.0-pre.20270115.12', SUM],
    [PACKAGE, '1.47.0-pre.20270115.12', ''],
  ] as const)
    expect(record(target, version, { SHA256: sha256 })).toMatchObject({ status: 1 });
  github.files[CASK] = cask('1.46.7').replaceAll('  sha256', '  sha256 arm:');
  expect(record(CASK, '1.47.0')).toMatchObject({ status: 1 });
  expect(github.commits).toEqual([]);
});
