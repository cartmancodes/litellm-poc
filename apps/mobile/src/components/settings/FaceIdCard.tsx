import { memo, useCallback, useState } from "react";
import { Text } from "react-native";

import { UNLOCK, UNLOCK_TITLE, confirmBiometric } from "../../auth";
import { useAlive } from "../../hooks/useAlive";
import { useOneAtATime } from "../../hooks/useSingleFlight";
import { NOT_SAVED, saveSettings } from "../../persist";
import { type, useTheme } from "../../theme";
import { Card, StatusLine } from "../../ui";
import { SwitchRow } from "./SwitchRow";
import { styles } from "./styles";

const TURN_OFF_REASON = `Turn off ${UNLOCK} for allowing`;
/** The card's title, and its switch's name. */
const TITLE = `${UNLOCK_TITLE} to allow`;

/** Face ID to allow: whether Allow asks for Face ID. Turning it off asks for Face ID first; a
 * change that could not be saved says so under the switch. */
export const FaceIdCard = memo(function FaceIdCard({ on }: { on: boolean }) {
  const theme = useTheme();
  const alive = useAlive();
  const [error, setError] = useState(false);

  const change = useCallback(
    async (next: boolean) => {
      setError(false);
      if (!next) {
        // Turning it off is the one change worth proving it is the owner. A phone with no
        // biometrics cannot answer, and Face ID cannot protect anything there: it may be turned off.
        const checked = await confirmBiometric(TURN_OFF_REASON);
        if (!alive() || checked === "failed") return;
      }
      const kept = await saveSettings({ faceId: next });
      if (!alive()) return;
      if (!kept) setError(true);
    },
    [alive],
  );
  const flip = useOneAtATime(change);

  return (
    <Card title={TITLE}>
      <SwitchRow label="Ask before allowing" accessibilityLabel={TITLE} value={on} onValueChange={flip} />
      <Text style={[type.caption, styles.words, { color: theme.muted }]}>
        {`Allowing an agent's request asks for ${UNLOCK}. Full access always asks.`}
      </Text>
      {error ? (
        <StatusLine text={NOT_SAVED} size="caption" style={styles.words} />
      ) : null}
    </Card>
  );
});
