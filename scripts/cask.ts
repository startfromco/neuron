/** The cask text for one release: `template` with its `version` and `sha256` lines replaced. */
export function cask(template: string, version: string, sha256: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a plain version number: ${version}`);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`not a sha256: ${sha256}`);
  return template
    .replace(/^ {2}version ".*"$/m, `  version "${version}"`)
    .replace(/^ {2}sha256 ".*"$/m, `  sha256 "${sha256}"`);
}
