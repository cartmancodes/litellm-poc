import { FakeClock } from "../testing/fakes";
import { settleOnce } from "./settle";

describe("settleOnce", () => {
  it("resolves with the first value and disarms once", async () => {
    const clock = new FakeClock();
    const off = jest.fn();
    let finish: (v: string) => void = () => undefined;
    const done = settleOnce(clock.schedule, 1_000, "late", (f) => ((finish = f), off));
    finish("first");
    finish("second");
    clock.advance(1_000);
    await expect(done).resolves.toBe("first");
    expect(off).toHaveBeenCalledTimes(1);
    expect(clock.pending).toBe(0);
  });

  it("resolves with the fallback at the timeout", async () => {
    const clock = new FakeClock();
    const off = jest.fn();
    const done = settleOnce(clock.schedule, 1_000, "late", () => off);
    clock.advance(1_000);
    await expect(done).resolves.toBe("late");
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("a finish inside arm still disarms", async () => {
    const off = jest.fn();
    await expect(settleOnce(new FakeClock().schedule, 1_000, 0, (f) => (f(7), off))).resolves.toBe(7);
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("a finish inside arm leaves no timer", async () => {
    const clock = new FakeClock();
    await settleOnce(clock.schedule, 1_000, 0, (f) => (f(7), () => undefined));
    expect(clock.pending).toBe(0);
  });
});
