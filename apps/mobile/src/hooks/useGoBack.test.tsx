import { renderHook } from "@testing-library/react-native";
import { useRouter } from "expo-router";

import { useGoBack } from "./useGoBack";

// `useRouter` is the real one but for the test that swaps in a router of its own.
jest.mock("expo-router", () => {
  const actual = jest.requireActual<typeof import("expo-router")>("expo-router");
  return { ...actual, useRouter: jest.fn(actual.useRouter) };
});

describe("useGoBack", () => {
  const canGoBack = jest.fn<boolean, []>();
  const back = jest.fn();
  const replace = jest.fn();
  beforeEach(() => {
    jest.mocked(useRouter).mockReturnValue({ canGoBack, back, replace } as unknown as ReturnType<typeof useRouter>);
  });
  afterEach(() => {
    jest.mocked(useRouter).mockImplementation(jest.requireActual<typeof import("expo-router")>("expo-router").useRouter);
    jest.clearAllMocks();
  });

  it("goes back when there is a screen behind, else to the Inbox", async () => {
    canGoBack.mockReturnValueOnce(true);
    (await renderHook(() => useGoBack())).result.current();
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    canGoBack.mockReturnValueOnce(false);
    (await renderHook(() => useGoBack())).result.current();
    expect(replace).toHaveBeenCalledWith("/");
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("is the same function until the router changes", async () => {
    const { result, rerender } = await renderHook(() => useGoBack());
    const first = result.current;
    await rerender({});
    expect(result.current).toBe(first);
  });
});
