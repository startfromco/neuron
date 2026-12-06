/** The update check (spec section 19): Neuron cannot update itself while unsigned, so it only says a newer release exists. */

const parts = (version: string) => version.replace(/^v/, '').split('.').map(Number);

/** Whether `latest` is a higher plain version number (`1.2.3`, a leading `v` allowed) than `current`. */
export function newer(current: string, latest: string) {
  const [a, b] = [parts(current), parts(latest)];
  if (b.some(Number.isNaN)) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if ((b[i] ?? 0) !== (a[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0);
  return false;
}

/**
 * The version of the latest GitHub Release of `repo` (`owner/name`) when it is newer than
 * `current`; null when it is not, or when the check fails, is offline or takes over `timeout` ms.
 */
export async function latestRelease(
  current: string,
  repo: string,
  fetch: typeof globalThis.fetch = globalThis.fetch,
  timeout = 10_000,
): Promise<string | null> {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) return null;
    const { tag_name: tag } = (await response.json()) as { tag_name?: unknown };
    return typeof tag === 'string' && newer(current, tag) ? tag.replace(/^v/, '') : null;
  } catch {
    return null;
  }
}
