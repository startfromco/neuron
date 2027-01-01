/**
 * Publishes a Pre-release on GitHub: its zip goes up to a draft, which then becomes public in one step, with its
 * tag at the commit it was built from. A run that fails leaves a draft at most, which the next try replaces.
 * A version already public is never changed: with this same zip it is left as it is, with another it is refused.
 *
 *   GH_TOKEN=…  VERSION=<number>  COMMIT=<sha>  ZIP=<file>  NOTES=<file>  node scripts/publish.ts
 *
 * GITHUB_REPOSITORY names the repo, as GitHub sets it for every step.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { isPreRelease } from '../src/shared/version.ts';
import { mustFollow } from './version.ts';

process.on('uncaughtException', (error) => {
  console.error(error);
  console.log(`::error::${error.message.split('\n')[0]}`);
  process.exit(1);
});

const need = (name: string) => process.env[name] || fail(`${name} is not set`);
function fail(message: string): never {
  throw new Error(message);
}
const [version, commit, zip, notes, repo] = [
  need('VERSION'),
  need('COMMIT'),
  need('ZIP'),
  need('NOTES'),
  need('GITHUB_REPOSITORY'),
];
if (!isPreRelease(version)) fail(`not the number of a Pre-release: ${version}`);

type Asset = { name: string; state: string; digest: string };
type Release = {
  id: number;
  tag_name: string;
  draft: boolean;
  html_url: string;
  upload_url: string;
  assets: Asset[];
};

const gh = (args: string[], input?: string) => {
  const out = execFileSync('gh', ['api', ...args], {
    encoding: 'utf8',
    input,
    maxBuffer: 2 ** 28,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  return out.trim() ? JSON.parse(out) : undefined;
};
const list = <T>(path: string): T[] => gh(['--paginate', '--slurp', path]).flat();
const send = (method: string, path: string, body: object): Release =>
  gh(['--method', method, path, '--input', '-'], JSON.stringify(body));

const releases = `repos/${repo}/releases`;
const digest = `sha256:${createHash('sha256').update(readFileSync(zip)).digest('hex')}`;
const isWhole = ({ assets }: Pick<Release, 'assets'>) =>
  assets.some((a) => a.name === basename(zip) && a.state === 'uploaded' && a.digest === digest);

// Drafts are listed too, for a token that can write.
const found = list<Release>(`${releases}?per_page=100`).filter((r) => r.tag_name === version);
const published = found.find((r) => !r.draft);
if (published) {
  if (!isWhole(published))
    fail(`${version} is already public with another zip, and a public version is never changed`);
  console.log(`::notice::${version} was already public and is unchanged`);
  process.exit(0);
}

// Planned a while ago, if this is a re-run: another version can have come out since.
mustFollow(
  version,
  list<{ ref: string }>(`repos/${repo}/git/matching-refs/tags`).map(({ ref }) =>
    ref.replace('refs/tags/', ''),
  ),
);
for (const { id } of found) gh(['--method', 'DELETE', `${releases}/${id}`]);

const release = {
  tag_name: version,
  target_commitish: commit,
  name: version,
  // GitHub refuses a longer description.
  body: readFileSync(notes, 'utf8').slice(0, 125_000),
  prerelease: true,
};
const draft = send('POST', releases, { ...release, draft: true });
const upload = `${draft.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(basename(zip))}`;
const asset: Asset = gh([
  '--method',
  'POST',
  upload,
  '--header',
  'Content-Type: application/zip',
  '--input',
  zip,
]);
if (!isWhole({ assets: [asset] })) fail(`${zip} did not arrive whole: GitHub has ${asset.digest}`);

const { html_url } = send('PATCH', `${releases}/${draft.id}`, {
  ...release,
  draft: false,
  make_latest: 'false',
});
console.log(`published ${html_url}`);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Published [${version}](${html_url}).\n`);
