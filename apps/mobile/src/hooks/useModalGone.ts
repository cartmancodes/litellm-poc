import { useCallback, useEffect, useRef } from "react";
import { Platform } from "react-native";

/**
 * When a hidden Modal has gone, for a caller that must wait for it (iOS drops a Modal presented
 * while another is still leaving). Once `visible` is false, `onGone` runs once: on iOS when the
 * Modal's `onDismiss` comes, or after `ms` if it never does; elsewhere on the next frame. Shown
 * again, or unmounted, before then: it does not run, and the timer or frame is cleared.
 * `onDismiss` is for the Modal, and is the same function throughout.
 */
export function useModalGone(visible: boolean, onGone: () => void, ms: number): { onDismiss: () => void } {
  const dismissed = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (visible) return;
    let gone = false;
    const finish = () => {
      if (gone) return;
      gone = true;
      onGone();
    };
    dismissed.current = finish;
    if (Platform.OS === "ios") {
      // A fallback for an `onDismiss` that never comes.
      const timer = setTimeout(finish, ms);
      return () => {
        gone = true;
        clearTimeout(timer);
      };
    }
    const frame = requestAnimationFrame(finish);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
    };
  }, [visible, onGone, ms]);
  const onDismiss = useCallback(() => dismissed.current?.(), []);
  return { onDismiss };
}
