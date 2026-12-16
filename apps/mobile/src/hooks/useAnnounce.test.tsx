import { renderHook } from "@testing-library/react-native";
import { AccessibilityInfo, Platform } from "react-native";

import { useAnnounce } from "./useAnnounce";

afterEach(() => jest.restoreAllMocks());

/** `it` as iOS, `it.skip` as Android, where it announces nothing (the last test). */
const onIOS = Platform.OS === "ios" ? it : it.skip;

/** React Native's mock makes this one jest.fn for every test: start each spy cleared. */
function announcements() {
  const spy = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  spy.mockClear();
  return spy;
}

describe("useAnnounce", () => {
  onIOS("on iOS speaks its words when they change, and not again for the same words", async () => {
    const say = announcements();
    const { rerender } = await renderHook(({ text }: { text: string | null }) => useAnnounce(text), { initialProps: { text: "one" as string | null } });
    await rerender({ text: "one" });
    await rerender({ text: null });
    await rerender({ text: "two" });
    expect(say.mock.calls).toEqual([["one"], ["two"]]);
  });

  onIOS("speaks the same words again when `again` moves", async () => {
    const say = announcements();
    const { rerender } = await renderHook(({ n }: { n: number }) => useAnnounce("same", n), { initialProps: { n: 1 } });
    await rerender({ n: 1 });
    await rerender({ n: 2 });
    expect(say.mock.calls).toEqual([["same"], ["same"]]);
  });

  it("says nothing on Android, whose live region speaks", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const say = announcements();
    await renderHook(() => useAnnounce("words"));
    expect(say).not.toHaveBeenCalled();
  });
});
