// The saved settings for a screen to draw: null until they have been read once (`loadSettings`),
// then what was last read or written, which a write redraws.
import { useSyncExternalStore } from "react";

import { settingsNow, subscribeSettings, type Settings } from "./persist";

export const useSettings = (): Settings | null => useSyncExternalStore(subscribeSettings, settingsNow);
