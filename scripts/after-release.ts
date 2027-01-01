/**
 * Decides once what .github/workflows/after-release.yml does for a Release that was just published: its version,
 * its zip's checksum as GitHub has it, and the casks that get it. Run it in a full clone with its tags.
 *
 *   GH_TOKEN=…  TAG=<the published tag>  node scripts/after-release.ts
 *
 * It writes the step's outputs `version`, `sha256` and `casks` (a JSON list), or none when there is nothing to do:
 * the tag is not a Release's number, or it is a draft or a pre-release on GitHub.
 */
import { spawnSync } from 'node:child_process';
import { isPreRelease, isRelease } from '../src/shared/version.ts';
import { lastVersion } from './version.ts';
import { end, gh, need, setOutputs, warn } from './workflow.ts';

const [tag, repo] = [need('TAG'), need('GITHUB_REPOSITORY')];
if (!isRelease(tag)) end('notice', `${tag} is not a Release of Neuron: nothing to do`);

const release: {
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; digest: string | null }[];
} = gh([`repos/${repo}/releases/tags/${tag}`]);
if (release.draft || release.prerelease)
  end('notice', `${tag} is not public as a Release: nothing to do`);

const zip = `Neuron-${tag}-arm64.zip`;
const sha256 = release.assets
  .find(({ name }) => name === zip)
  ?.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1];
if (!sha256) end('error', `${tag} has no ${zip} with a sha256`);

const git = (...args: string[]) => spawnSync('git', args, { encoding: 'utf8' });
const pre = lastVersion(git('tag').stdout.split('\n').filter(isPreRelease));
const holdsPre =
  !pre || git('merge-base', '--is-ancestor', `refs/tags/${pre}`, `refs/tags/${tag}`).status === 0;
if (!holdsPre)
  warn(`neuron@pre stays where it is: ${pre} has code that ${tag} lacks, and would be lost`);

setOutputs({
  version: tag,
  sha256,
  casks: JSON.stringify(['neuron', ...(holdsPre ? ['neuron@pre'] : [])]),
});
