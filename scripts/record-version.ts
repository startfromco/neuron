/**
 * Writes a published version into a file on the `main` of one of our repos, as one commit made through GitHub's API
 * by whoever the token is for. Only the version's own lines change. A file already at that version, or a later one,
 * is left alone, so this can be run again at any time.
 *
 *   GH_TOKEN=…  VERSION=<number>  node scripts/record-version.ts      with one of
 *     REPO=startfromco/homebrew-tap  FILE=Casks/neuron.rb  SHA256=<the zip's>      (or Casks/neuron@pre.rb)
 *     REPO=startfromco/neuron  FILE=package.json
 *
 * TRIAL=true shows the change and makes none.
 */
import { setTimeout } from 'node:timers/promises';
import { compareVersions, isPreRelease, isRelease } from '../src/shared/version.ts';
import { end, gh, need, summarize } from './workflow.ts';

const [repo, file, version] = [need('REPO'), need('FILE'), need('VERSION')];
const trial = process.env.TRIAL === 'true';
const cask = /^Casks\/(.+)\.rb$/.exec(file)?.[1];
const sha256 = cask && need('SHA256');

if (!isRelease(version) && !(cask === 'neuron@pre' && isPreRelease(version)))
  end('error', `not a version for ${file}: ${version}`);
if (sha256 && !/^[0-9a-f]{64}$/.test(sha256)) end('error', `not a sha256: ${sha256}`);

const fields: [RegExp, string][] = cask
  ? [
      [/^( {2}version ")(.*)(")$/gm, version],
      [/^( {2}sha256 ")(.*)(")$/gm, sha256!],
    ]
  : [[/^( {2}"version": ")(.*)(",)$/gm, version]];
const path = `repos/${repo}/contents/${file}`;

for (let tries = 1; ; tries++) {
  let found: { content: string; sha: string };
  try {
    found = gh([`${path}?ref=main`]);
  } catch (error) {
    if (!cask || !/HTTP 404/.test(String(error))) throw error;
    const branch = `feat/${cask.replace('@', '-')}`;
    const missing = `${repo} has no ${file} yet`;
    if (trial) end('notice', `${missing}, so there is no change to show`);
    end(
      'error',
      `${missing}. In its pull request from ${branch}, put version "${version}" and sha256 "${sha256}", merge it with a merge commit, then choose "Re-run failed jobs" here`,
    );
  }

  const before = Buffer.from(found.content, 'base64').toString();
  let after = before;
  let current = '';
  for (const [line, value] of fields) {
    const matches = [...before.matchAll(line)];
    if (matches.length !== 1)
      end('error', `${file} in ${repo} has ${matches.length} lines like ${line}, not one`);
    current ||= matches[0]![2]!;
    after = after.replace(line, (_, before, _old, rest) => before + value + rest);
  }
  if (after === before || compareVersions(current, version) > 0)
    end('notice', `${file} in ${repo} is already at ${current}: nothing to change for ${version}`);

  const lines = after.split('\n');
  const diff = before
    .split('\n')
    .flatMap((old, i) => (old === lines[i] ? [] : [`-${old}`, `+${lines[i]}`]))
    .join('\n');
  const change = `${trial ? 'Would change' : 'Changed'} ${file} in ${repo}:\n\n\`\`\`diff\n${diff}\n\`\`\``;
  try {
    if (!trial)
      gh(
        ['--method', 'PUT', path, '--input', '-'],
        JSON.stringify({
          message: cask
            ? `chore: update ${cask} to ${version}`
            : `chore(release): prepare ${version}`,
          content: Buffer.from(after).toString('base64'),
          sha: found.sha,
          branch: 'main',
        }),
      );
    console.log(change);
    summarize(change);
    break;
  } catch (error) {
    // `main` moved since the read: start over from what is there now.
    if (tries === 5 || !/HTTP 409/.test(String(error))) throw error;
    await setTimeout(tries * 1000);
  }
}
