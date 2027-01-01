import { compareVersions, isPreRelease, isRelease } from '../src/shared/version.ts';

/** The biggest change in the commit messages, by Conventional Commits, or null when none is releasable. */
function biggestChange(messages: string[]) {
  const some = (pattern: RegExp) => messages.some((m) => pattern.test(m));
  if (some(/^\w+(\([^)]*\))?!:/) || some(/^BREAKING[ -]CHANGE:/m)) return 'major';
  if (some(/^feat(\([^)]*\))?:/)) return 'minor';
  if (some(/^(fix|perf)(\([^)]*\))?:/)) return 'patch';
  return null;
}

export const isReleasable = (messages: string[]) => biggestChange(messages) !== null;

function bump(version: string, messages: string[]) {
  const [major, minor, patch] = version.split('.').map(Number);
  const change = biggestChange(messages);
  if (change === 'major') return `${major + 1}.0.0`;
  if (change === 'minor') return `${major}.${minor + 1}.0`;
  return change && `${major}.${minor}.${patch + 1}`;
}

export const lastRelease = (tags: string[]) => tags.filter(isRelease).sort(compareVersions).at(-1);

/** The next Release's number, or its Pre-release's when `pre` is given; null when there is nothing to release. */
export function nextVersion(from: {
  lastRelease?: string;
  /** What the next version is while there is no Release to count from. */
  packageVersion: string;
  /** Every commit message since the last Release. */
  messages: string[];
  /** A Release's number to use in place of the worked-out one. */
  byHand?: string;
  /** `<UTC yyyymmdd>.<run number>` */
  pre?: string;
}) {
  const { lastRelease: last, packageVersion, messages, byHand, pre } = from;
  if (byHand && !isRelease(byHand)) throw new Error(`not a plain version number: ${byHand}`);
  if (byHand && last && compareVersions(byHand, last) <= 0)
    throw new Error(`${byHand} is not higher than the last Release, ${last}`);
  const release = byHand || (last ? bump(last, messages) : packageVersion);
  if (release === null || pre === undefined) return release;
  const version = `${release}-pre.${pre}`;
  if (!isPreRelease(version)) throw new Error(`not a date and run number: ${pre}`);
  return version;
}

/** The highest version of either kind among the tags. */
export const lastVersion = (tags: string[]) =>
  tags
    .filter((t) => isRelease(t) || isPreRelease(t))
    .sort(compareVersions)
    .at(-1);

/** Throws unless `version` is higher than every version among the tags. */
export function mustFollow(version: string, tags: string[]) {
  const last = lastVersion(tags);
  if (last && compareVersions(version, last) <= 0)
    throw new Error(`${version} is not higher than ${last}, the last version`);
}
