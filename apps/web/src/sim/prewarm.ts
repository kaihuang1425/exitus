/**
 * A page's first run, started as the page opens.
 * The simulation of a whole evacuation takes a couple of seconds. The landing page and the simulator both start it in
 * the worker straight away, before the scene has drawn anything, so by the time the building is on screen the run is
 * already on its way. The store takes it if it matches the run it was about to ask for; otherwise it runs its own.
 */
import { parseBuildingModel, type PresetId, type RecordedRun } from '@exitus/model';
import { mainPool } from './pool.ts';

const json = new Map<string, Promise<unknown>>();
/** One fetch per URL for the page's lifetime, shared by the early start and the store. */
export function getJson<T = unknown>(url: string): Promise<T> {
  let p = json.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      return r.json();
    });
    json.set(url, p);
    p.catch(() => json.delete(url));
  }
  return p as Promise<T>;
}

/** The sample (known now, or the first in the list once it arrives) and its run on the way. */
let early: { id: string | null; resolved: Promise<string | null>; run: Promise<RecordedRun | null> } | null = null;

/**
 * Starts a sample's first run in the worker: by default the fire at its suggested spot (its own hint when it has one),
 * its own preset, seed 1 and no changes, exactly as the store would; or exactly the run a link names. `id` null means
 * the first sample in the list.
 */
export function prewarm(base: string, id: string | null, cfg?: { cell: number; preset: PresetId; seed: number } | null): void {
  if (early) return;
  const samples = getJson<{ id: string; fire?: [number, number] }[]>(`${base}samples/index.json`);
  const resolved = id ? Promise.resolve(id) : samples.then((s) => s[0]?.id ?? null, () => null);
  const run = Promise.all([samples, resolved.then((rid) => (rid ? getJson(`${base}samples/${rid}/model.json`) : null))])
    .then(([list, raw]) => {
      const rid = id ?? list[0]?.id;
      if (!raw || !rid) return null;
      const model = parseBuildingModel(raw);
      if (cfg) return mainPool.run((api) => api.run(model, { ignitionCell: cfg.cell, preset: cfg.preset, seed: cfg.seed, overrides: {} }));
      // the fire at its suggested spot, which the worker finds the way the store will (its hint, or simulate/spot.ts)
      const hint = list.find((s) => s.id === rid)?.fire ?? null;
      return mainPool.run((api) => api.runSuggested(model, hint, model.preset, 1));
    })
    .catch(() => null);
  early = { id, resolved, run };
}

/** The early run, once, if it is for this sample. */
export function takeEarly(id: string | null): Promise<RecordedRun | null> | null {
  if (!early || (early.id !== null && early.id !== id)) return null;
  const e = early;
  early = null;
  return e.resolved.then((rid) => (rid === id ? e.run : null));
}
