import { memo, useCallback, useState } from "react";

import { useAlive } from "../../hooks/useAlive";
import { useOneAtATime } from "../../hooks/useSingleFlight";
import { useHubController } from "../../hub";
import { NO_PROJECT_ID, projectId } from "../../notifications";
import type { PushKinds } from "../../protocol";
import { Card, StatusLine } from "../../ui";
import { SwitchRow } from "./SwitchRow";
import { styles } from "./styles";

interface NotifyCardProps {
  /** Notifications are on, as saved. */
  notifications: boolean;
  /** The kinds of push kept, as saved. */
  kinds: PushKinds;
  /** Why some Mac did not take the push registration, one line each; null when every one did. */
  notice: string | null;
}

/** Notify me when: a switch for each kind of push. The Mac is told first, and the switch moves on
 * its ack; meanwhile every switch waits and the line under them says what is being done, and a
 * refusal leaves its words there. */
export const NotifyCard = memo(function NotifyCard({ notifications, kinds, notice }: NotifyCardProps) {
  const hub = useHubController();
  const alive = useAlive();
  const [pushError, setPushError] = useState<string | null>(null);
  /** The switch is being worked on: "on" or "off"; null when idle. */
  const [working, setWorking] = useState<"on" | "off" | null>(null);

  // One kind of push on or off: the Mac is told first, and the switch moves on its ack.
  const changeKind = useCallback(
    async (kind: keyof PushKinds, on: boolean) => {
      try {
        setPushError(null);
        setWorking(on ? "on" : "off");
        const result = await hub.setPushKind(kind, on);
        if (!alive()) return;
        if (!result.ok) setPushError(result.message);
      } finally {
        if (alive()) setWorking(null);
      }
    },
    [alive, hub],
  );
  const pushKind = useOneAtATime(changeKind);

  const flipApprovals = useCallback((on: boolean) => pushKind("approvals", on), [pushKind]);
  const flipTurns = useCallback((on: boolean) => pushKind("turns", on), [pushKind]);
  const flipErrors = useCallback((on: boolean) => pushKind("errors", on), [pushKind]);

  const hasProject = projectId() !== null;
  // With notifications off every switch shows off, whatever kinds are kept.
  const shows = (kind: keyof PushKinds): boolean => hasProject && notifications && kinds[kind];
  const stuck = !hasProject || working !== null;
  const pushWords =
    working === "on" ? "Turning on…" : working === "off" ? "Turning off…" : (pushError ?? (hasProject ? notice : NO_PROJECT_ID));
  return (
    <Card title="Notify me when">
      <SwitchRow label="An action needs approval" value={shows("approvals")} disabled={stuck} onValueChange={flipApprovals} />
      <SwitchRow label="A turn finishes" value={shows("turns")} disabled={stuck} first={false} onValueChange={flipTurns} />
      <SwitchRow label="A session hits an error" value={shows("errors")} disabled={stuck} first={false} onValueChange={flipErrors} />
      {pushWords !== null ? (
        <StatusLine text={pushWords} size="caption" style={styles.words} />
      ) : null}
    </Card>
  );
});
