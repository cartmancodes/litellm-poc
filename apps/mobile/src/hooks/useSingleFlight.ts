import { useCallback, useRef, useState } from "react";

import { useAlive } from "./useAlive";

/**
 * One run at a time: `go` while a run is out does nothing, and `busy` says one is. A run that
 * fails frees it as one that finishes does (its rejection is not caught here); `busy` is not set
 * after the screen left. `go` is the same function while `run` is.
 */
export function useSingleFlight<A extends unknown[]>(run: (...args: A) => Promise<void>): { busy: boolean; go: (...args: A) => void } {
  const [busy, setBusy] = useState(false);
  const out = useRef(false);
  const alive = useAlive();
  const go = useCallback(
    (...args: A) => {
      if (out.current) return;
      out.current = true;
      setBusy(true);
      void run(...args).finally(() => {
        out.current = false;
        if (alive()) setBusy(false);
      });
    },
    [run, alive],
  );
  return { busy, go };
}

/**
 * `useSingleFlight` for a caller that draws nothing of the run: the same guard with no `busy`, so
 * a run draws nothing again. `go` while a run is out does nothing; a run that fails frees it as one
 * that finishes does. `go` is the same function while `run` is.
 */
export function useOneAtATime<A extends unknown[]>(run: (...args: A) => Promise<void>): (...args: A) => void {
  const out = useRef(false);
  return useCallback(
    (...args: A) => {
      if (out.current) return;
      out.current = true;
      void run(...args).finally(() => {
        out.current = false;
      });
    },
    [run],
  );
}
