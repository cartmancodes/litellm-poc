import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Speaks `text` when it changes, by an announcement on iOS, which has no live regions (Android
 * speaks a live region, and announcing there too would speak twice). `null` says nothing. `again`
 * is for the same words said anew: a change of it speaks them once more.
 */
export function useAnnounce(text: string | null, again?: unknown): void {
  useEffect(() => {
    if (text !== null && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  }, [text, again]);
}
