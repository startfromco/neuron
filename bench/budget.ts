/** The budget checks of docs/spec.md section 3. See bench/README.md to add one. */
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { explorerState, notebookDir } from '../src/main/explorer-state.ts';

/** What a check gets: the packaged app's executable and the test Notebook folder. */
export type Run = { app: string; notebook: string };

export type Check = {
  name: string;
  budgetMs: number;
  /** Returns the measured time in ms, plus anything worth recording that never fails the run. */
  measure: (run: Run) => Promise<{ ms: number; recorded?: string }>;
};

/** Missing a budget by up to 20% still passes (spec section 3, Enforcement). */
export const verdict = (ms: number, budgetMs: number) => (ms <= budgetMs * 1.2 ? 'pass' : 'FAIL');

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

/**
 * Launches the app on the Notebook and resolves with the ms from process start to `signal`. With
 * NEURON_BENCH=1 the app prints `neuron:usable <ms>` once the renderer has painted the loaded list,
 * and `neuron:indexed <ms>` once the Search index is complete.
 */
export function launch({ app, notebook }: Run, signal = 'usable'): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(app, [notebook], { env: { ...process.env, NEURON_BENCH: '1' } });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`the app did not report ${signal} within 30 s`));
    }, 30_000);
    child.stdout.on('data', (data: Buffer) => {
      const match = new RegExp(`neuron:${signal} (\\d+)`).exec(data.toString());
      if (!match) return;
      clearTimeout(timer);
      child.once('exit', () => resolve(Number(match[1])));
      child.kill();
    });
    child.once('error', reject);
  });
}

/**
 * Launches the app with DevTools on a free port and, once it reports usable, evaluates
 * `expression` in the window and resolves with its value. Used by checks that drive the UI.
 */
export function inPage({ app, notebook }: Run, expression: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(app, [notebook, '--remote-debugging-port=0'], {
      env: { ...process.env, NEURON_BENCH: '1' },
    });
    const fail = (error: Error) => {
      clearTimeout(timer);
      child.kill();
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error('the app did not answer within 30 s')), 30_000);
    let port: string | undefined;
    let usable = false;
    let asked = false;
    async function evaluate() {
      if (!port || !usable || asked) return;
      asked = true;
      const pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
        type: string;
        webSocketDebuggerUrl: string;
      }[];
      const socket = new WebSocket(
        pages.find((page) => page.type === 'page')!.webSocketDebuggerUrl,
      );
      socket.onopen = () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression, awaitPromise: true, returnByValue: true },
          }),
        );
      socket.onmessage = (event) => {
        const { result, error } = JSON.parse(String(event.data));
        socket.close();
        if (error || result.exceptionDetails)
          return fail(new Error(JSON.stringify(error ?? result.exceptionDetails)));
        clearTimeout(timer);
        child.once('exit', () => resolve(result.result.value));
        child.kill();
      };
    }
    child.stderr.on('data', (data: Buffer) => {
      port ??= /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(data.toString())?.[1];
      evaluate().catch(fail);
    });
    child.stdout.on('data', (data: Buffer) => {
      usable ||= data.toString().includes('neuron:usable');
      evaluate().catch(fail);
    });
    child.once('error', reject);
  });
}

/**
 * Runs in the window: folds, then times Right on the top-level Folder with the most items,
 * from the keydown to the new rows committed and laid out (not painted). Returns each run in ms.
 */
const UNFOLD = `(async () => {
  const tree = document.querySelector('[role=tree]');
  const press = (key) => tree.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const count = (row) => Number(row.querySelector('.detail').textContent);
  const folders = [...document.querySelectorAll('[role=treeitem][aria-level="1"][aria-expanded]')];
  const biggest = folders.sort((a, b) => count(b) - count(a))[0];
  biggest.click();
  tree.focus();
  if (biggest.getAttribute('aria-expanded') === 'true') press('ArrowLeft');
  const runs = [];
  for (let i = 0; i < 15; i++) {
    await new Promise((settled) => requestAnimationFrame(() => setTimeout(settled)));
    const start = performance.now();
    press('ArrowRight');
    await new Promise((committed) => setTimeout(committed)); // React commits in a microtask
    document.body.getBoundingClientRect();
    runs.push(performance.now() - start);
    if (biggest.getAttribute('aria-expanded') !== 'true') throw new Error('nothing unfolded');
    press('ArrowLeft');
  }
  return { items: count(biggest), runs };
})()`;

/** Every Note in the Notebook with its size in bytes, smallest first. Paths are `/`-separated. */
function notesBySize(notebook: string) {
  return (readdirSync(notebook, { recursive: true }) as string[])
    .filter((path) => path.endsWith('.md') && !path.split(sep).some((part) => part.startsWith('.')))
    .map((path) => ({
      path: path.split(sep).join('/'),
      bytes: statSync(join(notebook, path)).size,
    }))
    .sort((a, b) => a.bytes - b.bytes);
}

/** The largest Note up to `bytes`, and the one just below it. */
function notesUpTo(notebook: string, bytes: number) {
  const notes = notesBySize(notebook).filter((note) => note.bytes <= bytes);
  if (notes.length < 2) throw new Error(`the Notebook needs two Notes up to ${bytes} bytes`);
  return [notes.at(-1)!, notes.at(-2)!];
}

const SUPPORT = join(homedir(), 'Library/Application Support/Neuron');

/** Forgets everything this Mac keeps for the Notebook (saved list, Tabs, Search index), as on its first open. */
const forget = (notebook: string) =>
  rmSync(notebookDir(SUPPORT, notebook), { recursive: true, force: true });

/** Sets the Tabs and selected row the app restores at its next launch on the Notebook, as the app keeps them. */
const restoreAtLaunch = (notebook: string, tabs: string[], selected: string) =>
  explorerState(SUPPORT, notebook).saveTabs({
    tabs,
    selected,
  });

/**
 * In-window helpers for the Editor checks: `key` presses a key where focus is, `until` resolves
 * as soon as `ok()` holds after a DOM or focus change, and `timed` times one action to `ok`,
 * up to layout (not paint).
 */
const HELPERS = `
  const key = (key, mods = {}) => (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
  const until = (ok) => new Promise((done) => {
    if (ok()) return done();
    const check = () => { if (ok()) { observer.disconnect(); removeEventListener('focusin', check); done(); } };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    addEventListener('focusin', check);
  });
  const frame = () => new Promise((settled) => requestAnimationFrame(() => setTimeout(settled)));
  const showing = (path) => () => document.querySelector('.editor [data-note]')?.dataset.note === path;
  const explorer = () => !document.querySelector('.editor') && document.activeElement?.getAttribute('role') === 'tree';
  const timed = async (act, ok) => {
    await frame();
    const start = performance.now();
    act();
    await until(ok);
    document.body.getBoundingClientRect();
    return performance.now() - start;
  };
`;

/** Runs in the window: Enter on the selected Note, timed until it shows in the Editor; Command+W puts it back. */
const open = (path: string) => `(async () => {
  ${HELPERS}
  const path = ${JSON.stringify(path)};
  const runs = [];
  for (let i = 0; i < 11; i++) {
    document.querySelector('[role=tree]').focus();
    runs.push(await timed(() => key('Enter'), showing(path)));
    key('w', { metaKey: true });
    await until(explorer);
  }
  return runs;
})()`;

/** Runs in the window: with two Tabs open, times Command+1 and Command+2 alternately, then Esc from each. */
const SWITCH_AND_PUT_AWAY = (paths: string[]) => `(async () => {
  ${HELPERS}
  const paths = ${JSON.stringify(paths)};
  for (const n of [1, 2]) { key(String(n), { metaKey: true }); await until(showing(paths[n - 1])); }
  const switches = [], putAways = [];
  for (let i = 0; i < 15; i++) {
    const n = (i % 2) + 1;
    switches.push(await timed(() => key(String(n), { metaKey: true }), showing(paths[n - 1])));
    putAways.push(await timed(() => key('Escape'), explorer));
    key(String(n), { metaKey: true });
    await until(showing(paths[n - 1]));
  }
  return { switches, putAways };
})()`;

/**
 * Runs in the window: opens Search, waits for a complete index, then types each query a letter at a
 * time and times every keystroke until its results are laid out. Returns each run in ms.
 */
const TYPE_IN_SEARCH = (queries: string[]) => `(async () => {
  ${HELPERS}
  key('f', { metaKey: true, shiftKey: true });
  await until(() => document.activeElement?.classList.contains('search-field'));
  const field = document.activeElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const type = (text) => { setValue.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); };
  const shown = (text) => () => document.querySelector('.search')?.dataset.query === text;
  type('index');
  await until(() => shown('index')() && !('indexing' in document.querySelector('.search').dataset));
  const runs = [];
  for (const query of ${JSON.stringify(queries)}) {
    type('');
    await until(shown(''));
    for (let i = 1; i <= query.length; i++)
      runs.push(await timed(() => type(query.slice(0, i)), shown(query.slice(0, i))));
  }
  return runs;
})()`;

const summary = (runs: number[]) => ({
  ms: Math.round(median(runs) * 10) / 10,
  runs: runs.map((r) => r.toFixed(1)).join(', '),
});

async function timeOpen(run: Run, maxBytes: number) {
  const [note] = notesUpTo(run.notebook, maxBytes);
  await restoreAtLaunch(run.notebook, [], note!.path);
  const { ms, runs } = summary((await inPage(run, open(note!.path))) as number[]);
  return { ms, recorded: `${note!.path} (${Math.round(note!.bytes / 1024)} KB); runs ${runs} ms` };
}

async function switchAndPutAway(run: Run) {
  const notes = notesUpTo(run.notebook, 100 * 1024).map((note) => note.path);
  await restoreAtLaunch(run.notebook, notes, notes[0]!);
  return (await inPage(run, SWITCH_AND_PUT_AWAY(notes))) as {
    switches: number[];
    putAways: number[];
  };
}

export const checks: Check[] = [
  {
    name: 'Launch, warm start: process start to a usable list',
    budgetMs: 800,
    async measure(run) {
      // A true cold start needs the disk cache purged, which needs sudo; recorded only, never judged.
      const purged = spawnSync('sudo', ['-n', '/usr/sbin/purge']).status === 0;
      const first = await launch(run);
      const recorded = purged
        ? `true cold start ${first} ms`
        : `true cold start not measured (needs passwordless \`sudo purge\`); first launch ${first} ms`;
      const warm = [];
      for (let i = 0; i < 7; i++) warm.push(await launch(run));
      return { ms: median(warm), recorded: `${recorded}; warm runs ${warm.join(', ')} ms` };
    },
  },
  {
    name: 'Unfold a Folder: keydown to the new rows laid out',
    budgetMs: 16,
    async measure(run) {
      const { items, runs } = (await inPage(run, UNFOLD)) as { items: number; runs: number[] };
      const ms = Math.round(median(runs) * 10) / 10;
      return {
        ms,
        recorded: `${items} items; runs ${runs.map((r) => r.toFixed(1)).join(', ')} ms`,
      };
    },
  },
  {
    name: 'Open a Note up to 100 KB: Enter to rendered and ready to type',
    budgetMs: 50,
    measure: (run) => timeOpen(run, 100 * 1024),
  },
  {
    name: 'Open a 1 MB Note: Enter to rendered and ready to type',
    budgetMs: 200,
    measure: (run) => timeOpen(run, 2 * 1024 * 1024),
  },
  {
    name: 'Switch Tab: Command+number to the Note shown',
    budgetMs: 50,
    async measure(run) {
      const { ms, runs } = summary((await switchAndPutAway(run)).switches);
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'Put away with Esc: keydown to the Explorer focused',
    budgetMs: 50,
    async measure(run) {
      const { ms, runs } = summary((await switchAndPutAway(run)).putAways);
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'Search results per keystroke: typing to the results laid out',
    budgetMs: 50,
    async measure(run) {
      await launch(run, 'indexed'); // the index is complete before this launch types
      const { ms, runs } = summary(
        (await inPage(run, TYPE_IN_SEARCH(['garden plan', 'quiet "summer market']))) as number[],
      );
      return { ms, recorded: `runs ${runs} ms` };
    },
  },
  {
    name: 'First open of a Notebook: process start to a usable Explorer',
    budgetMs: 2000,
    async measure(run) {
      forget(run.notebook);
      return { ms: await launch(run) };
    },
  },
  {
    name: 'First open of a Notebook: process start to Search complete',
    budgetMs: 10_000,
    async measure(run) {
      forget(run.notebook);
      return { ms: await launch(run, 'indexed') };
    },
  },
];
