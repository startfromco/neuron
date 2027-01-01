/**
 * Puts a version on GitHub: its zip goes up to a draft marked unfinished, which then becomes, in one step, a public
 * Pre-release, or for a Release the draft that the owner checks and publishes. Its tag goes on the commit it was
 * built from. A run that fails leaves an unfinished draft at most, which the next try replaces. Nothing else is ever
 * replaced: not a public version, and not a finished draft, which the owner may have edited.
 *
 *   GH_TOKEN=…  VERSION=<number>  PREVIOUS=<the version before, or blank>  COMMIT=<sha>  ZIP=<file>  NOTES=<file>
 *   HIGHLIGHTS=ok|missing  node scripts/publish.ts
 *
 * HIGHLIGHTS is what scripts/notes.ts said of them. GITHUB_REPOSITORY names the repo, as GitHub sets it for every step.
 * TRIAL=true, for a Release, only shows what its owner would do next: it needs no token, zip or notes.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { isPreRelease, isRelease } from '../src/shared/version.ts';
import { lastRelease, lastVersion } from './version.ts';
import { draftWaits, end, gh, need, summarize } from './workflow.ts';

const [version, commit, repo] = [need('VERSION'), need('COMMIT'), need('GITHUB_REPOSITORY')];
const promoting = isRelease(version);
/** How the title of a draft ends until it is whole. The release workflow's first job looks for it too. */
const UNFINISHED = ' (unfinished)';

type Asset = { name: string; state: string; digest: string };
type GithubRelease = {
  id: number;
  tag_name: string;
  name: string | null;
  draft: boolean;
  html_url: string;
  upload_url: string;
  assets: Asset[];
};

/** What the owner does with the draft of a Release, which is at `url`. */
function nextSteps(url: string) {
  const dir = `../neuron-${version}`;
  const reading =
    process.env.HIGHLIGHTS === 'missing'
      ? '**The notes have no highlights**, only the plain list: write some at the top of the draft.'
      : 'Read the notes in the draft, and edit them there if needed.';
  return `## The draft of ${version} is ready

Nobody else sees [the draft](${url}) yet. It is the code of ${commit}.

1. ${reading}
2. On the reference Mac, on battery, in a clone of neuron, check that commit. The draft waits until both pass:

   \`\`\`sh
   git fetch origin
   git worktree add --detach ${dir} ${commit}
   cd ${dir}
   pnpm install
   pnpm bench:notebook
   pnpm net
   pnpm bench
   \`\`\`

   Then \`cd -\` and \`git worktree remove --force ${dir}\`.
3. Publish the draft on GitHub, with **Set as the latest release** ticked. That updates Homebrew and the version on \`main\`.

Until it is published or deleted, no Pre-release comes out.`;
}

if (process.env.TRIAL === 'true') {
  summarize(
    `This trial made no draft. After a real run its page says:\n\n${nextSteps(`https://github.com/${repo}/releases`)}`,
  );
  process.exit(0);
}

const [zip, notes] = [need('ZIP'), need('NOTES')];
const list = <T>(path: string): T[] => gh(['--paginate', '--slurp', path]).flat();
function send(method: string, path: string, body: object): GithubRelease {
  try {
    return gh(['--method', method, path, '--input', '-'], JSON.stringify(body));
  } catch (error) {
    // https://docs.github.com/en/rest/releases/releases#create-a-release
    if (!/HTTP 40[34]/.test(String(error))) throw error;
    return end(
      'error',
      `GitHub refused to make a version of ${commit}. It does this when a workflow file on main has changed since: publish a new Pre-release${promoting ? ', then promote that one' : ''}. It said: ${(error as Error).message}`,
    );
  }
}

const releases = `repos/${repo}/releases`;
const digest = `sha256:${createHash('sha256').update(readFileSync(zip)).digest('hex')}`;
const isWhole = ({ assets }: Pick<GithubRelease, 'assets'>) =>
  assets.some((a) => a.name === basename(zip) && a.state === 'uploaded' && a.digest === digest);

function handOver({ html_url }: GithubRelease): never {
  summarize(nextSteps(html_url));
  console.log(`drafted ${html_url}`);
  process.exit(0);
}

// Drafts are listed too, for a token that can write.
const all = list<GithubRelease>(`${releases}?per_page=100`);
const found = all.filter((r) => r.tag_name === version);
const finished = all.filter((r) => r.draft && !r.name?.endsWith(UNFINISHED));
const published = found.find((r) => !r.draft);
if (published) {
  if (!isWhole(published))
    end(
      'error',
      `${version} is already public with another zip, and a public version is never changed`,
    );
  end('notice', `${version} was already public and is unchanged`);
}

const mine = finished.find((r) => r.tag_name === version);
if (mine && promoting && isWhole(mine)) handOver(mine);
if (mine)
  end(
    'error',
    `a draft of ${version} is already there, and may hold edits: publish it, or delete it by hand and re-run this job`,
  );
const waiting = finished.find((r) => isRelease(r.tag_name));
if (waiting) end('error', draftWaits(waiting.tag_name));

// Planned a while ago, if this is a re-run: another version can have come out since.
const commits = new Map(
  list<{ ref: string; object: { sha: string } }>(`repos/${repo}/git/matching-refs/tags`).map(
    ({ ref, object }) => [ref.replace('refs/tags/', ''), object.sha],
  ),
);
const tags = [...commits.keys()];
const last = (promoting ? lastRelease : lastVersion)(tags) || 'no version';
const planned = process.env.PREVIOUS || 'no version';
if (last !== planned)
  end('error', `this run was to follow ${planned}, but the last is now ${last}: start a new run`);
const promoted = lastVersion(tags.filter(isPreRelease));
if (promoting && promoted && commits.get(promoted) !== commit)
  end('error', `${promoted} came out after this run started: start a new run, which promotes it`);
for (const { id } of found) gh(['--method', 'DELETE', `${releases}/${id}`]);

const fields = {
  tag_name: version,
  target_commitish: commit,
  name: version,
  // GitHub refuses a longer description.
  body: readFileSync(notes, 'utf8').slice(0, 125_000),
  prerelease: !promoting,
};
const draft = send('POST', releases, { ...fields, name: version + UNFINISHED, draft: true });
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
if (!isWhole({ assets: [asset] }))
  end('error', `${zip} did not arrive whole: GitHub has ${asset.digest}`);

const ready = send('PATCH', `${releases}/${draft.id}`, {
  ...fields,
  draft: promoting,
  ...(!promoting && { make_latest: 'false' }),
});
if (promoting) handOver(ready);
console.log(`published ${ready.html_url}`);
summarize(`Published [${version}](${ready.html_url}).`);
