/**
 * Sets `version` in package.json from the Conventional Commits since it last changed, and commits it.
 * Run by .githooks/post-merge after every merge into main; `pnpm bump` runs it by hand.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { nextVersion } from './version.ts';

const root = resolve(import.meta.dirname, '..');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

const file = join(root, 'package.json');
const text = readFileSync(file, 'utf8');
const version: string = JSON.parse(text).version;
const since = git('log', '-1', '--format=%H', '-G^  "version":', '--', 'package.json').trim();
const messages = git(
  'log',
  '--no-merges',
  '--reverse',
  '--format=%B%x00',
  since ? `${since}..HEAD` : 'HEAD',
)
  .split('\0')
  .map((m) => m.trim())
  .filter(Boolean);
const next = nextVersion(version, messages);
if (next === version) process.exit(0);

writeFileSync(file, text.replace(`"version": "${version}"`, `"version": "${next}"`));
// Plumbing, not `git commit`: post-merge runs while MERGE_HEAD still exists, and `git commit` would refuse or make a second merge.
git('add', 'package.json');
const tree = git('write-tree').trim();
const commit = git(
  'commit-tree',
  tree,
  '-p',
  'HEAD',
  '-m',
  `chore(release): set version to ${next}`,
).trim();
git('update-ref', '-m', 'bump', 'HEAD', commit);
console.log(`version ${version} → ${next}`);
