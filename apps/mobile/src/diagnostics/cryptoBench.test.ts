import { runCryptoBench } from "./cryptoBench";

describe("runCryptoBench", () => {
  it("returns a positive handshake time and rate", () => {
    // Two handshakes and two frames: the shape of the run, not the size of the app's.
    const { handshakeMs, megabytesPerSecond } = runCryptoBench({ handshakes: 2, totalBytes: 131_072 });
    expect(handshakeMs).toBeGreaterThan(0);
    expect(Number.isFinite(handshakeMs)).toBe(true);
    expect(megabytesPerSecond).toBeGreaterThan(0);
    expect(Number.isFinite(megabytesPerSecond)).toBe(true);
  });
});
