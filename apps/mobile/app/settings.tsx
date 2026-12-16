import Constants from "expo-constants";
import { memo, useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useLiveActivity } from "../src/activity";
import { DevBuildBanner } from "../src/components/DevBuildBanner";
import { FaceIdCard } from "../src/components/settings/FaceIdCard";
import { LiveActivityCard } from "../src/components/settings/LiveActivityCard";
import { MachinesCard } from "../src/components/settings/MachinesCard";
import { NotifyCard } from "../src/components/settings/NotifyCard";
import { styles as cards } from "../src/components/settings/styles";
import { runCryptoBench } from "../src/diagnostics/cryptoBench";
import { openDrawer } from "../src/drawer";
import { useAlive } from "../src/hooks/useAlive";
import { useFleet, useMacs, useNotices } from "../src/fleet";
import { loadSettings, type Settings as Saved } from "../src/persist";
import { layout, spacing, type, useTheme } from "../src/theme";
import { Button, Card, ScreenHeader } from "../src/ui";
import { useSettings } from "../src/useSettings";

/** The footer's words, after the app's name and version. */
const FOOTER = "reaches your Macs through a relay, end-to-end encrypted.";

/** This phone's settings: the Macs it is paired with (each to rename or unpair, and another to
 * pair), what to notify it about, the Live Activity (where the phone has it), whether Allow asks for
 * Face ID, and how fast it encrypts. Each card but the last is its own (src/components/settings/),
 * and keeps its own failure line. */
export default function Settings() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const fleet = useFleet();
  const alive = useAlive();
  // What is saved: null until read, then redrawn by every write (this screen's and any other's). A
  // read that failed holds nothing, so until one succeeds the screen draws the defaults `loadSettings`
  // answers with (its switches then say nothing true of what is saved, as before).
  const held = useSettings();
  const [unread, setUnread] = useState<Saved | null>(null);
  const saved = held ?? unread;
  // Why some Mac did not take the push registration: one line each.
  const notices = useNotices();
  const pushNotice = notices.length > 0 ? notices.join("\n") : null;
  const macs = useMacs();
  // The Live Activity's card: it shows only where the phone has Live Activities.
  const live = useLiveActivity();

  useEffect(() => {
    if (held === null) void loadSettings().then((s) => alive() && setUnread(s));
  }, [held, alive]);

  const openMenu = useCallback(() => openDrawer(), []);

  if (saved === null) return <View style={[styles.screen, { backgroundColor: theme.bg }]} />;
  const version = Constants.expoConfig?.version;
  return (
    <View style={[styles.screen, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <ScreenHeader title="Settings" left="menu" onLeft={openMenu} />
      <DevBuildBanner inset />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}
        keyboardShouldPersistTaps="handled"
      >
        <MachinesCard macs={macs} phone={saved.deviceName ?? fleet.initialName()} />
        <NotifyCard notifications={saved.notifications} kinds={saved.pushKinds} notice={pushNotice} />
        {live !== null ? <LiveActivityCard live={live} on={saved.liveActivity} /> : null}
        <FaceIdCard on={saved.faceId} />

        <CryptoSpeed />

        <Text style={[type.caption, { color: theme.muted }]}>{version ? `Octet v${version} · ${FOOTER}` : `Octet · ${FOOTER}`}</Text>
      </ScrollView>
    </View>
  );
}

/** How fast this phone encrypts: Measure runs the speed measurement here and shows the mean
 * handshake time and the rate. In every build, because the number that counts is the optimised
 * build's, and the preview build is the one in daily use. */
const CryptoSpeed = memo(function CryptoSpeed() {
  const theme = useTheme();
  const alive = useAlive();
  const [words, setWords] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const measure = useCallback(() => {
    setMeasuring(true);
    setWords("Measuring…");
    // After a frame, so "Measuring…" is on screen before the measurement holds the JS thread.
    setTimeout(() => {
      let result: string;
      try {
        const { handshakeMs, megabytesPerSecond } = runCryptoBench();
        result = `Handshake ${handshakeMs.toFixed(1)} ms · ${megabytesPerSecond.toFixed(1)} MiB/s`;
      } catch {
        result = "Could not measure";
      }
      if (!alive()) return;
      setWords(result);
      setMeasuring(false);
    }, 50);
  }, [alive]);
  return (
    <Card title="Encryption speed">
      <View style={cards.row}>
        <Text style={[type.body, cards.grow, { color: words === null ? theme.muted : theme.fg }]}>
          {words ?? "Not measured"}
        </Text>
        <Button
          label="Measure"
          accessibilityLabel="Measure encryption speed"
          disabled={measuring}
          busy={measuring}
          onPress={measure}
        />
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: layout.side, paddingTop: spacing.lg, gap: spacing.xl },
});
