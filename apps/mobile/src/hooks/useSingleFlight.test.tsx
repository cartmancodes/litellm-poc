import { act, renderHook } from "@testing-library/react-native";
import { Profiler, type ReactNode } from "react";

import { useOneAtATime, useSingleFlight } from "./useSingleFlight";

describe("useSingleFlight", () => {
  it("runs one at a time, and says while it is out", async () => {
    let finish: () => void = () => undefined;
    const run = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const { result } = await renderHook(() => useSingleFlight(run));
    await act(async () => result.current.go());
    await act(async () => result.current.go());
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(true);
    await act(async () => finish());
    expect(result.current.busy).toBe(false);
  });

  it("passes its arguments on, and runs again once the first is done", async () => {
    const run = jest.fn(async (_n: number, _word: string) => undefined);
    const { result } = await renderHook(() => useSingleFlight(run));
    await act(async () => result.current.go(1, "a"));
    await act(async () => result.current.go(2, "b"));
    expect(run.mock.calls).toEqual([
      [1, "a"],
      [2, "b"],
    ]);
  });

  it("sets nothing once the screen has left, and is the same function while the run is", async () => {
    let finish: () => void = () => undefined;
    const run = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const { result, rerender, unmount } = await renderHook(() => useSingleFlight(run));
    const first = result.current.go;
    await rerender({});
    expect(result.current.go).toBe(first);
    await act(async () => result.current.go());
    await unmount();
    await act(async () => finish());
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("useOneAtATime", () => {
  it("runs one at a time, then again once the first is done, and draws nothing for it", async () => {
    let finish: () => void = () => undefined;
    const run = jest.fn((_n: number) => new Promise<void>((resolve) => (finish = resolve)));
    let draws = 0;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Profiler id="guard" onRender={() => void (draws += 1)}>
        {children}
      </Profiler>
    );
    const { result } = await renderHook(() => useOneAtATime(run), { wrapper });
    draws = 0;
    await act(async () => result.current(1));
    await act(async () => result.current(2));
    expect(run.mock.calls).toEqual([[1]]);
    await act(async () => finish());
    await act(async () => result.current(3));
    expect(run.mock.calls).toEqual([[1], [3]]);
    expect(draws).toBe(0);
  });

  it("is the same function while the run is", async () => {
    const run = jest.fn(async () => undefined);
    const { result, rerender } = await renderHook(() => useOneAtATime(run));
    const first = result.current;
    await rerender({});
    expect(result.current).toBe(first);
  });
});
