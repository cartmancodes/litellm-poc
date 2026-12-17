// The catalog's rules: which two models are the same, and how its models group under their engines.
import { groupsOf, keyOfModel, sameModel } from "./catalog";
import type { CatalogInfo, Engine, ModelInfo } from "./protocol";

/** A model as the Mac lists it (the shape of the catalog in `src/testing/convoHeaderRig.tsx`). */
const model = (engine: Engine, selection: string): ModelInfo => ({ engine, selection, name: selection, id: `${engine}-${selection}` });
/** A catalog of `models`, in the order given, with nothing current. */
const catalog = (models: ModelInfo[]): CatalogInfo => ({ modes: ["ask"], current_mode: "ask", models, current: null });

it("two models are the same only by engine and selection", () => {
  expect(sameModel({ engine: "claude", selection: "sonnet" }, { engine: "claude", selection: "sonnet" })).toBe(true);
  expect(sameModel({ engine: "claude", selection: "sonnet" }, { engine: "codex", selection: "sonnet" })).toBe(false);
  expect(sameModel(null, { engine: "claude", selection: "sonnet" })).toBe(false);
});

it("groups a catalog's models by engine, the session's engine first", () => {
  const all = catalog([model("claude", "opus"), model("codex", "gpt"), model("claude", "sonnet"), model("claude", "opus")]);
  const groups = groupsOf(all, "codex");
  expect(groups.map((g) => g.engine)).toEqual(["codex", "claude"]);
  expect(groups[1]?.models.map((m) => m.selection)).toEqual(["opus", "sonnet"]);
});

it("keys a model by its engine and selection", () => {
  expect(keyOfModel(model("claude", "sonnet"))).toBe("model:claude:sonnet");
});
