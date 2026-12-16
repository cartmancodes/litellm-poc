import { useCallback, useRef, useState } from "react";

import type { RequestBody } from "../client/HubClient";
import { failure, type Failure, type Send } from "../send";
import { useAlive } from "./useAlive";

export interface Action {
  busy: boolean;
  failed: Failure | null;
  /** Sends `body` unless a send is out; `onAck` runs, with the Mac's answer, when it acks. True
   * if it sent. */
  run: (body: RequestBody, onAck?: (ack: unknown) => void) => boolean;
  fail: (failed: Failure | null) => void;
}

/** One command at a time: busy while it is out, and its failure after. */
export function useAction(send: Send): Action {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Failure | null>(null);
  const out = useRef(false);
  const alive = useAlive();
  const run = useCallback(
    (body: RequestBody, onAck?: (ack: unknown) => void) => {
      if (out.current) return false;
      out.current = true;
      setBusy(true);
      setFailed(null);
      send(body).then(
        (ack) => {
          out.current = false;
          if (!alive()) return;
          setBusy(false);
          onAck?.(ack);
        },
        (error: unknown) => {
          out.current = false;
          if (!alive()) return;
          setBusy(false);
          setFailed(failure(error));
        },
      );
      return true;
    },
    [send, alive],
  );
  return { busy, failed, run, fail: setFailed };
}
