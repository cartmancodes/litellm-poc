// The rules of a session's catalog (the models and modes the Mac offers): which two models are the
// same, and how the models group under their engines for the ▾ menu. Plain TypeScript.
import type { CatalogInfo, Engine, ModelInfo } from "./protocol";

/** A model, as a catalog names one: its engine and its selection. */
type ModelName = { engine: Engine; selection: string };

/** Whether `a` and `b` are the same model: by engine and selection, and never when either is
 * missing. */
export function sameModel(a: ModelName | null | undefined, b: ModelName | null | undefined): boolean {
  return a != null && b != null && a.engine === b.engine && a.selection === b.selection;
}

/** A model's key, one per engine and selection. */
export const keyOfModel = (m: ModelInfo): string => `model:${m.engine}:${m.selection}`;

interface Group {
  engine: Engine;
  models: ModelInfo[];
}

/** The catalog's models by engine, each listed once (the first wins): the session's engine first,
 * then the others in the order the catalog first names them; models in catalog order. */
export function groupsOf(catalog: CatalogInfo, engine: Engine): Group[] {
  const byEngine = new Map<Engine, ModelInfo[]>();
  const seen = new Set<string>();
  for (const m of catalog.models) {
    const key = keyOfModel(m);
    if (seen.has(key)) continue;
    seen.add(key);
    const group = byEngine.get(m.engine);
    if (group) group.push(m);
    else byEngine.set(m.engine, [m]);
  }
  const groups = [...byEngine].map(([e, models]) => ({ engine: e, models }));
  return [...groups.filter((g) => g.engine === engine), ...groups.filter((g) => g.engine !== engine)];
}
