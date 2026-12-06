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
];
