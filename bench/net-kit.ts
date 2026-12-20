// The regression net's parts that need no app: a Notebook written from a list of files, and its checksum.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Writes each file, by its path inside the Notebook, making its Folders. */
export async function writeNotebook(root: string, files: Record<string, string | Buffer>) {
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
}

/** One hash over every file's path and bytes: equal before and after means every file is back byte for byte. */
export async function checksum(root: string) {
  const hash = createHash('sha256');
  const files = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .sort();
  for (const path of files) {
    // Gone since the listing (the temp file of a write under way): not part of the Notebook.
    const bytes = await readFile(join(root, path)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (bytes) hash.update(`${path}\0`).update(bytes);
  }
  return hash.digest('hex');
}

/** Thrown by `skip`: the check cannot run where the net runs now. */
class Skipped extends Error {}
/** Ends a check as skipped, for `reason`; the net lists it and does not count it as passed or failed. */
export function skip(reason: string): never {
  throw new Skipped(reason);
}

export type Checks = {
  /**
   * Runs one check; a failure is reported and the scenario carries on.
   * `known` names the open issue that makes it fail today: its failure is listed but not counted, and its pass is a failure, so the mark goes once the issue is fixed.
   */
  check: (name: string, run: () => Promise<void>, options?: { known?: string }) => Promise<void>;
};
export type Scenario = { name: string; run: (t: Checks) => Promise<void> };

/** Runs each scenario in turn, printing `pass`, `FAIL`, `known` or `skip` per check; resolves to the number that failed. */
export async function runNet(scenarios: readonly Scenario[], print: (line: string) => void) {
  let failed = 0;
  let ran = 0;
  let known = 0;
  let skipped = 0;
  const fail = (what: string, error: unknown) => {
    failed++;
    print(`FAIL ${what}: ${error instanceof Error ? error.message : String(error)}`);
  };
  for (const scenario of scenarios) {
    const t: Checks = {
      async check(name, run, options = {}) {
        ran++;
        const what = `${scenario.name}: ${name}`;
        try {
          await run();
        } catch (error) {
          if (error instanceof Skipped) {
            skipped++;
            return print(`skip ${what}: ${error.message}`);
          }
          if (options.known === undefined) return fail(what, error);
          known++;
          const message = error instanceof Error ? error.message : String(error);
          return print(`known ${what}: ${message} (${options.known})`);
        }
        if (options.known === undefined) print(`pass ${what}`);
        else fail(what, `passes now; remove its known mark for ${options.known}`);
      },
    };
    try {
      await scenario.run(t);
    } catch (error) {
      ran++;
      fail(scenario.name, error);
    }
  }
  const also = [known && `${known} known`, skipped && `${skipped} skipped`].filter(Boolean);
  print(`${failed} failed of ${ran}${also.map((a) => `, ${a}`).join('')}`);
  return failed;
}
