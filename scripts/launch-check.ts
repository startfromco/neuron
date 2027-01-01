/**
 * Opens the app in a zip as a person gets it: unpacked, on a small throwaway Notebook. Passes when its window is
 * usable, lists the Notebook's Note, and the app says it is `<version>`. Leaves nothing behind.
 *
 *   node --experimental-strip-types scripts/launch-check.ts <zip> <version>
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../bench/drive.ts';

const [zip, version] = process.argv.slice(2);
if (!zip || !version) throw new Error('usage: launch-check.ts <zip> <version>');

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'neuron-launch-')));
// After drive.ts's own exit handler, which kills an app still running.
process.on('exit', () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

execFileSync('ditto', ['-x', '-k', zip, dir]);
const contents = join(dir, 'Neuron.app', 'Contents');
const notebook = join(dir, 'Notebook');
mkdirSync(notebook);
writeFileSync(join(notebook, 'Launch check.md'), 'Hello.\n');

const same = (what: string, found: string) => {
  if (found !== version) throw new Error(`${what} says ${found}, not ${version}`);
};
// What the About panel shows.
same(
  'Info.plist',
  execFileSync(
    'plutil',
    ['-extract', 'CFBundleShortVersionString', 'raw', join(contents, 'Info.plist')],
    { encoding: 'utf8' },
  ).trim(),
);

const app = await launch({
  app: join(contents, 'MacOS', 'Neuron'),
  notebook,
  support: join(dir, 'support'),
  // A new Mac looks an unsigned app over before its first launch.
  usableMs: 60_000,
});
await app.page.until(
  `document.querySelector('[role=tree]')?.textContent.includes('Launch check')`,
  'the Note in the Explorer',
  10_000,
);
// Electron puts app.getVersion() in the user agent.
same('the app', await app.page.evaluate(`/Neuron\\/(\\S+)/i.exec(navigator.userAgent)?.[1]`));
await app.quit();
console.log(`Neuron ${version} opened ${app.output().match(/neuron:usable \d+/)?.[0]} ms`);
process.exit(0);
