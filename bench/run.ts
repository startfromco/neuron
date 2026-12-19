// Runs every budget check against the packaged app. Usage: pnpm bench [notebook folder]
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checks, launch, SUPPORT, verdict } from './budget.ts';

const app = resolve('out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron');
const notebook = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-test-notebook'));
if (!existsSync(app)) throw new Error(`No packaged app at ${app}; run pnpm package`);
if (!existsSync(notebook))
  throw new Error(`No test Notebook at ${notebook}; run pnpm bench:notebook`);

// Everything the app registered and kept for this run goes with its support folder.
process.on('exit', () => rmSync(SUPPORT, { recursive: true, force: true }));

// The warm checks assume a settled Notebook: an index still building in main, or Notes still being copied, slows every open.
await launch({ app, notebook }, 'settled');

// The budgets hold on battery (spec section 3), so say which power this run had.
console.log(spawnSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).stdout.split('\n')[0]);
// App size is recorded, never judged (spec section 3).
const kb = Number(
  spawnSync('du', ['-sk', resolve(app, '../../..')], { encoding: 'utf8' }).stdout.split('\t')[0],
);
console.log(`App size: ${Math.round(kb / 1024)} MB`);

let failed = false;
for (const check of checks) {
  const { ms, recorded, wrong } = await check.measure({ app, notebook });
  const result = wrong ? 'FAIL' : verdict(ms, check.budgetMs);
  failed ||= result === 'FAIL';
  const unit = check.unit ?? 'ms';
  console.log(`${result}  ${check.name}: ${ms} ${unit} (budget ${check.budgetMs} ${unit})`);
  if (recorded) console.log(`      ${recorded}`);
  if (wrong) console.log(`      wrong: ${wrong}`);
}
process.exitCode = failed ? 1 : 0;
