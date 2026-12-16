import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";

import { confirmBiometric } from "./auth";

const auth = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;

afterEach(() => jest.restoreAllMocks());

/** The phone is an Android one at API `version`, until the test ends. */
const android = (version: number) => {
  jest.replaceProperty(Platform, "OS", "android");
  jest.spyOn(Platform, "Version", "get").mockReturnValue(version);
};

describe("confirmBiometric", () => {
  it("is ok when the user passes, and shows the reason", async () => {
    expect(await confirmBiometric("Allow: Run tests")).toBe("ok");
    expect(auth.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ promptMessage: "Allow: Run tests" }));
  });

  it("takes only strong (Class 3) biometrics on Android, never a face unlock a photo can fool", async () => {
    await confirmBiometric("x");
    expect(auth.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ biometricsSecurityLevel: "strong" }));
  });

  it("fails when the user cancels or does not match", async () => {
    auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: "user_cancel" });
    expect(await confirmBiometric("x")).toBe("failed");
    auth.authenticateAsync.mockResolvedValueOnce({ success: false, error: "authentication_failed" });
    expect(await confirmBiometric("x")).toBe("failed");
  });

  it("is unavailable, without a prompt, with no hardware or nothing enrolled", async () => {
    auth.hasHardwareAsync.mockResolvedValueOnce(false);
    expect(await confirmBiometric("x")).toBe("unavailable");
    auth.isEnrolledAsync.mockResolvedValueOnce(false);
    expect(await confirmBiometric("x")).toBe("unavailable");
    expect(auth.authenticateAsync).not.toHaveBeenCalled();
  });

  it("fails, never throws, when the module does", async () => {
    auth.authenticateAsync.mockRejectedValueOnce(new Error("native"));
    expect(await confirmBiometric("x")).toBe("failed");
  });

  it("on iOS asks for the prompt and strong biometrics only, as it always has", async () => {
    await confirmBiometric("x");
    expect(auth.authenticateAsync).toHaveBeenCalledWith({ promptMessage: "x", biometricsSecurityLevel: "strong" });
    expect(auth.getEnrolledLevelAsync).not.toHaveBeenCalled();
  });

  describe("on Android 9 and 10 (API 28 and 29), where a prompt cannot take strong biometrics or the PIN", () => {
    it.each([28, 29])("at API %i asks for strong biometrics with no PIN fallback, and a Cancel button", async (version) => {
      android(version);
      expect(await confirmBiometric("x")).toBe("ok");
      expect(auth.authenticateAsync).toHaveBeenCalledWith({
        promptMessage: "x",
        biometricsSecurityLevel: "strong",
        disableDeviceFallback: true,
        cancelLabel: "Cancel",
      });
    });

    it("is unavailable, without a prompt, with only weak biometrics enrolled", async () => {
      android(29);
      auth.getEnrolledLevelAsync.mockResolvedValueOnce(LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK);
      expect(await confirmBiometric("x")).toBe("unavailable");
      expect(auth.authenticateAsync).not.toHaveBeenCalled();
    });
  });

  it("on Android 8.1 and older (API 27) keeps the PIN fallback, which AndroidX builds there: the options are as on iOS", async () => {
    android(27);
    await confirmBiometric("x");
    expect(auth.authenticateAsync).toHaveBeenCalledWith({ promptMessage: "x", biometricsSecurityLevel: "strong" });
    expect(auth.getEnrolledLevelAsync).not.toHaveBeenCalled();
  });

  it("on Android 11 and later (API 30) keeps the PIN fallback: the options are as on iOS", async () => {
    android(30);
    await confirmBiometric("x");
    expect(auth.authenticateAsync).toHaveBeenCalledWith({ promptMessage: "x", biometricsSecurityLevel: "strong" });
  });
});

describe("the unlock's name in the app's words", () => {
  /** `./auth`'s names as a phone on `os` reads them: they are set when it is first imported. */
  const namesOn = (os: "ios" | "android") => {
    let names: Pick<typeof import("./auth"), "UNLOCK" | "UNLOCK_TITLE"> | undefined;
    jest.isolateModules(() => {
      jest.replaceProperty(jest.requireActual<typeof import("react-native")>("react-native").Platform, "OS", os);
      names = jest.requireActual<typeof import("./auth")>("./auth");
    });
    return { UNLOCK: names?.UNLOCK, UNLOCK_TITLE: names?.UNLOCK_TITLE };
  };

  it("is Face ID on iOS", () => {
    expect(namesOn("ios")).toEqual({ UNLOCK: "Face ID", UNLOCK_TITLE: "Face ID" });
  });

  it("is biometric unlock on Android: a fingerprint, or on some phones a face", () => {
    expect(namesOn("android")).toEqual({ UNLOCK: "biometric unlock", UNLOCK_TITLE: "Biometric unlock" });
  });
});
