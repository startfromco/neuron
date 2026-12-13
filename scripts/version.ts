/** The version after `version` once each commit message, oldest first, has bumped it by Conventional Commits. */
export function nextVersion(version: string, messages: string[]) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`not a plain version number: ${version}`);
  let [major, minor, patch] = match.slice(1).map(Number);
  for (const m of messages) {
    if (/^\w+(\([^)]*\))?!:/.test(m) || /^BREAKING[ -]CHANGE:/m.test(m))
      [major, minor, patch] = [major + 1, 0, 0];
    else if (/^feat(\([^)]*\))?:/.test(m)) [minor, patch] = [minor + 1, 0];
    else if (/^(fix|perf)(\([^)]*\))?:/.test(m)) patch++;
  }
  return `${major}.${minor}.${patch}`;
}
