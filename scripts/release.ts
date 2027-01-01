/**
 * Packages the app on this Mac and zips it into out/, as .github/workflows/release.yml does on GitHub, which is
 * what publishes (docs/release.md). This publishes nothing, with or without the option.
 *
 *   pnpm release [--dry-run]
 */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };

// Refuses anything else, such as the --tap that used to publish.
parseArgs({ options: { 'dry-run': { type: 'boolean' } } });

const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: resolve(import.meta.dirname, '..'), stdio: 'inherit' });
const zip = `out/Neuron-${pkg.version}-arm64.zip`;

run('pnpm', 'package');
rmSync(resolve(import.meta.dirname, '..', zip), { force: true });
run('ditto', '-c', '-k', '--keepParent', 'out/Neuron-darwin-arm64/Neuron.app', zip);
run('shasum', '-a', '256', zip);
