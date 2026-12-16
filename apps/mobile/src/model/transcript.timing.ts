// The transcript reducer's budgets, in wall-clock time: a hostile hub's calls and a long mixed
// run apply in bounded time. What the transcript keeps is held by `transcript.test.ts`. Run alone,
// by `npm run perf`.
import type { KnownJournalEvent, ToolPhase } from "../protocol";
import { EMPTY_TRANSCRIPT, applyAll } from "./transcript";

const text = (data: string): KnownJournalEvent => ({ type: "text", data });
const user = (data: string): KnownJournalEvent => ({ type: "user", data });
const tool = (id: string, name: string, target: string, phase: ToolPhase, detail = ""): KnownJournalEvent => ({
  type: "tool",
  data: { id, name, target, phase, detail },
});
const started: KnownJournalEvent = { type: "started", data: null };

describe("the transcript's time", () => {
  it("takes a hostile 20,000 empty calls in under a second", () => {
    const events: KnownJournalEvent[] = [started];
    for (let i = 0; i < 20_000; i++) events.push(tool(`c${i}`, "", "", "running"), tool(`c${i}`, "", "", "done"));
    const began = performance.now();
    let t = EMPTY_TRANSCRIPT;
    for (let i = 0; i < events.length; i += 200) t = applyAll(t, events.slice(i, i + 200));
    const took = performance.now() - began;
    console.log(`transcript: 20,000 empty calls took ${took.toFixed(0)} ms`);
    expect(took).toBeLessThan(1_000);
  });

  it("applies 20,000 mixed events in under two seconds", () => {
    const events: KnownJournalEvent[] = [started];
    for (let i = 0; i < 5_000; i++) {
      events.push(tool(String(i), "Read", `f${i}`, "running"), tool(String(i), "Read", "", "done", "x".repeat(100)), text("some words "), user("u"));
    }
    const began = performance.now();
    applyAll(EMPTY_TRANSCRIPT, events);
    const took = performance.now() - began;
    console.log(`transcript: 20,000 mixed events took ${took.toFixed(0)} ms`);
    expect(took).toBeLessThan(2_000);
  });
});
