/**
 * Prints the version that comes next, worked out from the Conventional Commits since the last Release.
 * Run it inside a full clone with its tags (`fetch-depth: 0` in a workflow).
 *
 *   node --experimental-strip-types scripts/next-version.ts [options] [<commit>]
 *
 *   <commit>                   the commit to make the version from; HEAD when left out
 *   --pre <yyyymmdd>.<run>     a Pre-release's number, with this UTC date and run number: 1.47.0-pre.20270115.12
 *   --version <x.y.z>          use this number in place of the worked-out one; blank counts as left out
 *   --if-new                   only when something releasable landed since the last Release or Pre-release
 *
 * Only the version goes to stdout. With nothing to release, stdout is empty, stderr says so, and the exit code
 * is still 0; any other code is an error. So a workflow does:
 *
 *   version=$(node --experimental-strip-types scripts/next-version.ts --pre "$(date -u +%Y%m%d).$RUN" --if-new)
 *   if [ -z "$version" ]; then …skip…; fi
 *
 * `--disable-warning=MODULE_TYPELESS_PACKAGE_JSON` before the script's name keeps Node's own warning off stderr.
 */
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { isPreRelease, isRelease } from '../src/shared/version.ts';
import { isReleasable, lastRelease, nextVersion } from './version.ts';

// Whoever calls shows stderr as it is, so an error is its message alone.
process.on('uncaughtException', (error) => {
  console.error(error.message);
  process.exit(1);
});

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    pre: { type: 'string' },
    version: { type: 'string' },
    'if-new': { type: 'boolean' },
  },
});
const commit = positionals[0] ?? 'HEAD';

const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: Infinity }).trim();
// A shallow clone hides the tags and commits this counts from, and the answer would be wrong without a word.
if (git('rev-parse', '--is-shallow-repository') === 'true')
  throw new Error('this is a shallow clone: fetch all history and tags first');

const tags = git('tag', '--merged', commit).split('\n');
/** The messages of the commits that none of these versions holds. */
const messagesSince = (versions: string[]) =>
  git(
    'log',
    '--no-merges',
    '--format=%B%x00',
    commit,
    '--not',
    ...versions.map((v) => `refs/tags/${v}`),
  )
    .split('\0')
    .map((m) => m.trim());

const version = nextVersion({
  lastRelease: lastRelease(tags),
  packageVersion: JSON.parse(git('show', `${commit}:package.json`)).version,
  messages: messagesSince(tags.filter(isRelease)),
  byHand: values.version,
  pre: values.pre,
});
const isNew =
  !values['if-new'] ||
  isReleasable(messagesSince(tags.filter((t) => isRelease(t) || isPreRelease(t))));

if (version && isNew) console.log(version);
else
  console.error(
    `nothing to release: no feat, fix, perf or breaking change since the last ${values['if-new'] ? 'version' : 'Release'}`,
  );
