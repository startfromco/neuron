/** The budget checks of docs/spec.md section 3. See bench/README.md to add one. */
import { spawn, spawnSync } from 'node:child_process';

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
 * Launches the app on the Notebook and resolves with the ms from process start to "usable":
 * the app prints `neuron:usable <ms>` once the renderer has painted the loaded list (NEURON_BENCH=1).
 */
export function launch({ app, notebook }: Run): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(app, [notebook], { env: { ...process.env, NEURON_BENCH: '1' } });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('the app did not report usable within 30 s'));
    }, 30_000);
    child.stdout.on('data', (data: Buffer) => {
      const match = /neuron:usable (\d+)/.exec(data.toString());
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
];
