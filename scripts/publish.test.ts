import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

type Release = {
  id: number;
  tag_name: string;
  target_commitish: string;
  body: string;
  draft: boolean;
  prerelease: boolean;
  make_latest?: string;
  assets: { name: string; state: string; digest: string }[];
};

/** Stands in for `gh api`: answers as GitHub's REST API documents it, from the state kept in $GITHUB_STUB. */
const GH = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(3);
const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const method = option('--method') ?? 'GET';
const path = args.find((a) => /^(repos|https:)/.test(a));
const state = JSON.parse(fs.readFileSync(process.env.GITHUB_STUB, 'utf8'));
const answer = (body) => {
  fs.writeFileSync(process.env.GITHUB_STUB, JSON.stringify(state));
  if (body) console.log(JSON.stringify(args.includes('--slurp') ? [body] : body));
  process.exit(0);
};
state.calls.push(method + ' ' + path);
if (state.fail && (method + ' ' + path).includes(state.fail)) {
  fs.writeFileSync(process.env.GITHUB_STUB, JSON.stringify(state));
  console.error('gh: Server Error (HTTP 502)');
  process.exit(1);
}
const id = Number(/releases\\/(\\d+)/.exec(path)?.[1]);
const release = state.releases.find((r) => r.id === id);
if (path.includes('/matching-refs/tags')) answer(state.tags.map((t) => ({ ref: 'refs/tags/' + t })));
if (method === 'GET') answer(state.releases);
if (method === 'DELETE') {
  state.releases = state.releases.filter((r) => r !== release);
  answer();
}
const input = fs.readFileSync(option('--input') === '-' ? 0 : option('--input'));
if (path.startsWith('https://uploads.github.com/')) {
  const digest = 'sha256:' + require('node:crypto').createHash('sha256').update(input).digest('hex');
  const asset = { name: new URL(path).searchParams.get('name'), state: 'uploaded', digest: state.corrupt ?? digest };
  release.assets.push(asset);
  answer(asset);
}
const fields = JSON.parse(input);
if (method === 'PATCH') {
  Object.assign(release, fields);
  if (!release.draft) state.tags.push(release.tag_name);
  answer({ ...release, html_url: 'https://github.com/a/b/releases/tag/' + release.tag_name });
}
const made = { id: 100 + state.calls.length, assets: [], ...fields };
state.releases.push(made);
answer({ ...made, upload_url: 'https://uploads.github.com/repos/a/b/releases/' + made.id + '/assets{?name,label}' });
`;

let dir: string;
type State = {
  tags: string[];
  releases: Release[];
  calls: string[];
  fail?: string;
  corrupt?: string;
};
let github: State;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'neuron-publish-'));
  writeFileSync(join(dir, 'gh'), GH);
  chmodSync(join(dir, 'gh'), 0o755);
  writeFileSync(join(dir, 'Neuron.zip'), 'the app');
  writeFileSync(join(dir, 'notes.md'), 'What is new.\n');
  github = { tags: ['1.46.7'], releases: [], calls: [] };
});
afterEach(() => rmSync(dir, { recursive: true }));

const VERSION = '1.47.0-pre.20270115.12';
const COMMIT = 'c'.repeat(40);
const DIGEST = `sha256:${execFileSync('shasum', ['-a', '256'], { input: 'the app', encoding: 'utf8' }).split(' ')[0]}`;

function publish(version = VERSION) {
  const state = join(dir, 'state.json');
  writeFileSync(state, JSON.stringify({ ...github, calls: [] }));
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--experimental-strip-types', resolve('scripts/publish.ts')],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_STUB: state,
        GITHUB_REPOSITORY: 'a/b',
        GITHUB_STEP_SUMMARY: '',
        VERSION: version,
        COMMIT,
        ZIP: 'Neuron.zip',
        NOTES: 'notes.md',
      },
    },
  );
  github = JSON.parse(readFileSync(state, 'utf8'));
  return { status, said: stdout + stderr };
}
const draft = (over: Partial<Release> = {}): Release => ({
  id: 7,
  tag_name: VERSION,
  target_commitish: COMMIT,
  body: 'half done',
  draft: true,
  prerelease: true,
  assets: [],
  ...over,
});
const isPublic = () => github.releases.filter((r) => !r.draft);

test('publishes a Pre-release, never as the latest, with its zip and notes', () => {
  expect(publish()).toMatchObject({ status: 0 });
  expect(github.releases).toMatchObject([
    {
      tag_name: VERSION,
      target_commitish: COMMIT,
      name: VERSION,
      body: 'What is new.\n',
      draft: false,
      prerelease: true,
      make_latest: 'false',
      assets: [{ name: 'Neuron.zip', digest: DIGEST }],
    },
  ]);
  // Public only as the very last step.
  expect(github.calls.at(-1)).toMatch(/^PATCH /);
  expect(github.calls.filter((c) => c.startsWith('PATCH'))).toHaveLength(1);
});

test('a run that fails partway leaves nothing public, and can be run again', () => {
  for (const fail of ['POST repos', 'POST https://uploads', 'PATCH']) {
    github.fail = fail;
    expect(publish()).toMatchObject({ status: 1, said: expect.stringContaining('HTTP 502') });
    expect(isPublic()).toEqual([]);
    expect(github.tags).toEqual(['1.46.7']);
  }
  delete github.fail;
  expect(publish().status).toBe(0);
  expect(github.releases).toHaveLength(1);
  expect(isPublic()).toMatchObject([{ body: 'What is new.\n', assets: [{ digest: DIGEST }] }]);
});

test("leaves other versions' drafts alone", () => {
  github.releases = [draft({ id: 8, tag_name: '1.47.0' })];
  expect(publish().status).toBe(0);
  expect(github.releases).toHaveLength(2);
});

test('a zip that did not arrive whole is never made public', () => {
  github.corrupt = `sha256:${'0'.repeat(64)}`;
  expect(publish()).toMatchObject({ status: 1 });
  expect(isPublic()).toEqual([]);
});

test('a public version is never changed: the same zip is left as it is, another is refused', () => {
  const asset = { name: 'Neuron.zip', state: 'uploaded', digest: DIGEST };
  github.tags.push(VERSION);
  github.releases = [draft({ draft: false, assets: [asset] })];
  const same = publish();
  expect(same).toMatchObject({ status: 0, said: expect.stringContaining('already public') });
  github.releases[0]!.assets[0]!.digest = `sha256:${'0'.repeat(64)}`;
  const other = publish();
  expect(other).toMatchObject({ status: 1, said: expect.stringContaining('already public') });
  expect(github.calls.every((c) => c.startsWith('GET'))).toBe(true);
});

test('a late re-run is refused once a higher version is out', () => {
  github.tags.push('1.47.0-pre.20270115.13');
  const run = publish();
  expect(run).toMatchObject({ status: 1, said: expect.stringContaining('is not higher than') });
  expect(github.releases).toEqual([]);
});

test('a Release is not published by this path', () => {
  expect(publish('1.47.0')).toMatchObject({ status: 1 });
  expect(github.calls).toEqual([]);
});
