/**
 * Decides once what a run of .github/workflows/release.yml makes: the version, the one before it, the commit,
 * and whether it is only a trial. Run it in a full clone with its tags, at the commit that started the run.
 *
 *   KIND=Pre-release|Release  TRIAL=true|false  PAUSED=<PAUSE_PRERELEASE>  VERSION=<x.y.z, or blank>
 *   WAITING=<the Release whose draft waits, or blank>  node scripts/plan.ts
 *
 * The rest it reads from what GitHub sets for every step. A Pre-release is made from that commit, and compared to
 * the last version of either kind; a Release from the latest Pre-release's commit, and compared to the last Release.
 *
 * It writes the step's outputs `version`, `previous` (blank before the first version), `commit`, `trial` and `kind`.
 * A skipped run has no outputs and exits 0; a run that must stop says why and exits 1.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { isPreRelease } from '../src/shared/version.ts';
import { lastRelease, lastVersion, mustFollow, nextVersion } from './version.ts';
import { end, setOutputs, summarize } from './workflow.ts';

const {
  GITHUB_EVENT_NAME: event,
  GITHUB_REF: ref,
  GITHUB_RUN_NUMBER: run,
  KIND,
  PAUSED,
  TRIAL,
  VERSION = '',
  WAITING,
} = process.env;
const FIRST_NOTES = 'packaging/first-version.md';

const git = (...args: string[]) => {
  const { status, stdout } = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 28 });
  return { ok: status === 0, out: stdout.trim() };
};

const scheduled = event === 'schedule';
const trial = event === 'pull_request' || TRIAL === 'true';
if (scheduled && PAUSED === 'true')
  end('notice', 'Skipped: the repo variable PAUSE_PRERELEASE is true.');
if (!trial && ref !== 'refs/heads/main')
  end('error', `only main can publish, and this run started from ${ref}: start a trial instead`);

// Published after a later Pre-release, that draft would offer the people on it older code.
if (!trial && WAITING) {
  const why = `the draft of ${WAITING} is waiting, and nothing else is published until it is public or deleted`;
  end(scheduled ? 'notice' : 'error', scheduled ? `Skipped: ${why}.` : why);
}

const tags = git('tag').out.split('\n');
const last = lastVersion(tags);
const released = lastRelease(tags);
const promoting = KIND === 'Release';
if (promoting && !(last && isPreRelease(last)))
  end(
    'error',
    `there is no Pre-release to promote: ${released ? `none is newer than ${released}, the last Release` : 'none has been published'}`,
  );
const commit = git('rev-parse', promoting ? `refs/tags/${last}^{commit}` : 'HEAD').out;
const previous = promoting ? released : last;
if (previous && !git('merge-base', '--is-ancestor', `refs/tags/${previous}`, commit).ok)
  end(
    'error',
    `${commit} does not hold the code of ${previous}, the last version: start a new run from an up-to-date branch`,
  );
if (!previous && !git('cat-file', '-e', `${commit}:${FIRST_NOTES}`).ok)
  end(
    'error',
    `there is no earlier version to compare to, so the notes must be written by hand in ${FIRST_NOTES}`,
  );

/** The number the commits since the last Release lead to, as a Pre-release of today. */
function nextPreRelease() {
  const pre = `${new Date().toISOString().slice(0, 10).replaceAll('-', '')}.${run}`;
  const next = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
      join(import.meta.dirname, 'next-version.ts'),
      `--pre=${pre}`,
      `--version=${VERSION}`,
      ...(trial ? [] : ['--if-new']),
      commit,
    ],
    { encoding: 'utf8' },
  );
  if (next.status !== 0) end('error', next.stderr.trim());

  const version = next.stdout.trim();
  if (version) return version;

  const why = `no feature, fix or performance change since ${previous}`;
  if (scheduled) end('notice', `Skipped: ${why}.`);
  if (!trial) end('error', `nothing to publish: ${why}. A trial builds it all the same.`);
  return nextVersion({
    lastRelease: lastRelease(tags),
    packageVersion: '',
    messages: ['fix: whatever the trial is for'],
    pre,
  })!;
}

let version: string;
try {
  // A Release takes the number its Pre-release led to, unless one is given by hand.
  version = promoting
    ? nextVersion({ packageVersion: last!.split('-')[0]!, messages: [], byHand: VERSION })!
    : nextPreRelease();
  mustFollow(version, tags);
} catch (error) {
  end('error', `${(error as Error).message}: start a run by hand and give it a higher version`);
}

setOutputs({
  version,
  previous: previous ?? '',
  commit,
  trial,
  kind: promoting ? 'Release' : 'Pre-release',
});
summarize(
  `${trial ? 'Trial of' : promoting ? 'Drafting' : 'Publishing'} **${version}** from ${commit}${promoting ? ` (${last})` : ''}, after ${previous || 'no earlier version'}.`,
);
