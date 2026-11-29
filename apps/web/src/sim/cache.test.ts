/**
 * The worker's compiled building: a run after any edit to the plan runs the edited plan (the worker lives as long as
 * the page, and "Edit plan" sends it the same building again with one thing changed).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBuildingModel, type BuildingModel, type RunConfig } from '@exitus/model';
import { chooseCandidates, compile, runToEnd } from '@exitus/sim';
import { compileCache, compileKey } from './cache.ts';

const plan = parseBuildingModel(JSON.parse(readFileSync(new URL('../../public/samples/apartment-13b/model.json', import.meta.url), 'utf8')));
const people = (m: BuildingModel) => m.rooms.reduce((n, r) => n + r.occupants, 0);
/** What the worker is sent: a copy every time, never the same object. */
const sent = (m: BuildingModel): BuildingModel => structuredClone(m);

/** The worker's `run`, with its one long-lived cache. */
function worker() {
  const compiledFor = compileCache(compile);
  return (m: BuildingModel) => {
    const compiled = compiledFor(m);
    const cfg: RunConfig = { ignitionCell: chooseCandidates(m, 1, compiled)[0], preset: m.preset, seed: 1, overrides: {} };
    return runToEnd(m, cfg, { compiled });
  };
}

describe('a run after the plan was edited', () => {
  it('runs the edited head counts: twenty more people in a room are in the next run', () => {
    const run = worker();
    expect(run(sent(plan)).occupantCount).toBe(people(plan));
    const fuller: BuildingModel = { ...plan, rooms: plan.rooms.map((r, i) => (i === 0 ? { ...r, occupants: r.occupants + 20 } : r)) };
    expect(people(fuller)).toBe(people(plan) + 20);
    expect(run(sent(fuller)).occupantCount, 'people in the run after +20 in one room').toBe(people(fuller));
    // and back again: Undo in the editor, then Run
    expect(run(sent(plan)).occupantCount).toBe(people(plan));
  });

  it('gives every kind of edit its own compile: head counts, who’s inside, a room’s name, an exit, a door, a wall', () => {
    const edits: Record<string, BuildingModel> = {
      'a head count': { ...plan, rooms: plan.rooms.map((r, i) => (i === 1 ? { ...r, occupants: r.occupants + 1 } : r)) },
      'who’s inside': { ...plan, preset: plan.preset === 'office' ? 'attraction' : 'office' },
      'a room’s name': { ...plan, rooms: plan.rooms.map((r, i) => (i === 0 ? { ...r, label: 'Hallway' } : r)) },
      'an exit’s name': { ...plan, exits: plan.exits.map((e, i) => (i === 0 ? { ...e, name: 'Back door' } : e)) },
      'an exit’s place': { ...plan, exits: plan.exits.map((e, i) => (i === 0 ? { ...e, cells: [e.cells[0] + 1, ...e.cells.slice(1)] } : e)) },
      'a door closed': { ...plan, doors: plan.doors.map((d, i) => (i === 0 ? { ...d, open: !d.open } : d)) },
      'a fire door': { ...plan, doors: plan.doors.map((d, i) => (i === 0 ? { ...d, kind: d.kind === 'fire' ? 'normal' : 'fire' } : d)) },
      'a wall': { ...plan, walls: [plan.walls[0], plan.walls[1] + 1, ...plan.walls.slice(2)] },
    };
    for (const [what, edited] of Object.entries(edits)) {
      expect(compileKey(edited), what).not.toBe(compileKey(plan));
      const cache = compileCache(compile);
      const before = cache(sent(plan));
      expect(cache(sent(edited)), `${what}: compiled again`).not.toBe(before);
    }
  });

  it('keeps the compile while the building is the very same (a search scores one building dozens of times)', () => {
    let compiles = 0;
    const cache = compileCache((m) => {
      compiles++;
      return compile(m);
    });
    const first = cache(sent(plan));
    for (let i = 0; i < 5; i++) expect(cache(sent(plan))).toBe(first);
    expect(compiles).toBe(1);
  });
});
