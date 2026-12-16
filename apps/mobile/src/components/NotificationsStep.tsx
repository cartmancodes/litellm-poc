import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useHubController } from "../hub";
import { useAlive } from "../hooks/useAlive";
import { useSingleFlight } from "../hooks/useSingleFlight";
import { Mascot } from "../mascot/Mascot";
import { spacing, type, useTheme } from "../theme";
import { Button } from "../ui";

/** After a pairing, once: get a notification when an agent needs approval or finishes a turn.
 * Skippable; Settings has the same switch. Pair shows it while the Fleet offers it. */
export function NotificationsStep() {
  const theme = useTheme();
  const router = useRouter();
  const hub = useHubController();
  const alive = useAlive();
  const [error, setError] = useState<string | null>(null);

  const leave = useCallback(() => {
    hub.finishOffer();
    router.replace("/");
  }, [hub, router]);

  const turnOn = useCallback(async () => {
    setError(null);
    const result = await hub.turnOnNotifications();
    if (!alive()) return;
    if (result.ok) leave();
    else setError(result.message);
  }, [alive, hub, leave]);
  const { busy, go: onTurnOn } = useSingleFlight(turnOn);

  return (
    <View style={[styles.step, { flex: 1, backgroundColor: theme.bg }]}>
      <Mascot pose="idle" size={118} />
      <Text accessibilityRole="header" style={[type.display, { color: theme.fg }]}>
        Paired
      </Text>
      <Text style={[type.body, { color: theme.muted }]}>
        Get a notification when an agent needs your approval or finishes a turn, while the app is closed.
      </Text>
      {error !== null && (
        <Text accessibilityRole="alert" style={[type.body, { color: theme.amber }]}>
          {error}
        </Text>
      )}
      <Button
        label={busy ? "Turning on…" : "Turn on notifications"}
        accessibilityLabel="Turn on notifications"
        variant="primary"
        onPress={onTurnOn}
        disabled={busy}
        busy={busy}
      />
      <Button label="Not now" onPress={leave} />
    </View>
  );
}

const styles = StyleSheet.create({
  step: { padding: spacing.lg, gap: spacing.md, paddingTop: spacing.xxl },
});
