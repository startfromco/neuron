/**
 * Packages the app and zips it into out/. .github/workflows/release.yml runs it on GitHub, which is what publishes
 * (docs/release.md); on your own Mac it is `pnpm release [--dry-run]`. It publishes nothing, with or without the
 * option.
 *
 * In a workflow it writes the step's outputs `zip`, its name, and `sha256`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { zipName } from './version.ts';
import { setOutputs, summarize } from './workflow.ts';

// Refuses anything else, such as the --tap that used to publish.
parseArgs({ options: { 'dry-run': { type: 'boolean' } } });

const root = resolve(import.meta.dirname, '..');
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: root, stdio: 'inherit' });
const name = zipName(pkg.version);
const zip = join(root, 'out', name);

run('pnpm', 'package');
rmSync(zip, { force: true });
run('ditto', '-c', '-k', '--keepParent', 'out/Neuron-darwin-arm64/Neuron.app', zip);
const sha256 = createHash('sha256').update(readFileSync(zip)).digest('hex');
setOutputs({ zip: name, sha256 });
summarize(`\`${name}\`, sha256 \`${sha256}\``);
