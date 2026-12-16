import type { Schedule } from "./schedule";

/**
 * Resolves with the first value given to `finish`, or `onTimeout` after `ms`. `arm` starts
 * listening and returns the function that stops it; that function is called exactly once, when the
 * promise settles, also when `finish` ran inside `arm`. The timer is cancelled by then too.
 */
export function settleOnce<T>(schedule: Schedule, ms: number, onTimeout: T, arm: (finish: (value: T) => void) => () => void): Promise<T> {
  return new Promise<T>((resolve) => {
    let done = false;
    let cancel = (): void => undefined;
    let disarm: (() => void) | null = null;
    const finish = (value: T): void => {
      if (done) return;
      done = true;
      cancel();
      disarm?.(); // null while `arm` runs: it is called below, once `arm` returns
      resolve(value);
    };
    cancel = schedule(() => finish(onTimeout), ms);
    const off = arm(finish);
    if (done) off();
    else disarm = off;
  });
}
