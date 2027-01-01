/**
 * Prints the number of the Release that a commit leads to, for a person to see; scripts/plan.ts works it out the
 * same way. Run it in a full clone with its tags.
 *
 *   node --experimental-strip-types scripts/next-version.ts [--pre <yyyymmdd>.<run>] [<commit>]
 *
 *   <commit>                the commit to make the version from; HEAD when left out
 *   --pre <yyyymmdd>.<run>  the number of a Pre-release of that UTC date and run: 1.47.0-pre.20270115.12
 */
import { parseArgs } from 'node:util';
import { nextReleaseAt, readTags } from './history.ts';
import { versionFor } from './version.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { pre: { type: 'string' } },
});
const commit = positionals[0] ?? 'HEAD';
console.log(versionFor(nextReleaseAt(commit), readTags(commit), values.pre));
