/** What the release scripts read from git: the versions, and the changes between them. */

import { execFileSync, spawnSync } from 'node:child_process';
import { lastRelease, nextRelease } from './version.ts';

/** What git prints. Throws with git's own message when it fails. */
export const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 28, stdio: 'pipe' }).trim();

/** Whether `commit` has all the code of `version`. */
export function holds(commit: string, version: string) {
  const args = ['merge-base', '--is-ancestor', `refs/tags/${version}`, commit];
  const { status, stderr } = spawnSync('git', args, { encoding: 'utf8' });
  if (status !== 0 && status !== 1) throw new Error(`git ${args.join(' ')}: ${stderr}`);
  return status === 0;
}

/** The repo's tags, or only those in the history of `commit`. */
export function readTags(commit?: string) {
  // A shallow clone hides tags and commits, and every answer would be wrong without a word.
  if (git('rev-parse', '--is-shallow-repository') === 'true')
    throw new Error('this is a shallow clone: fetch all history and tags first');
  return git('tag', ...(commit ? ['--merged', commit] : [])).split('\n');
}

/** One commit that changes how Neuron works: a feature, a fix, a performance change or a breaking change. */
export type Change = {
  sha: string;
  author: string;
  message: string;
  type: string;
  scope?: string;
  description: string;
  /** What to read before updating: each `BREAKING CHANGE:` footer, or the description of a `!` without one. */
  breaking: string[];
};

/** The `git log` format `readLog` reads. */
export const LOG_FORMAT = '%H%x1f%aN%x1f%P%x1f%B%x00';

export const KINDS = { feat: 'Features', fix: 'Fixes', perf: 'Performance' };

/** The changes in a log printed newest first, and the numbers of the pull requests they came in. */
export function readLog(log: string) {
  const commits = new Map(
    log
      .split('\0')
      .filter((entry) => entry.trim())
      .map((entry) => {
        const [sha, author, parents, message] = entry.trim().split('\x1f');
        return [sha, { sha, author, parents: parents.split(' '), message }];
      }),
  );
  /** The commits of the log a commit holds, itself included. */
  const history = (sha: string) => {
    const found = new Set<string>();
    for (const todo = [sha]; todo.length > 0;) {
      const next = todo.pop()!;
      if (found.has(next) || !commits.has(next)) continue;
      found.add(next);
      todo.push(...commits.get(next)!.parents);
    }
    return found;
  };

  const changes: Change[] = [];
  const pullRequests = new Set<number>();
  const reverted = new Set<string>();
  for (const { sha, author, parents, message } of commits.values()) {
    if (reverted.has(sha)) continue;
    const gone = /^This reverts commit ([0-9a-f]{40})/m.exec(message)?.[1];
    if (gone) {
      reverted.add(gone);
      const [into, merged] = commits.get(gone)?.parents ?? [];
      if (merged) for (const s of history(merged).difference(history(into))) reverted.add(s);
    }

    const [subject] = message.split('\n');
    const number = /\(#(\d{1,7})\)$|^Merge pull request #(\d{1,7}) /.exec(subject);
    if (number) pullRequests.add(Number(number[1] ?? number[2]));
    if (parents.length > 1) continue; // its own commits are in the log too

    const match = /^(\w+)(?:\(([^)]*)\))?(!?): *(.+)/.exec(subject);
    const [, type, scope, bang, description] = match ?? ['', '', undefined, '', subject];
    const breaking = [
      ...message.matchAll(
        /^BREAKING[ -]CHANGE: *([^]*?)(?=\n(?:BREAKING CHANGE|[\w-]+)(?:: | #)|$(?![^]))/gm,
      ),
    ]
      .map((m) => m[1])
      .filter((text) => text.trim());
    if (bang && breaking.length === 0) breaking.push(description);
    if (Object.hasOwn(KINDS, type) || breaking.length > 0)
      changes.push({ sha, author, message, type, scope, description, breaking });
  }
  return { changes, pullRequests: [...pullRequests] };
}

/** The changes `to` has and `from` lacks, and the pull requests they came in. */
export const readChanges = (from: string, to: string) =>
  readLog(git('log', '--topo-order', `--format=${LOG_FORMAT}`, `${from}..${to}`));

/** The number of the Release that `commit` leads to. */
export function nextReleaseAt(commit: string) {
  const tags = readTags(commit);
  const last = lastRelease(tags);
  return nextRelease({
    tags,
    changes: last ? readChanges(`refs/tags/${last}`, commit).changes : [],
    packageVersion: JSON.parse(git('show', `${commit}:package.json`)).version,
  });
}
