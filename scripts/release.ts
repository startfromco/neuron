/**
 * One release (spec section 19, steps in docs/release.md): package the Apple silicon app, zip it,
 * publish the zip as a GitHub Release, and write the cask's version and checksum into the tap.
 *
 *   npm run release -- --tap ~/code/homebrew-neuron      (or NEURON_TAP=… npm run release)
 *   npm run release -- --dry-run                         builds, zips and checksums into out/, prints the rest
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cask } from './cask.ts';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const tapArg = args.indexOf('--tap');
const tap = tapArg >= 0 ? args[tapArg + 1] : process.env.NEURON_TAP;
if (!dry && !tap) throw new Error('name the tap checkout: --tap <path> or NEURON_TAP');

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version: string = pkg.version;
const repo = String(pkg.repository).replace(/^github:/, '');

/** Runs a command, showing it first; `publish` commands are only shown in a dry run. */
const run = (publish: boolean, command: string, ...rest: string[]) => {
  console.log(
    `$ ${[command, ...rest].map((a) => (/\s/.test(a) || a === '' ? `'${a}'` : a)).join(' ')}`,
  );
  if (!(dry && publish)) execFileSync(command, rest, { cwd: root, stdio: 'inherit' });
};

const app = join(root, 'out', 'Neuron-darwin-arm64', 'Neuron.app');
const zip = join(root, 'out', `Neuron-${version}-arm64.zip`);
const template = readFileSync(join(root, 'packaging', 'neuron.rb'), 'utf8');
cask(template, version, '0'.repeat(64)); // refuses a version that is not plain numbers before building

run(false, 'npm', 'run', 'package');
rmSync(zip, { force: true });
run(false, 'ditto', '-c', '-k', '--keepParent', app, zip);
const sha256 = createHash('sha256').update(readFileSync(zip)).digest('hex');
console.log(`sha256 ${sha256}`);

run(
  true,
  'gh',
  'release',
  'create',
  version,
  zip,
  '--repo',
  repo,
  '--title',
  version,
  '--notes',
  '',
);

const out = dry ? join(root, 'out', 'neuron.rb') : join(resolve(tap!), 'Casks', 'neuron.rb');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, cask(template, version, sha256));
console.log(`wrote ${out}`);
const tapDir = tap ? resolve(tap) : '<tap>';
run(true, 'git', '-C', tapDir, 'add', 'Casks/neuron.rb');
run(true, 'git', '-C', tapDir, 'commit', '-m', `neuron ${version}`);
run(true, 'git', '-C', tapDir, 'push');
