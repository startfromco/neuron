/**
 * Decides once what .github/workflows/after-release.yml does for a Release that was just published: its version,
 * its zip's checksum as GitHub has it, and the casks that get it. Run it on `main`, in a full clone with its tags.
 *
 *   GH_TOKEN=…  TAG=<the published tag>  node scripts/after-release.ts
 *
 * It writes the step's outputs `version`, `sha256` and `casks` (a JSON list), or none when there is nothing to do:
 * the tag is not a Release's number, or it is a draft or a pre-release on GitHub.
 */
import { isPreRelease, isRelease } from '../src/shared/version.ts';
import { holds, readTags } from './history.ts';
import { lastVersion, zipName } from './version.ts';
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

if (!holds('HEAD', tag)) end('error', `${tag} is not on main: its code was never merged`);

const zip = zipName(tag);
const sha256 = release.assets
  .find(({ name }) => name === zip)
  ?.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1];
if (!sha256) end('error', `${tag} has no ${zip} with a sha256`);

const pre = lastVersion(readTags().filter(isPreRelease));
const holdsPre = !pre || holds(`refs/tags/${tag}`, pre);
if (!holdsPre)
  warn(`neuron@pre stays where it is: ${pre} has code that ${tag} lacks, and would be lost`);

setOutputs({
  version: tag,
  sha256,
  casks: JSON.stringify(['neuron', ...(holdsPre ? ['neuron@pre'] : [])]),
});
