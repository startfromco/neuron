/** How Neuron's versions are numbered and their zips named (docs/release.md, Versions). */

import { compareVersions, isPreRelease, isRelease } from '../src/shared/version.ts';
import type { Change } from './history.ts';

const highest = (versions: string[]) => versions.sort(compareVersions).at(-1);

export const lastRelease = (tags: string[]) => highest(tags.filter(isRelease));

/** The highest version of either kind among the tags. */
export const lastVersion = (tags: string[]) =>
  highest(tags.filter((t) => isRelease(t) || isPreRelease(t)));

/** The number of the Release that a Pre-release leads to; a Release's own. */
export const releaseOf = (version: string) => version.split('-')[0]!;

export const zipName = (version: string) => `Neuron-${version}-arm64.zip`;

/** `version` raised once, by the biggest of the changes, and by a patch when there is none. */
function bump(version: string, changes: Change[]) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (changes.some((c) => c.breaking.length > 0)) return `${major + 1}.0.0`;
  if (changes.some((c) => c.type === 'feat')) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The next Release's number. */
export function nextRelease(from: {
  tags: string[];
  /** Every change since the last Release. */
  changes: Change[];
  /** What the next version is while there is no Release to count from. */
  packageVersion: string;
}) {
  const [release, last] = [lastRelease(from.tags), lastVersion(from.tags)];
  const workedOut = release ? bump(release, from.changes) : from.packageVersion;
  // The last Pre-release can have been given a higher number by hand, which then stays.
  return last ? highest([workedOut, releaseOf(last)])! : workedOut;
}

/**
 * The version that leads to the Release numbered `release`: that Release, or its Pre-release when `pre`,
 * `<UTC yyyymmdd>.<run number>`, is given. Throws unless it is higher than every version among the tags.
 */
export function versionFor(release: string, tags: string[], pre?: string) {
  if (!isRelease(release)) throw new Error(`not a plain version number: ${release}`);
  const version = pre === undefined ? release : `${release}-pre.${pre}`;
  if (version !== release && !isPreRelease(version))
    throw new Error(`not a date and run number: ${pre}`);
  const last = lastVersion(tags);
  if (last && compareVersions(version, last) <= 0)
    throw new Error(`${version} is not higher than ${last}, the last version`);
  return version;
}
