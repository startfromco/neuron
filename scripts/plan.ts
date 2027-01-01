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
import { isPreRelease } from '../src/shared/version.ts';
import { git, holds, nextReleaseAt, readChanges, readTags } from './history.ts';
import { lastRelease, lastVersion, releaseOf, versionFor } from './version.ts';
import { draftWaits, end, setOutputs, summarize } from './workflow.ts';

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

const scheduled = event === 'schedule';
const trial = event === 'pull_request' || TRIAL === 'true';
if (scheduled && PAUSED === 'true')
  end('notice', 'Skipped: the repo variable PAUSE_PRERELEASE is true.');
if (!trial && ref !== 'refs/heads/main')
  end('error', `only main can publish, and this run started from ${ref}: start a trial instead`);

// Published after a later Pre-release, that draft would offer the people on it older code.
if (!trial && WAITING) {
  const why = draftWaits(WAITING);
  end(scheduled ? 'notice' : 'error', scheduled ? `Skipped: ${why}.` : why);
}

const tags = readTags();
const last = lastVersion(tags);
const released = lastRelease(tags);
const promoting = KIND === 'Release';
if (promoting && !(last && isPreRelease(last)))
  end(
    'error',
    `there is no Pre-release to promote: ${released ? `none is newer than ${released}, the last Release` : 'none has been published'}`,
  );
const commitOf = (version: string) => git('rev-parse', `refs/tags/${version}^{commit}`);
const head = git('rev-parse', 'HEAD');
const commit = promoting ? commitOf(last!) : head;
const previous = promoting ? released : last;
// The first also stops a Release of a tag somebody put on code that never reached `main`.
for (const [held, by] of [
  [last, head],
  [previous, commit],
])
  if (held && !holds(by!, held))
    end(
      'error',
      `${by} does not hold the code of ${held}, an earlier version: start a new run from an up-to-date branch`,
    );
if (!previous && !git('ls-tree', '--name-only', commit, FIRST_NOTES))
  end(
    'error',
    `there is no earlier version to compare to, so the notes must be written by hand in ${FIRST_NOTES}`,
  );
if (scheduled && last && readChanges(`refs/tags/${last}`, commit).changes.length === 0)
  end('notice', `Skipped: no feature, fix or performance change since ${last}.`);
if (!trial && !promoting && last && commitOf(last) === commit)
  end('error', `nothing to publish: ${commit} is already out, as ${last}`);

// A Release takes the number its Pre-release led to, unless one is given by hand.
const number = VERSION || (promoting ? releaseOf(last!) : nextReleaseAt(commit));
const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const version = versionFor(number, tags, promoting ? undefined : `${today}.${run}`);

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
