/**
 * Decides once what a run of .github/workflows/release.yml makes: the version, the one before it, the commit,
 * and whether it is only a trial. Run it in a full clone with its tags, at the commit that started the run.
 *
 *   TRIAL=true|false  PAUSED=<PAUSE_PRERELEASE>  VERSION=<x.y.z, or blank>  node scripts/plan.ts
 *
 * The rest it reads from what GitHub sets for every step. It writes the step's outputs `version`, `previous`
 * (blank before the first version), `commit` and `trial`. A skipped run has no outputs and exits 0; a run that
 * must stop says why and exits 1.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { lastRelease, lastVersion, mustFollow, nextVersion } from './version.ts';

const {
  GITHUB_EVENT_NAME: event,
  GITHUB_REF: ref,
  GITHUB_RUN_NUMBER: run,
  GITHUB_OUTPUT: output,
  GITHUB_STEP_SUMMARY: summary,
  PAUSED,
  TRIAL,
  VERSION = '',
} = process.env;
const FIRST_NOTES = 'packaging/first-version.md';

/** Ends the run with a message on its page; only an `error` fails it. */
function end(kind: 'notice' | 'error', message: string): never {
  const line = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  console.log(`::${kind}::${line}`);
  if (summary) appendFileSync(summary, `${message}\n`);
  process.exit(kind === 'error' ? 1 : 0);
}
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

const commit = git('rev-parse', 'HEAD').out;
const tags = git('tag').out.split('\n');
const previous = lastVersion(tags);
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

let version = next.stdout.trim();
if (!version) {
  const why = `no feature, fix or performance change since ${previous}`;
  if (scheduled) end('notice', `Skipped: ${why}.`);
  if (!trial) end('error', `nothing to publish: ${why}. A trial builds it all the same.`);
  version = nextVersion({
    lastRelease: lastRelease(tags),
    packageVersion: '',
    messages: ['fix: whatever the trial is for'],
    pre,
  })!;
}
try {
  mustFollow(version, tags);
} catch (error) {
  end('error', `${(error as Error).message}: start a run by hand and give it a higher version`);
}

const outputs = { version, previous: previous ?? '', commit, trial };
const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
console.log(lines.join(''));
if (output) appendFileSync(output, lines.join(''));
if (summary)
  appendFileSync(
    summary,
    `${trial ? 'Trial of' : 'Publishing'} **${version}** from ${commit}, after ${previous || 'no earlier version'}.\n`,
  );
