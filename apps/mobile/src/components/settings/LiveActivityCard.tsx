import { memo, useCallback, useState, useSyncExternalStore } from "react";
import { Text } from "react-native";

import type { LiveActivity } from "../../activity";
import { useAlive } from "../../hooks/useAlive";
import { useOneAtATime } from "../../hooks/useSingleFlight";
import { NOT_SAVED } from "../../persist";
import { type, useTheme } from "../../theme";
import { Card, StatusLine } from "../../ui";
import { SwitchRow } from "./SwitchRow";
import { styles } from "./styles";

interface LiveActivityCardProps {
  /** The app's Live Activity. */
  live: LiveActivity;
  /** The switch is on, as saved. */
  on: boolean;
}

/** Live Activity: whether the sessions show in the Dynamic Island, drawn only where the phone has
 * Live Activities. On or off is saved first; off ends the activity and has every Mac forget this
 * phone's tokens. A change that could not be saved says so under the switch. */
export const LiveActivityCard = memo(function LiveActivityCard({ live, on }: LiveActivityCardProps) {
  const theme = useTheme();
  const alive = useAlive();
  // Asked again at each foreground, so the card comes and goes with the phone's own setting while
  // the screen is open; what it was saying stays for when it comes back.
  const supported = useSyncExternalStore(live.subscribe, () => live.supported);
  const [error, setError] = useState(false);

  const flipLive = useCallback(
    async (next: boolean) => {
      setError(false);
      const kept = await live.setEnabled(next);
      if (!alive()) return;
      if (!kept) setError(true);
    },
    [alive, live],
  );
  const onLive = useOneAtATime(flipLive);

  if (!supported) return null;
  return (
    <Card title="Live Activity">
      <SwitchRow label="Show sessions in the Dynamic Island" accessibilityLabel="Live Activity" value={on} onValueChange={onLive} />
      <Text style={[type.caption, styles.words, { color: theme.muted }]}>
        {"While the app is away, your Macs start it with no names or commands: only whether a session runs or waits, and since when."}
      </Text>
      {error ? (
        <StatusLine text={NOT_SAVED} size="caption" style={styles.words} />
      ) : null}
    </Card>
  );
});
