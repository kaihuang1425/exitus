import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CELL_SIZE_M, OCC, type BuildingModel, type RunConfig } from '@exitus/model';
import { buildingArb } from '@exitus/model/testing';
import { compile } from './compiled.ts';
import { createSimulation, FIRE, ignitableCells, runToEnd } from './simulation.ts';
import { FieldSolver, INF, reachable, COST_DIAG, COST_ORTHO } from './fields.ts';
import { PRESETS } from './presets.ts';

const scenarioArb = buildingArb.chain((model) => {
  const cells = ignitableCells(compile(model));
  return fc.record({
    model: fc.constant(model),
    ignition: cells.length ? fc.constantFrom(...cells) : fc.constant(-1),
    seed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
  });
});

const cfgOf = (s: { model: BuildingModel; ignition: number; seed: number }, maxTimeS = 300): RunConfig => ({
  ignitionCell: s.ignition,
  preset: s.model.preset,
  seed: s.seed,
  maxTimeS,
});

/** Step a run to the end, calling `check` after every step. */
function stepAll(s: { model: BuildingModel; ignition: number; seed: number }, check: (sim: ReturnType<typeof createSimulation>) => void, maxTimeS = 300) {
  const sim = createSimulation(s.model, cfgOf(s, maxTimeS));
  check(sim);
  while (!sim.done) {
    sim.step();
    check(sim);
  }
  return sim;
}

const NUM = 15;

/** Cheap assertion for hot loops: vitest's expect is too slow to call per cell per step. */
function ok(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

describe('evacuation-sim properties', () => {
  // Property 1: Occupant conservation
  it('Property 1: occupants are conserved', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const initial = s.model.rooms.reduce((a, r) => a + r.occupants, 0);
        let n0 = -1;
        stepAll(s, (sim) => {
          if (n0 < 0) n0 = sim.n;
          const counts = [0, 0, 0, 0, 0];
          for (let i = 0; i < sim.n; i++) counts[sim.state[i]]++;
          ok(counts.reduce((a, b) => a + b, 0) === n0, `count changed at t=${sim.timeS}`);
        });
        expect(n0).toBeLessThanOrEqual(initial);
      }),
      { numRuns: NUM },
    );
  });

  // Property 2: Nobody in walls or fire
  it('Property 2: nobody stands in a wall, and nobody still inside stands in fire', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        stepAll(s, (sim) => {
          const C = sim.compiled;
          for (let i = 0; i < sim.n; i++) {
            const c = Math.floor(sim.ys[i] / CELL_SIZE_M) * C.w + Math.floor(sim.xs[i] / CELL_SIZE_M);
            ok(C.wall[c] === 0, `occupant ${i} in wall at t=${sim.timeS}`);
            if (sim.state[i] !== OCC.ghost && sim.state[i] !== OCC.out) ok(sim.fireState[C.navToFire[c]] !== FIRE.burning, `occupant ${i} (state ${sim.state[i]}) alive in fire at t=${sim.timeS}`);
          }
        });
      }),
      { numRuns: NUM },
    );
  });

  // Property 3: Fire only moves forward
  it('Property 3: fire states never go backwards', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        let prev: Uint8Array | null = null;
        stepAll(s, (sim) => {
          if (prev) for (let f = 0; f < prev.length; f++) ok(sim.fireState[f] >= prev[f], `fire cell ${f} went backwards at t=${sim.timeS}`);
          prev = Uint8Array.from(sim.fireState);
        }, 600);
      }),
      { numRuns: NUM },
    );
  });

  // Property 4: Walls stop fire; closed doors hold until their rating
  it('Property 4: walls never burn and closed doors hold until their rating', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const igniteT = new Map<number, number>();
        let prev: Uint8Array | null = null;
        stepAll(s, (sim) => {
          const C = sim.compiled;
          const P = sim.params;
          for (let f = 0; f < C.fsize; f++) {
            if (!C.fireFlammable[f]) ok(sim.fireState[f] === FIRE.unburnt, `wall cell ${f} burned`);
            if (prev && prev[f] === FIRE.unburnt && sim.fireState[f] === FIRE.burning) {
              igniteT.set(f, sim.timeS);
              // some burning neighbour must have been allowed to spread across its edge
              const t = sim.timeS;
              const fx = f % C.fw;
              const edges: [number, number, number][] = [];
              if (fx + 1 < C.fw) edges.push([f + 1, C.edgeRightOpen[f], C.edgeRightDoor[f]]);
              if (fx > 0) edges.push([f - 1, C.edgeRightOpen[f - 1], C.edgeRightDoor[f - 1]]);
              if (f + C.fw < C.fsize) edges.push([f + C.fw, C.edgeDownOpen[f], C.edgeDownDoor[f]]);
              if (f - C.fw >= 0) edges.push([f - C.fw, C.edgeDownOpen[f - C.fw], C.edgeDownDoor[f - C.fw]]);
              const allowed = edges.some(([g, open, door]) => {
                if (open === 0 || sim.fireState[g] !== FIRE.burning) return false;
                if (door < 0 || C.doorOpen[door]) return true;
                const rating = C.doorKind[door] === 'fire' ? P.doorRatingS.fire : P.doorRatingS.normal;
                return t - (igniteT.get(g) ?? 0) >= rating - 1e-6;
              });
              ok(allowed, `cell ${f} ignited without an allowed burning neighbour at t=${t}`);
            }
          }
          if (!prev) for (let f = 0; f < C.fsize; f++) if (sim.fireState[f] === FIRE.burning) igniteT.set(f, 0);
          prev = Uint8Array.from(sim.fireState);
        }, 400);
      }),
      { numRuns: NUM },
    );
  });

  // Property 5: Smoke stays in range
  it('Property 5: smoke stays finite and within [0, 1]', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        stepAll(s, (sim) => {
          for (let f = 0; f < sim.smoke.length; f++) {
            const v = sim.smoke[f];
            ok(Number.isFinite(v) && v >= 0 && v <= 1, `smoke ${v} out of range at cell ${f}`);
          }
        });
      }),
      { numRuns: NUM },
    );
  });

  // Property 6: Terminal states are terminal
  it('Property 6: out and ghost are terminal', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        let prev: { st: Uint8Array; x: Float64Array; y: Float64Array } | null = null;
        stepAll(s, (sim) => {
          if (prev) {
            for (let i = 0; i < sim.n; i++) {
              if (prev.st[i] === OCC.out || prev.st[i] === OCC.ghost) {
                ok(sim.state[i] === prev.st[i] && sim.xs[i] === prev.x[i] && sim.ys[i] === prev.y[i], `terminal occupant ${i} changed at t=${sim.timeS}`);
              }
            }
          }
          prev = { st: Uint8Array.from(sim.state), x: Float64Array.from(sim.xs), y: Float64Array.from(sim.ys) };
        });
      }),
      { numRuns: NUM },
    );
  });

  // Property 7: Determinism
  it('Property 7: the same config gives identical results', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const a = runToEnd(s.model, cfgOf(s), { record: true });
        const b = runToEnd(s.model, cfgOf(s), { record: true });
        expect(b.ghosts).toEqual(a.ghosts);
        expect(b.events).toEqual(a.events);
        expect(b.frameCount).toBe(a.frameCount);
        expect(Buffer.from(b.xs.buffer).equals(Buffer.from(a.xs.buffer))).toBe(true);
        expect(Buffer.from(b.fireChanges.buffer).equals(Buffer.from(a.fireChanges.buffer))).toBe(true);
      }),
      { numRuns: 10 },
    );
  });

  // Property 8: Distance fields are consistent
  it('Property 8: distance fields satisfy the Bellman equation and match BFS reachability', () => {
    const gridArb = fc
      .record({ w: fc.integer({ min: 2, max: 24 }), h: fc.integer({ min: 2, max: 24 }) })
      .chain(({ w, h }) =>
        fc.record({
          w: fc.constant(w),
          h: fc.constant(h),
          walk: fc.array(fc.oneof({ arbitrary: fc.constant(true), weight: 3 }, { arbitrary: fc.constant(false), weight: 1 }), { minLength: w * h, maxLength: w * h }),
          src: fc.uniqueArray(fc.integer({ min: 0, max: w * h - 1 }), { minLength: 1, maxLength: 3 }),
        }),
      );
    fc.assert(
      fc.property(gridArb, ({ w, h, walk: wb, src }) => {
        const walk = Uint8Array.from(wb, (b) => (b ? 1 : 0));
        const out = new Int32Array(w * h);
        new FieldSolver(w, h).solve(walk, src, out);
        const reach = reachable(walk, w, h, src);
        const srcSet = new Set(src.filter((s) => walk[s]));
        for (let c = 0; c < w * h; c++) {
          if (!walk[c] || !reach[c]) {
            expect(out[c]).toBe(INF);
            continue;
          }
          if (srcSet.has(c)) {
            expect(out[c]).toBe(0);
            continue;
          }
          const x = c % w;
          const y = (c - x) / w;
          let best = INF;
          for (let oy = -1; oy <= 1; oy++)
            for (let ox = -1; ox <= 1; ox++) {
              if (!ox && !oy) continue;
              const nx = x + ox;
              const ny = y + oy;
              if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
              const n = ny * w + nx;
              if (!walk[n] || out[n] >= INF) continue;
              const diag = ox !== 0 && oy !== 0;
              if (diag && (!walk[y * w + nx] || !walk[ny * w + x])) continue;
              best = Math.min(best, out[n] + (diag ? COST_DIAG : COST_ORTHO));
            }
          expect(out[c]).toBe(best);
        }
      }),
      { numRuns: 200 },
    );
  });

  // Property 9: Every ghost is explained
  it('Property 9: every ghost has a cause and a short epitaph', () => {
    fc.assert(
      fc.property(scenarioArb, (s) => {
        const r = runToEnd(s.model, cfgOf(s, 600));
        for (const g of r.ghosts) {
          expect(g.causes.length).toBeGreaterThan(0);
          expect(g.epitaph.length).toBeGreaterThan(0);
          expect(g.epitaph.length).toBeLessThanOrEqual(60);
        }
      }),
      { numRuns: NUM },
    );
  });

  // Property 10: Without fire, everyone gets out
  it('Property 10: with fire disabled, everyone gets out before 900 s', () => {
    fc.assert(
      fc.property(buildingArb, fc.integer({ min: 0, max: 1e6 }), (model, seed) => {
        const r = runToEnd(model, { ignitionCell: -1, preset: model.preset, seed, overrides: { noFire: true }, maxTimeS: 900 });
        expect(r.ghosts.length).toBe(0);
        expect(r.outCount).toBe(r.occupantCount);
        expect(r.durationS).toBeLessThan(900);
      }),
      { numRuns: NUM },
    );
  });
});

describe('presets', () => {
  it('smoke diffusion coefficient is stable', () => {
    for (const p of Object.values(PRESETS)) expect(p.smokeCoef).toBeLessThanOrEqual(0.25);
  });
});
