// Opens a Note the cloud sync has made online-only and fails if the open waits on the download.
// Usage: node --experimental-strip-types bench/online-only.ts <Notebook in a cloud sync folder> [Note path]
// Not part of `pnpm bench`: it needs a real cloud sync folder (Dropbox, iCloud Drive). See bench/README.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { explorerState } from '../src/main/explorer-state.ts';
import { inPage, launch, SUPPORT } from './budget.ts';

const app = resolve('out/Neuron-darwin-arm64/Neuron.app/Contents/MacOS/Neuron');
if (!existsSync(app)) throw new Error(`No packaged app at ${app}; run pnpm package`);
if (!process.argv[2]) throw new Error('Give a Notebook inside a cloud sync folder');
const notebook = resolve(process.argv[2]);
const note = process.argv[3] ?? readdirSync(notebook).find((name) => name.endsWith('.md'));
if (!note) throw new Error(`No Note at the root of ${notebook}`);
const file = join(notebook, note);
process.on('exit', () => rmSync(SUPPORT, { recursive: true, force: true }));

/** Online-only, read as Neuron reads it: the macOS `dataless` flag, which never downloads. */
const online = () =>
  execFileSync('/usr/bin/find', [file, '-maxdepth', '0', '-flags', '+dataless'], {
    encoding: 'utf8',
  }).trim() !== '';
/** What Finder's Remove Download does. The file's contents stay in the cloud. */
const EVICT = `function run([path]) {
  ObjC.import('Foundation');
  const error = $();
  if (!$.NSFileManager.defaultManager.evictUbiquitousItemAtURLError($.NSURL.fileURLWithPath(path), error))
    throw new Error(ObjC.unwrap(error.localizedDescription));
}`;
/** Tries `ok` for up to about ten seconds, and says whether it held. */
const wait = (ok: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (ok()) return true;
    execFileSync('/bin/sleep', ['0.1']);
  }
  return false;
};
/** Takes the Note's download away. Neuron, when running, fetches it again at once, so nothing here waits to see it gone. */
function evict() {
  // A download still on its way (Neuron's own, after the open before) keeps the file busy.
  if (!wait(() => !online())) throw new Error(`${note} never downloaded`);
  const gone = wait(() => {
    try {
      execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', EVICT, file], {
        stdio: 'pipe',
      });
      return true;
    } catch {
      return false; // "couldn't be locked": the cloud sync is still busy with a file it just downloaded
    }
  });
  if (!gone)
    throw new Error(`${note} did not go online-only: is ${notebook} in a cloud sync folder?`);
}

/** Runs in the window: Enter on the selected Note, timed until its text shows, then Command+W; says whether a "Fetching…" line was ever in the page. */
const OPEN = `(async () => {
  const path = ${JSON.stringify(note)};
  const waiting = () => /Fetching your (note|drawing)/.test(document.body.innerText) || !!document.querySelector('.downloading');
  let waited = waiting();
  const until = (ok) => new Promise((done) => {
    const check = () => { waited ||= waiting(); if (ok()) { observer.disconnect(); removeEventListener('focusin', check); done(); } };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    addEventListener('focusin', check);
    check();
  });
  const key = (key, mods = {}) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
  // No one presses Enter in the frame the window appears: the page gets its first idle moment, as it would.
  await new Promise((idle) => requestIdleCallback(() => requestAnimationFrame(() => setTimeout(idle)), { timeout: 2000 }));
  document.querySelector('[role=tree]').focus();
  const start = performance.now();
  key('Enter');
  await until(() => document.querySelector('.editor [data-note]')?.dataset.note === path);
  document.body.getBoundingClientRect();
  const ms = performance.now() - start;
  const chars = document.querySelector('.editor .cm-content').innerText.length;
  key('w', { metaKey: true });
  await until(() => !document.querySelector('.editor') && document.activeElement?.getAttribute('role') === 'tree');
  return { ms, waited, chars };
})()`;
type Opened = { ms: number; waited: boolean; chars: number; kept: boolean };

// Neuron has had this Notebook open with the Note downloaded; then the cloud sync takes the download away.
readFileSync(file);
await launch({ app, notebook }, 'settled');
evict();
if (!online())
  throw new Error(`${note} did not go online-only: is ${notebook} in a cloud sync folder?`);
await explorerState(SUPPORT, notebook).saveTabs({ tabs: [], selected: note });
// `kept` is looked at the moment the page answers: still online-only then, the text can only have come from Neuron's copy.
const [first, again] = (await inPage({ app, notebook }, OPEN, async (value, _pid, ask) => {
  const first = { ...(value as object), kept: online() };
  // The session's first open pays for the Editor's first draw. Once more, the download taken away again while Neuron runs.
  evict();
  return [first, { ...((await ask(OPEN)) as object), kept: online() }];
})) as [Opened, Opened];

/** A frame at 60 Hz is 16.7 ms: an open that takes three has visibly waited. */
const BUDGET = 50;
let failed = false;
for (const [name, { ms, waited, chars, kept }] of [
  ['first of the session', first],
  ['again', again],
] as const) {
  const pass = !waited && ms <= BUDGET && chars > 0;
  failed ||= !pass;
  console.log(
    `${pass ? 'pass' : 'FAIL'}  Open an online-only Note, ${name}: ${ms.toFixed(1)} ms (budget ${BUDGET} ms), ` +
      `"Fetching…" ${waited ? 'SHOWN' : 'never shown'}, ${chars} characters on screen` +
      (kept ? ', from the kept copy with the file still online-only' : ', file downloaded by then'),
  );
}
process.exitCode = failed ? 1 : 0;
