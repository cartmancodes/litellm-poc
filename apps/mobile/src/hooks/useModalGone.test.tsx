import { act, renderHook } from "@testing-library/react-native";
import { Platform } from "react-native";

import { useModalGone } from "./useModalGone";

const MS = 400;

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** `it` as iOS, `it.skip` as Android: only iOS waits for `onDismiss`, with a timer behind it. */
const onIOS = Platform.OS === "ios" ? it : it.skip;

const mount = async (visible: boolean, onGone: () => void) =>
  renderHook(({ v }: { v: boolean }) => useModalGone(v, onGone, MS), { initialProps: { v: visible } });

describe("useModalGone", () => {
  it("says nothing while the Modal is shown", async () => {
    const onGone = jest.fn();
    await mount(true, onGone);
    await act(async () => void jest.advanceTimersByTime(MS * 2));
    expect(onGone).not.toHaveBeenCalled();
  });

  onIOS("on iOS runs once at the Modal's onDismiss, and not again when the timer would have", async () => {
    const onGone = jest.fn();
    const { result, rerender } = await mount(true, onGone);
    await rerender({ v: false });
    expect(onGone).not.toHaveBeenCalled();
    await act(async () => result.current.onDismiss());
    expect(onGone).toHaveBeenCalledTimes(1);
    await act(async () => result.current.onDismiss());
    await act(async () => void jest.advanceTimersByTime(MS * 2));
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  onIOS("on iOS runs once after the timer when onDismiss never comes", async () => {
    const onGone = jest.fn();
    const { result, rerender } = await mount(true, onGone);
    await rerender({ v: false });
    await act(async () => void jest.advanceTimersByTime(MS - 1));
    expect(onGone).not.toHaveBeenCalled();
    await act(async () => void jest.advanceTimersByTime(1));
    expect(onGone).toHaveBeenCalledTimes(1);
    await act(async () => result.current.onDismiss());
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  onIOS("clears its timer when unmounted before the Modal has gone", async () => {
    const onGone = jest.fn();
    const { rerender, unmount } = await mount(true, onGone);
    const set = jest.spyOn(globalThis, "setTimeout");
    const cleared = jest.spyOn(globalThis, "clearTimeout");
    await rerender({ v: false });
    const timer = set.mock.results[set.mock.calls.findIndex(([, ms]) => ms === MS)]?.value as unknown;
    expect(timer).toBeDefined();
    await unmount();
    expect(cleared).toHaveBeenCalledWith(timer);
    await act(async () => void jest.advanceTimersByTime(MS * 2));
    expect(onGone).not.toHaveBeenCalled();
  });

  it("elsewhere runs once on the next frame", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    const onGone = jest.fn();
    const { result, rerender } = await mount(true, onGone);
    await rerender({ v: false });
    await act(async () => void jest.advanceTimersByTime(20));
    expect(onGone).toHaveBeenCalledTimes(1);
    await act(async () => result.current.onDismiss());
    expect(onGone).toHaveBeenCalledTimes(1);
  });

  it("gives the same onDismiss throughout", async () => {
    const { result, rerender } = await mount(true, jest.fn());
    const first = result.current.onDismiss;
    await rerender({ v: false });
    expect(result.current.onDismiss).toBe(first);
  });
});
