/**
 * For tests: the best time of `run` in milliseconds, over up to 10 tries, stopping at the first
 * under `limit`. A busy machine slows a try but never speeds one.
 */
export function fastest(limit: number, run: () => void): number {
  let best = Infinity;
  for (let i = 0; i < 10 && best >= limit; i++) {
    const started = performance.now();
    run();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}
