// Runs every budget check against the packaged app. Usage: npm run bench -- [notebook folder]
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checks, verdict } from './budget.ts';

const app = resolve('out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron');
const notebook = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-test-notebook'));
if (!existsSync(app)) throw new Error(`No packaged app at ${app}; run npm run package`);
if (!existsSync(notebook))
  throw new Error(`No test Notebook at ${notebook}; run npm run bench:notebook`);

let failed = false;
for (const check of checks) {
  const { ms, recorded } = await check.measure({ app, notebook });
  const result = verdict(ms, check.budgetMs);
  failed ||= result === 'FAIL';
  console.log(`${result}  ${check.name}: ${ms} ms (budget ${check.budgetMs} ms)`);
  if (recorded) console.log(`      ${recorded}`);
}
process.exitCode = failed ? 1 : 0;
