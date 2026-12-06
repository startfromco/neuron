// Writes the test Notebook. Usage: npm run bench:notebook -- [folder], default <OS temp dir>/neuron-test-notebook
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { testNotebook } from './test-notebook.ts';

const root = resolve(process.argv[2] ?? join(tmpdir(), 'neuron-test-notebook'));
mkdirSync(root, { recursive: true });
if (readdirSync(root).length)
  throw new Error(`${root} is not empty; remove it or pick another folder`);

for (const { path, content } of testNotebook()) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}
console.log(`Wrote the test Notebook to ${root}`);
