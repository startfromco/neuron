/** The update check (spec section 19): Neuron cannot update itself while unsigned, so it only says a newer version exists. */
import type { Update } from '../shared/notebook';
import { compareVersions, isPreRelease, isRelease } from '../shared/version';

type Published = { tag_name: string; draft: boolean };

/**
 * The newest version published in `repo` (`owner/name`) that suits `current`: of either kind for a
 * Pre-release, only a Release for a Release. Null when `current` is the newest, or when the check
 * fails, is offline or takes over `timeout` ms.
 */
export async function findUpdate(
  current: string,
  repo: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
  timeout = 10_000,
): Promise<Update | null> {
  const pre = isPreRelease(current);
  // The list is not promised in version order, so take GitHub's largest page: at about 52 Pre-releases a year, 100
  // covers over a year, and only a version with 100 others listed before it is missed.
  const path = pre ? 'releases?per_page=100' : 'releases/latest';
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) return null;
    const body = await response.json();
    const published: Published[] = pre ? body : [body];
    const version = published
      .filter(({ draft }) => !draft)
      .map(({ tag_name: tag }) => tag)
      .filter((tag) => isRelease(tag) || (pre && isPreRelease(tag)))
      .sort(compareVersions)
      .at(-1);
    if (!version || compareVersions(version, current) <= 0) return null;
    // By the version running: that is the cask installed.
    return { version, command: `brew upgrade --cask ${pre ? 'neuron@pre' : 'neuron'}` };
  } catch {
    return null;
  }
}
