// Face ID, the fingerprint or the device passcode, before an action a phone must not take by
// accident: allowing an agent's request, turning on full access. `expo-local-authentication`
// stays behind this one function.
import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";

/** What the app calls the unlock mid-sentence: Face ID on an iPhone; on Android the strong (Class
 * 3) biometric that Allow takes, a fingerprint or, on some phones, a face. */
export const UNLOCK = Platform.OS === "android" ? "biometric unlock" : "Face ID";
/** The same at the start of a sentence, and as a card's title. */
export const UNLOCK_TITLE = Platform.OS === "android" ? "Biometric unlock" : "Face ID";

/** `ok`: the user proved it is them. `failed`: they did not, or cancelled. `unavailable`: this
 * phone has no biometrics, or none enrolled, so the prompt cannot be shown at all. */
export type BiometricResult = "ok" | "failed" | "unavailable";

/** Asks the user to authenticate; `reason` is the sentence the system prompt shows. */
export async function confirmBiometric(reason: string): Promise<BiometricResult> {
  try {
    const [hardware, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    if (!hardware || !enrolled) return "unavailable";
    // Android: Class 3 only. Its default, weak, takes a camera face unlock that a photo can fool.
    // The prompt also takes the PIN, so a phone with only weak biometrics falls back to it. On
    // Android 9 and 10 (API 28 and 29) alone, AndroidX cannot build a prompt that takes either
    // strong biometrics or the PIN: it throws, and the call would never answer (or the app would
    // crash), and every later one would be cancelled. There the prompt takes strong biometrics
    // alone, with a Cancel button and no PIN, and a phone without them enrolled is unavailable: it
    // could not pass that prompt. Android 8.1 and older, like 11 and later, keep the PIN.
    if (Platform.OS === "android" && Platform.Version >= 28 && Platform.Version < 30) {
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      if (level < LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) return "unavailable";
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: reason,
        biometricsSecurityLevel: "strong",
        disableDeviceFallback: true,
        cancelLabel: "Cancel",
      });
      return result.success ? "ok" : "failed";
    }
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: reason, biometricsSecurityLevel: "strong" });
    return result.success ? "ok" : "failed";
  } catch {
    return "failed";
  }
}
