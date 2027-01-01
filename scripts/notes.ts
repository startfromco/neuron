/**
 * Writes the notes of a version from the commits between two refs, to stdout.
 *
 *   pnpm --silent notes --version 1.47.0 --from 1.46.0 --to HEAD > notes.md
 *   pnpm --silent notes --version 1.47.0 --to HEAD --highlights first.md > notes.md
 *
 *   --version     the number the notes are for; it is never worked out here
 *   --from, --to  the version before and this one: tags, branches or commits. Without --from, or with
 *                 an empty one, this is the first version and --highlights is needed
 *   --highlights  a hand-written Markdown file that takes the place of the highlights
 *
 * Highlights come from Grok, with the key in XAI_API_KEY. XAI_BASE_URL (https://api.grok.com/v1) and
 * XAI_MODEL (grok-4.7) name another API or model. `gh` reads the pull requests: in a workflow it needs
 * GH_TOKEN.
 *
 * With no highlights to show, for want of a key or a good answer, the notes hold the plain list and the
 * exit code is still 0. Whoever calls is told on stderr, with the reason, and in a GitHub workflow by
 * the step's output `summary`: `missing` then, `ok` otherwise. Any other exit code means no notes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  askForHighlights,
  LOG_FORMAT,
  type PullRequest,
  readLog,
  releaseNotes,
} from './releaseNotes.ts';

const root = resolve(import.meta.dirname, '..');
const git = (...args: string[]) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 28 }).trim();

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const {
  version,
  from,
  to,
  highlights: file,
} = parseArgs({
  options: {
    version: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    highlights: { type: 'string' },
  },
}).values;
if (!version || !to)
  fail('usage: notes --version <number> [--from <ref>] --to <ref> [--highlights <file>]');
if (!from && !file)
  fail(
    'There is no earlier version to compare to: name it with --from, or write the highlights by hand and name the file with --highlights.',
  );

const handWritten = file ? readFileSync(file, 'utf8') : undefined;
if (handWritten?.trim() === '') fail(`${file} is empty`);

const repo = String(
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).repository,
).replace(/^github:/, '');
const commit = (ref: string) => {
  try {
    return git('rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`);
  } catch {
    return fail(`no such commit: ${ref}`);
  }
};

/** Titles and descriptions, or fewer or none when `gh` fails: they only help the summary. */
function readPullRequests(numbers: number[]): PullRequest[] {
  if (numbers.length === 0) return [];
  const [owner, name] = repo.split('/');
  const fields = numbers.map((n) => `pr${n}: pullRequest(number: ${n}) { number title body }`);
  const query = `{ repository(owner: "${owner}", name: "${name}") { ${fields.join(' ')} } }`;
  // Not execFileSync: when one number is not a pull request, `gh` fails but still prints the others.
  const { stdout } = spawnSync('gh', ['api', 'graphql', '-f', `query=${query}`], {
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 2 ** 28,
  });
  try {
    const found = Object.values(JSON.parse(stdout).data.repository) as (PullRequest | null)[];
    return found.filter((pr) => pr !== null);
  } catch {
    console.error('pull request descriptions could not be read; going on without them');
    return [];
  }
}

let summary: Awaited<ReturnType<typeof askForHighlights>> | undefined;
let range: Pick<Parameters<typeof releaseNotes>[0], 'changes' | 'compareUrl'> = {};
if (from) {
  const [a, b] = [commit(from), commit(to!)];
  const { changes, pullRequests } = readLog(
    git('log', '--topo-order', `--format=${LOG_FORMAT}`, `${a}..${b}`),
  );
  range = { changes, compareUrl: `https://github.com/${repo}/compare/${a}...${b}` };
  const key = process.env.XAI_API_KEY;
  if (!handWritten && changes.length > 0)
    summary = await askForHighlights({
      key,
      url: process.env.XAI_BASE_URL || 'https://api.grok.com/v1',
      model: process.env.XAI_MODEL || 'grok-4.7',
      glossary: readFileSync(join(root, 'GLOSSARY.md'), 'utf8'),
      changes,
      pullRequests: key ? readPullRequests(pullRequests) : [],
    });
}

const missing = summary && 'missing' in summary ? summary.missing : undefined;
if (missing) console.error(`no summary, so the notes hold the plain list: ${missing}`);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `summary=${missing ? 'missing' : 'ok'}\n`);
process.stdout.write(
  releaseNotes({
    version: version!,
    ...range,
    handWritten,
    highlights: summary && 'highlights' in summary ? summary.highlights : undefined,
  }),
);
