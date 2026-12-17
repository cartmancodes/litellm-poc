import { renderHook } from "@testing-library/react-native";
import { useLayoutEffect } from "react";

import { useLatest } from "./useLatest";

describe("useLatest", () => {
  it("holds the first value at once, and each later one after its commit", async () => {
    const { result, rerender } = await renderHook(({ value }: { value: string }) => useLatest(value), { initialProps: { value: "a" } });
    expect(result.current.current).toBe("a");
    await rerender({ value: "b" });
    expect(result.current.current).toBe("b");
  });

  it("is the same object throughout", async () => {
    const { result, rerender } = await renderHook(({ value }: { value: number }) => useLatest(value), { initialProps: { value: 1 } });
    const first = result.current;
    await rerender({ value: 2 });
    expect(result.current).toBe(first);
  });

  it("is already the new value for a layout effect declared after it, in the commit itself", async () => {
    const seen: number[] = [];
    await renderHook(
      ({ value }: { value: number }) => {
        const latest = useLatest(value);
        useLayoutEffect(() => {
          seen.push(latest.current);
        });
      },
      { initialProps: { value: 1 } },
    ).then(async ({ rerender }) => {
      await rerender({ value: 2 });
      await rerender({ value: 3 });
    });
    expect(seen).toEqual([1, 2, 3]);
  });
});
