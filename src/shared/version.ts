/**
 * Neuron's version numbers: a Release's `1.47.0`, and a Pre-release's `1.47.0-pre.20270115.12`, which is the
 * Release it leads to, then the UTC date and the run that built it. Tags are the same text, with no `v`.
 */
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-pre\.(\d{8})\.(\d+))?$/;

/** The numbers in `version`, most important first, or null when it is not one of Neuron's. */
function parse(version: string) {
  const match = VERSION.exec(version);
  if (!match) return null;
  const [major, minor, patch] = match.slice(1, 4).map(Number);
  // A Release comes after all its Pre-releases.
  const pre = match[4] ? [Number(match[4]), Number(match[5])] : [Infinity, Infinity];
  return [major, minor, patch, ...pre];
}

export const isRelease = (version: string) => /^\d+\.\d+\.\d+$/.test(version);
export const isPreRelease = (version: string) => parse(version) !== null && !isRelease(version);

/** Below zero when `a` is the older version, above when it is the newer; throws on any other text. */
export function compareVersions(a: string, b: string) {
  const [x, y] = [a, b].map((version) => {
    const parts = parse(version);
    if (!parts) throw new Error(`not a version of Neuron: ${version}`);
    return parts;
  });
  const i = x.findIndex((part, at) => part !== y[at]);
  return i < 0 ? 0 : x[i] < y[i] ? -1 : 1;
}
