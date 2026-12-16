// When the Live Activity is started, updated and ended (src/activityDrive.ts): the rule the
// controller follows each time it brings the activity up to date.
import { decideDrive } from "./activityDrive";
import { IDLE_END_MS } from "./activityModel";

const base = { keyChanged: false, forced: false, live: false, dismissed: false, idleSince: null, now: 0 } as const;

it("starts on a change, updates a live one, and leaves a quiet one alone", () => {
  expect(decideDrive({ ...base, kind: "running", keyChanged: true })).toEqual({ call: "start", endIn: null });
  expect(decideDrive({ ...base, kind: "approval", keyChanged: true, live: true })).toEqual({ call: "update", endIn: null });
  expect(decideDrive({ ...base, kind: "running", live: true })).toEqual({ call: null, endIn: null });
});

it("a forced drive shows a live one again, but starts nothing over a dismissal", () => {
  expect(decideDrive({ ...base, kind: "running", forced: true, live: true })).toEqual({ call: "update", endIn: null });
  expect(decideDrive({ ...base, kind: "running", forced: true, dismissed: true })).toEqual({ call: null, endIn: null });
  expect(decideDrive({ ...base, kind: "running", forced: true })).toEqual({ call: "start", endIn: null });
});

it("ends a done one IDLE_END_MS after every session went idle, and says when to look again", () => {
  expect(decideDrive({ ...base, kind: "done", live: true, idleSince: 0, now: 60_000 })).toEqual({ call: null, endIn: IDLE_END_MS - 60_000 });
  expect(decideDrive({ ...base, kind: "done", live: true, keyChanged: true, idleSince: 0, now: 60_000 })).toEqual({ call: "update", endIn: IDLE_END_MS - 60_000 });
  expect(decideDrive({ ...base, kind: "done", live: true, idleSince: 0, now: IDLE_END_MS })).toEqual({ call: "end", endIn: null });
  expect(decideDrive({ ...base, kind: "done", keyChanged: true })).toEqual({ call: null, endIn: null });
});

it("a done one with no idle time yet counts from now", () => {
  expect(decideDrive({ ...base, kind: "done", live: true, idleSince: null, now: 5_000 })).toEqual({ call: null, endIn: IDLE_END_MS });
});
