/** Milliseconds `run` takes, the best of `tries` runs (a cold JIT is not the code's cost). */
export function timed(run: () => void, tries = 3): number {
  let best = Infinity;
  for (let i = 0; i < tries; i++) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}
