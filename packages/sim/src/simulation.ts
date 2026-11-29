import {
  CELL_SIZE_M,
  OCC,
  type BuildingModel,
  type Cause,
  type Ghost,
  type RecordedRun,
  type RunConfig,
  type SimEvent,
} from '@exitus/model';
import { compile, type Compiled } from './compiled.ts';
import { FieldSolver, INF, bestNeighbor } from './fields.ts';
import { Rng } from './rng.ts';
import { PRESETS, type Params } from './presets.ts';
import { pickEpitaph } from './epitaphs.ts';

export const FIRE = { unburnt: 0, burning: 1, burnt: 2 } as const;
const FRAME_EVERY_STEPS = 5; // 0.25 s
const SMOKE_EVERY_S = 2;
const DENSITY_EVERY_STEPS = 5;

export interface SimOptions {
  record?: boolean;
  params?: Partial<Params>;
  /** Precompiled building (reuse across many runs). */
  compiled?: Compiled;
}

export interface Simulation {
  readonly timeS: number;
  readonly done: boolean;
  readonly compiled: Compiled;
  readonly params: Params;
  readonly n: number;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  readonly state: Uint8Array;
  readonly fireState: Uint8Array;
  readonly smoke: Float32Array;
  readonly ghosts: Ghost[];
  readonly events: SimEvent[];
  step(): void;
  result(): RecordedRun;
  /** Internal per-occupant state, for debugging and the viewer's inspector. */
  inspect(i: number): Record<string, number>;
}

/** Fire-grid cells where a fire can start: flammable and containing plain floor. */
export function ignitableCells(c: Compiled): number[] {
  const out: number[] = [];
  for (let f = 0; f < c.fsize; f++) if (c.fireFlammable[f] && c.fireRoom[f] >= 0) out.push(f);
  return out;
}

export function createSimulation(model: BuildingModel, cfg: RunConfig, opts: SimOptions = {}): Simulation {
  const P: Params = { ...PRESETS[cfg.preset], ...opts.params };
  if (cfg.maxTimeS) P.maxTimeS = cfg.maxTimeS;
  const C = opts.compiled ?? compile(model);
  const { w, h, size, fw, fh, fsize } = C;
  const rng = new Rng(cfg.seed);
  const fireRng = new Rng((cfg.seed ^ 0x5bd1e995) >>> 0);
  const record = opts.record ?? false;
  const ov = cfg.overrides ?? {};

  // ---------- fire + smoke state ----------
  const fireState = new Uint8Array(fsize);
  const igniteT = new Float64Array(fsize).fill(-1);
  const smoke = new Float32Array(fsize);
  const smokeDelta = new Float32Array(fsize);
  const burning: number[] = [];
  const roomBurning = new Int32Array(C.rooms.length);
  const fireChanges: number[] = [];
  const fuel = new Float32Array(fsize);
  for (let f = 0; f < fsize; f++) {
    const r = C.fireRoom[f];
    fuel[f] = r < 0 ? P.corridorFuel : C.rooms[r].isCorridor ? P.corridorFuel : 1;
  }
  const extDelay = new Float64Array(C.rooms.length);
  for (const e of ov.extinguishedRooms ?? []) {
    const ri = C.rooms.findIndex((r) => r.id === e.roomId);
    if (ri >= 0) extDelay[ri] = e.delayS;
  }
  // smoke coefficients per edge (static: door states don't change during a run)
  const coefR = new Float32Array(fsize);
  const coefD = new Float32Array(fsize);
  for (let f = 0; f < fsize; f++) {
    const dr = C.edgeRightDoor[f];
    const dd = C.edgeDownDoor[f];
    coefR[f] = P.smokeCoef * (C.edgeRightOpen[f] / 2) * (dr >= 0 && !C.doorOpen[dr] ? P.doorLeak : 1);
    coefD[f] = P.smokeCoef * (C.edgeDownOpen[f] / 2) * (dd >= 0 && !C.doorOpen[dd] ? P.doorLeak : 1);
  }

  // ---------- walkability + fields ----------
  const walk = new Uint8Array(size);
  for (let c = 0; c < size; c++) walk[c] = C.wall[c] ? 0 : 1;
  const solver = new FieldSolver(w, h);
  const exitFields = C.exits.map(() => new Int32Array(size));
  const exitFieldT = C.exits.map(() => -Infinity);
  let fieldsDirty = true;
  const roomFields = new Map<number, Int32Array>();
  const roomFieldT = new Map<number, number>();
  const signZone = new Uint8Array(size);
  for (const c of ov.signZoneCells ?? []) if (c >= 0 && c < size) signZone[c] = 1;

  const recomputeFields = (t: number, force: boolean) => {
    for (let e = 0; e < C.exits.length; e++) {
      if (force || t - exitFieldT[e] >= P.fieldRecomputeS) {
        solver.solve(walk, C.exits[e].cells, exitFields[e]);
        exitFieldT[e] = t;
      }
    }
    // room fields only matter while someone is walking back to that room
    const needed = new Set<number>();
    for (let i = 0; i < n; i++) if (st[i] === OCC.goingBack && !arrivedBack[i]) needed.add(startRoom[i]);
    for (const r of [...roomFields.keys()]) {
      if (!needed.has(r)) {
        roomFields.delete(r);
        roomFieldT.delete(r);
      }
    }
    for (const [r, field] of roomFields) {
      if (force || t - (roomFieldT.get(r) ?? -Infinity) >= P.fieldRecomputeS) {
        solver.solve(walk, C.rooms[r].cells, field);
        roomFieldT.set(r, t);
      }
    }
    fieldsDirty = false;
  };
  const roomField = (r: number, t: number) => {
    let f = roomFields.get(r);
    if (!f) {
      f = new Int32Array(size);
      solver.solve(walk, C.rooms[r].cells, f);
      roomFields.set(r, f);
      roomFieldT.set(r, t);
    }
    return f;
  };

  // ---------- occupants ----------
  const placements: { x: number; y: number; room: number }[] = [];
  C.rooms.forEach((room, ri) => {
    if (room.occupants <= 0 || room.cells.length === 0) return;
    // interior cells away from walls first
    // nobody starts standing in the fire
    const free = room.cells.filter((c) => ov.noFire || C.navToFire[c] !== cfg.ignitionCell);
    const interior = free.filter((c) => {
      const x = c % w;
      const y = (c - x) / w;
      return x > 0 && y > 0 && x < w - 1 && y < h - 1 && walk[c - 1] && walk[c + 1] && walk[c - w] && walk[c + w];
    });
    const pool = (interior.length >= room.occupants ? interior : free).slice();
    const n = Math.min(room.occupants, pool.length);
    for (let k = 0; k < n; k++) {
      const j = k + rng.int(pool.length - k);
      const tmp = pool[k];
      pool[k] = pool[j];
      pool[j] = tmp;
      const c = pool[k];
      const x = c % w;
      const y = (c - x) / w;
      placements.push({ x: (x + 0.5 + rng.range(-0.15, 0.15)) * CELL_SIZE_M, y: (y + 0.5 + rng.range(-0.15, 0.15)) * CELL_SIZE_M, room: ri });
    }
  });
  const n = placements.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const vx = new Float64Array(n);
  const vy = new Float64Array(n);
  const st = new Uint8Array(n);
  const v0 = new Float64Array(n);
  const preDelay = new Float64Array(n);
  const startRoom = new Int32Array(n);
  const familiar = new Uint8Array(n);
  const goBack = new Uint8Array(n);
  const goBackAfter = new Float64Array(n);
  const dwell = new Float64Array(n);
  const movingTime = new Float64Array(n);
  const wentBack = new Uint8Array(n);
  const exitIdx = new Int32Array(n).fill(-1);
  const dose = new Float64Array(n);
  const crowdTime = new Float64Array(n);
  const highDensRun = new Float64Array(n);
  const density = new Float64Array(n);
  const cutOff = new Uint8Array(n);
  const trapped = new Uint8Array(n);
  const arrivedBack = new Uint8Array(n);
  const ax = new Float64Array(n);
  const ay = new Float64Array(n);
  const stuckT = new Float64Array(n);
  const sideT = new Float64Array(n);
  const sideSign = new Int8Array(n).fill(-1); // flips to +1 (right) on the first sidestep
  for (let i = 0; i < n; i++) {
    const p = placements[i];
    xs[i] = p.x;
    ys[i] = p.y;
    startRoom[i] = p.room;
    v0[i] = Math.min(P.speedMax, Math.max(P.speedMin, P.speedMean + P.speedSd * rng.normal()));
    // log-normal pre-movement delay, capped at 600 s so the long tail can't outlast a run
    preDelay[i] = Math.min(600, P.preMedianS * Math.exp(P.preSigma * rng.normal()));
    familiar[i] = rng.next() < P.shareFamiliar ? 1 : 0;
    goBack[i] = rng.next() < P.pReturn ? 1 : 0;
    goBackAfter[i] = rng.range(P.returnAfterS[0], P.returnAfterS[1]);
    dwell[i] = rng.range(P.dwellS[0], P.dwellS[1]);
    st[i] = OCC.waiting;
  }
  const sortedDelays = Array.from(preDelay).sort((a, b) => a - b);
  const lateThreshold = n > 0 ? sortedDelays[Math.min(n - 1, Math.floor(n * 0.8))] : Infinity;

  // spatial hash, 1 m buckets
  const BW = Math.ceil((w * CELL_SIZE_M) / 1) + 1;
  const BH = Math.ceil((h * CELL_SIZE_M) / 1) + 1;
  const bucketStart = new Int32Array(BW * BH + 1);
  const bucketItems = new Int32Array(Math.max(1, n));
  const bucketOf = new Int32Array(Math.max(1, n));
  const rebuildHash = () => {
    bucketStart.fill(0);
    for (let i = 0; i < n; i++) {
      const s = st[i];
      if (s === OCC.out || s === OCC.ghost) { bucketOf[i] = -1; continue; }
      const b = Math.min(BH - 1, Math.max(0, Math.floor(ys[i]))) * BW + Math.min(BW - 1, Math.max(0, Math.floor(xs[i])));
      bucketOf[i] = b;
      bucketStart[b + 1]++;
    }
    for (let b = 0; b < BW * BH; b++) bucketStart[b + 1] += bucketStart[b];
    const fill = bucketStart.slice(0, BW * BH);
    for (let i = 0; i < n; i++) {
      const b = bucketOf[i];
      if (b < 0) continue;
      bucketItems[fill[b]++] = i;
    }
  };

  // ---------- recording ----------
  const frameX: Float32Array[] = [];
  const frameY: Float32Array[] = [];
  const frameS: Uint8Array[] = [];
  const smokeFrames: Uint8Array[] = [];
  const densityAccum = new Float32Array(size);
  const ghosts: Ghost[] = [];
  const events: SimEvent[] = [];
  let outCount = 0;
  let lastOutS: number | null = null;
  let lastOutId = -1;
  let jamLogged = false;
  let t = 0;
  let stepNo = 0;
  let done = n === 0;
  let resolved = 0;

  const navIndex = (x: number, y: number) => {
    const cx = Math.floor(x / CELL_SIZE_M);
    const cy = Math.floor(y / CELL_SIZE_M);
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) return -1;
    return cy * w + cx;
  };
  const isWalk = (x: number, y: number) => {
    const c = navIndex(x, y);
    return c >= 0 && walk[c] === 1;
  };

  const setFire = (f: number, s: number) => {
    const prev = fireState[f];
    fireState[f] = s;
    if (record) fireChanges.push(t, f, s);
    const r = C.fireRoom[f];
    if (s === FIRE.burning) {
      igniteT[f] = t;
      burning.push(f);
      if (r >= 0) roomBurning[r]++;
    } else if (prev === FIRE.burning && r >= 0) {
      roomBurning[r]--;
    }
    // update walkability of this fire cell's nav cells
    const fx = f % fw;
    const fy = (f - fx) / fw;
    for (let k = 0; k < 4; k++) {
      const x = 2 * fx + (k & 1);
      const y = 2 * fy + (k >> 1);
      if (x >= w || y >= h) continue;
      const c = y * w + x;
      if (C.wall[c]) continue;
      walk[c] = s === FIRE.burning ? 0 : 1;
    }
    fieldsDirty = true;
  };

  // ignition
  if (!ov.noFire && cfg.ignitionCell >= 0 && cfg.ignitionCell < fsize && C.fireFlammable[cfg.ignitionCell]) {
    setFire(cfg.ignitionCell, FIRE.burning);
    events.push({ t: 0, kind: 'ignition', cell: cfg.ignitionCell });
  }
  recomputeFields(0, true);

  const tryIgnite = (from: number, to: number, open: number, door: number, next: number[]) => {
    if (open === 0 || fireState[to] !== FIRE.unburnt || !C.fireFlammable[to]) return;
    if (door >= 0 && !C.doorOpen[door]) {
      const rating = C.doorKind[door] === 'fire' ? P.doorRatingS.fire : P.doorRatingS.normal;
      if (t - igniteT[from] < rating) return;
    }
    const p = P.pSpread * fuel[to] * (open / 2);
    if (fireRng.next() < p) next.push(to);
  };

  const fireStep = () => {
    // burn out
    for (let i = burning.length - 1; i >= 0; i--) {
      const f = burning[i];
      if (t - igniteT[f] >= P.burnDurationS) {
        burning.splice(i, 1);
        setFire(f, FIRE.burnt);
      }
    }
    const next: number[] = [];
    for (let i = 0; i < burning.length; i++) {
      const f = burning[i];
      const r = C.fireRoom[f];
      if (r >= 0 && extDelay[r] > 0 && t < extDelay[r]) continue;
      const fx = f % fw;
      if (fx + 1 < fw) tryIgnite(f, f + 1, C.edgeRightOpen[f], C.edgeRightDoor[f], next);
      if (fx > 0) tryIgnite(f, f - 1, C.edgeRightOpen[f - 1], C.edgeRightDoor[f - 1], next);
      if (f + fw < fsize) tryIgnite(f, f + fw, C.edgeDownOpen[f], C.edgeDownDoor[f], next);
      if (f - fw >= 0) tryIgnite(f, f - fw, C.edgeDownOpen[f - fw], C.edgeDownDoor[f - fw], next);
    }
    for (const f of next) if (fireState[f] === FIRE.unburnt) setFire(f, FIRE.burning);
  };

  // Smoke is exactly zero outside this box; diffusion grows it by one cell per substep.
  let sx0 = fw;
  let sy0 = fh;
  let sx1 = -1;
  let sy1 = -1;
  const smokeStep = () => {
    const dtF = P.fireStepS;
    for (const f of burning) {
      smoke[f] = Math.min(1, smoke[f] + P.smokeSourcePerS * dtF);
      const x = f % fw;
      const y = (f - x) / fw;
      if (x < sx0) sx0 = x;
      if (x > sx1) sx1 = x;
      if (y < sy0) sy0 = y;
      if (y > sy1) sy1 = y;
    }
    if (sx1 < 0) return;
    for (let k = 0; k < P.smokeSubsteps; k++) {
      // grow the box by one cell: flux can only reach direct neighbours this substep
      sx0 = Math.max(0, sx0 - 1);
      sy0 = Math.max(0, sy0 - 1);
      sx1 = Math.min(fw - 1, sx1 + 1);
      sy1 = Math.min(fh - 1, sy1 + 1);
      for (let y = sy0; y <= sy1; y++) smokeDelta.fill(0, y * fw + sx0, y * fw + sx1 + 1);
      for (let y = sy0; y <= sy1; y++) {
        for (let x = sx0; x <= sx1; x++) {
          const f = y * fw + x;
          const s = smoke[f];
          if (x < sx1) {
            const cr = coefR[f];
            if (cr > 0) {
              const fl = cr * (smoke[f + 1] - s);
              smokeDelta[f] += fl;
              smokeDelta[f + 1] -= fl;
            }
          }
          if (y < sy1) {
            const cd = coefD[f];
            if (cd > 0) {
              const fl = cd * (smoke[f + fw] - s);
              smokeDelta[f] += fl;
              smokeDelta[f + fw] -= fl;
            }
          }
        }
      }
      for (let y = sy0; y <= sy1; y++) for (let f = y * fw + sx0; f <= y * fw + sx1; f++) smoke[f] += smokeDelta[f];
    }
    const vent = 1 - P.ventRatePerS * dtF;
    for (let y = sy0; y <= sy1; y++) {
      for (let f = y * fw + sx0; f <= y * fw + sx1; f++) {
        let s = smoke[f];
        if (C.fireExit[f]) s *= vent;
        smoke[f] = s < 0 ? 0 : s > 1 ? 1 : s;
      }
    }
  };

  const nearExit = new Float64Array(C.exits.length);
  const countNearExits = () => {
    nearExit.fill(0);
    const r2 = P.crowdRadiusM * P.crowdRadiusM;
    for (let i = 0; i < n; i++) {
      const s = st[i];
      if (s !== OCC.moving) continue;
      for (let e = 0; e < C.exits.length; e++) {
        const dx = xs[i] - C.exits[e].cx;
        const dy = ys[i] - C.exits[e].cy;
        if (dx * dx + dy * dy <= r2) nearExit[e]++;
      }
    }
  };

  const exitCost = (i: number, e: number, c: number) => {
    const d = exitFields[e][c];
    if (d >= INF) return Infinity;
    const distM = (d / 10) * CELL_SIZE_M;
    const fam = familiar[i] && !signZone[c] && !C.exits[e].isMain ? 1 + P.beta : 1;
    const queueM = (nearExit[e] / C.exits[e].widthM / P.flowPerMPerS) * v0[i];
    return distM * fam + queueM;
  };

  const chooseExit = (i: number, c: number) => {
    let best = -1;
    let bestCost = Infinity;
    for (let e = 0; e < C.exits.length; e++) {
      const cost = exitCost(i, e, c);
      if (cost < bestCost) {
        bestCost = cost;
        best = e;
      }
    }
    const cur = exitIdx[i];
    if (cur >= 0) {
      const curCost = exitCost(i, cur, c);
      if (curCost === Infinity) cutOff[i] = 1;
      else if (bestCost >= P.hysteresis * curCost) return;
    }
    exitIdx[i] = best;
    trapped[i] = best < 0 ? 1 : 0;
  };

  /** True when the straight line from (x0, y0) to (x1, y1) stays on walkable cells. */
  const lineClear = (x0: number, y0: number, x1: number, y1: number) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.ceil(len / 0.06);
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      if (!isWalk(x0 + dx * u, y0 + dy * u)) return false;
    }
    return true;
  };

  /**
   * Direction toward the field minimum. Follows the steepest-descent chain up to 4 cells
   * ahead and aims at the farthest cell still in straight-line view, so corners are
   * smoothed without steering into a wall.
   */
  const steer = (field: Int32Array, c: number, x: number, y: number): [number, number] => {
    let cur = c;
    let target = -1;
    for (let k = 0; k < 4; k++) {
      const nb = bestNeighbor(field, walk, w, h, cur);
      if (nb < 0) break;
      cur = nb;
      const tx = ((nb % w) + 0.5) * CELL_SIZE_M;
      const ty = (Math.floor(nb / w) + 0.5) * CELL_SIZE_M;
      if (k === 0 || lineClear(x, y, tx, ty)) target = nb;
      else break;
    }
    if (target < 0) return [0, 0];
    const tx = ((target % w) + 0.5) * CELL_SIZE_M;
    const ty = (Math.floor(target / w) + 0.5) * CELL_SIZE_M;
    const dx = tx - x;
    const dy = ty - y;
    const d = Math.sqrt(dx * dx + dy * dy);
    return d > 1e-9 ? [dx / d, dy / d] : [0, 0];
  };

  const toGhost = (i: number) => {
    const c = navIndex(xs[i], ys[i]);
    const causes: Cause[] = [];
    if (preDelay[i] >= lateThreshold && n >= 3) causes.push('LATE_START');
    if (familiar[i] && exitIdx[i] >= 0 && C.exits[exitIdx[i]].isMain && c >= 0) {
      const mainD = exitFields[exitIdx[i]][c];
      for (let e = 0; e < C.exits.length; e++) {
        if (e === exitIdx[i]) continue;
        const d = exitFields[e][c];
        if (d < INF && d <= 0.7 * mainD) {
          causes.push('FAMILIAR_EXIT');
          break;
        }
      }
    }
    if (crowdTime[i] >= P.crowdCauseS) causes.push('CROWD');
    if (wentBack[i]) causes.push('WENT_BACK');
    if (cutOff[i]) causes.push('CUT_OFF');
    let anyReachable = false;
    if (c >= 0) for (let e = 0; e < C.exits.length; e++) if (exitFields[e][c] < INF) anyReachable = true;
    if (!anyReachable) causes.push('TRAPPED');
    if (causes.length === 0) causes.push('SMOKE');
    st[i] = OCC.ghost;
    vx[i] = 0;
    vy[i] = 0;
    resolved++;
    const g: Ghost = { occId: i, x: xs[i], y: ys[i], timeS: t, causes, epitaph: pickEpitaph(causes, rng) };
    ghosts.push(g);
    if (ghosts.length === 1) events.push({ t, kind: 'firstGhost', occId: i });
  };

  const recordFrame = () => {
    const fx = new Float32Array(n);
    const fy = new Float32Array(n);
    const fs = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      fx[i] = xs[i];
      fy[i] = ys[i];
      fs[i] = st[i];
    }
    frameX.push(fx);
    frameY.push(fy);
    frameS.push(fs);
  };
  const recordSmoke = () => {
    const q = new Uint8Array(fsize);
    for (let f = 0; f < fsize; f++) q[f] = Math.round(smoke[f] * 255);
    smokeFrames.push(q);
  };
  if (record) {
    recordFrame();
    recordSmoke();
  }

  const step = () => {
    if (done) return;
    t = (stepNo + 1) * P.dt;
    stepNo++;
    const dt = P.dt;
    const fireEvery = Math.round(P.fireStepS / dt);

    // 1. fire and smoke
    if (stepNo % fireEvery === 0) {
      fireStep();
      smokeStep();
    }
    // 2. fields
    if (fieldsDirty) recomputeFields(t, false);

    // 3. neighbours, density
    rebuildHash();
    const measureDensity = stepNo % DENSITY_EVERY_STEPS === 0;
    if (stepNo % Math.round(P.exitReevalS / dt) === 0) countNearExits();

    // 4. per-occupant decisions and forces
    for (let i = 0; i < n; i++) {
      const s = st[i];
      if (s === OCC.out || s === OCC.ghost) continue;
      const c = navIndex(xs[i], ys[i]);
      const f = C.navToFire[c];

      if (measureDensity) {
        let cnt = 0;
        const bx = Math.floor(xs[i]);
        const by = Math.floor(ys[i]);
        for (let oy = -1; oy <= 1; oy++) {
          const yy = by + oy;
          if (yy < 0 || yy >= BH) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const xx = bx + ox;
            if (xx < 0 || xx >= BW) continue;
            const b = yy * BW + xx;
            for (let k = bucketStart[b]; k < bucketStart[b + 1]; k++) {
              const j = bucketItems[k];
              const dx = xs[j] - xs[i];
              const dy = ys[j] - ys[i];
              if (dx * dx + dy * dy <= 1) cnt++;
            }
          }
        }
        const dens = cnt / Math.PI;
        density[i] = dens;
        const step5 = dt * DENSITY_EVERY_STEPS;
        if (dens >= P.jamDensity) {
          crowdTime[i] += step5;
          highDensRun[i] += step5;
          if (!jamLogged && highDensRun[i] >= P.jamHoldS) {
            jamLogged = true;
            events.push({ t, kind: 'jam', x: xs[i], y: ys[i] });
          }
        } else highDensRun[i] = 0;
        if (dens >= P.densityAccumMin) densityAccum[c] += step5;
      }

      // state machine
      if (s === OCC.waiting) {
        const cue = smoke[f] >= P.cueSmoke || roomBurning[startRoom[i]] > 0;
        if (t >= preDelay[i] || cue) {
          if (cue && t < preDelay[i]) preDelay[i] = t;
          st[i] = OCC.moving;
          chooseExit(i, c);
        }
      } else if (s === OCC.moving) {
        movingTime[i] += dt;
        if (goBack[i] && !wentBack[i] && movingTime[i] >= goBackAfter[i]) {
          st[i] = OCC.goingBack;
          wentBack[i] = 1;
          arrivedBack[i] = 0;
        } else if ((stepNo + i * 7) % Math.round(P.exitReevalS / dt) === 0 || exitIdx[i] < 0 || exitFields[exitIdx[i]][c] >= INF) {
          chooseExit(i, c);
        }
      } else if (s === OCC.goingBack) {
        if (!arrivedBack[i] && C.room[c] === startRoom[i]) arrivedBack[i] = 1;
        if (arrivedBack[i]) {
          dwell[i] -= dt;
          if (dwell[i] <= 0) {
            st[i] = OCC.moving;
            chooseExit(i, c);
          }
        }
      }

      // desired direction
      const s2 = st[i];
      let dirx = 0;
      let diry = 0;
      if (s2 === OCC.moving && exitIdx[i] >= 0) {
        [dirx, diry] = steer(exitFields[exitIdx[i]], c, xs[i], ys[i]);
      } else if (s2 === OCC.goingBack && !arrivedBack[i]) {
        [dirx, diry] = steer(roomField(startRoom[i], t), c, xs[i], ys[i]);
      }
      const slow = Math.max(P.minSpeedFactor, 1 - P.kSmokeSlow * smoke[f]);
      const speed = s2 === OCC.waiting || (dirx === 0 && diry === 0) ? 0 : v0[i] * slow;
      // Deadlock breaker: if someone wants to move but hasn't for 1 s, sidestep for 1.5 s,
      // to the right first and to the left on the next attempt (head-on doorway standoffs).
      if (speed > 0) {
        const sp = Math.sqrt(vx[i] * vx[i] + vy[i] * vy[i]);
        if (sp < 0.15 * speed) stuckT[i] += dt;
        else stuckT[i] = Math.max(0, stuckT[i] - dt);
        if (stuckT[i] > 1) {
          sideT[i] = 1.5;
          sideSign[i] = -sideSign[i];
          stuckT[i] = 0;
        }
      }
      if (sideT[i] > 0) {
        sideT[i] -= dt;
        const sg = sideSign[i];
        const rx = dirx * 0.5 - sg * diry * 0.866;
        const ry = diry * 0.5 + sg * dirx * 0.866;
        dirx = rx;
        diry = ry;
      }
      let fx = (dirx * speed - vx[i]) / P.tauS;
      let fy = (diry * speed - vy[i]) / P.tauS;

      // neighbour repulsion
      const bx = Math.floor(xs[i]);
      const by = Math.floor(ys[i]);
      const R = P.repRangeM;
      const twoR = 2 * P.radiusM;
      for (let oy = -1; oy <= 1; oy++) {
        const yy = by + oy;
        if (yy < 0 || yy >= BH) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const xx = bx + ox;
          if (xx < 0 || xx >= BW) continue;
          const b = yy * BW + xx;
          for (let k = bucketStart[b]; k < bucketStart[b + 1]; k++) {
            const j = bucketItems[k];
            if (j === i) continue;
            let dx = xs[i] - xs[j];
            let dy = ys[i] - ys[j];
            let d2 = dx * dx + dy * dy;
            if (d2 >= R * R) continue;
            if (d2 < 1e-12) {
              dx = i < j ? 1e-3 : -1e-3;
              dy = 0;
              d2 = 1e-6;
            }
            const d = Math.sqrt(d2);
            const q = (R - d) / R;
            let mag = P.repA * q * q;
            if (d < twoR) mag += P.contactK * (twoR - d);
            fx += (mag * dx) / d;
            fy += (mag * dy) / d;
          }
        }
      }
      // wall (and fire) repulsion from nearby blocked cells
      const cx = Math.floor(xs[i] / CELL_SIZE_M);
      const cy = Math.floor(ys[i] / CELL_SIZE_M);
      const WR = P.wallRangeM;
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          if (gx >= 0 && gy >= 0 && gx < w && gy < h && walk[gy * w + gx]) continue;
          const minX = gx * CELL_SIZE_M;
          const minY = gy * CELL_SIZE_M;
          const px = xs[i] < minX ? minX : xs[i] > minX + CELL_SIZE_M ? minX + CELL_SIZE_M : xs[i];
          const py = ys[i] < minY ? minY : ys[i] > minY + CELL_SIZE_M ? minY + CELL_SIZE_M : ys[i];
          const dx = xs[i] - px;
          const dy = ys[i] - py;
          const d2 = dx * dx + dy * dy;
          if (d2 >= WR * WR || d2 < 1e-12) continue;
          const d = Math.sqrt(d2);
          const q = (WR - d) / WR;
          const mag = P.wallA * q * q;
          fx += (mag * dx) / d;
          fy += (mag * dy) / d;
        }
      }
      ax[i] = fx;
      ay[i] = fy;
    }

    // 5. integrate with axis-separated collision
    for (let i = 0; i < n; i++) {
      const s = st[i];
      if (s === OCC.out || s === OCC.ghost) continue;
      if (s === OCC.waiting) {
        vx[i] = 0;
        vy[i] = 0;
        continue;
      }
      let nvx = vx[i] + ax[i] * dt;
      let nvy = vy[i] + ay[i] * dt;
      const cap = v0[i] * 1.3;
      const sp = Math.sqrt(nvx * nvx + nvy * nvy);
      if (sp > cap) {
        nvx = (nvx / sp) * cap;
        nvy = (nvy / sp) * cap;
      }
      const nx = xs[i] + nvx * dt;
      if (isWalk(nx, ys[i])) xs[i] = nx;
      else nvx = 0;
      const ny = ys[i] + nvy * dt;
      if (isWalk(xs[i], ny)) ys[i] = ny;
      else nvy = 0;
      vx[i] = nvx;
      vy[i] = nvy;
      const c = navIndex(xs[i], ys[i]);
      if (c >= 0 && C.exit[c] >= 0) {
        st[i] = OCC.out;
        outCount++;
        resolved++;
        lastOutS = t;
        lastOutId = i;
        vx[i] = 0;
        vy[i] = 0;
      }
    }

    // 6. exposure
    for (let i = 0; i < n; i++) {
      const s = st[i];
      if (s === OCC.out || s === OCC.ghost) continue;
      const c = navIndex(xs[i], ys[i]);
      const f = C.navToFire[c];
      if (fireState[f] === FIRE.burning) dose[i] = 1;
      else {
        const sm = smoke[f] - P.smokeSafe;
        if (sm > 0) dose[i] += sm * P.kSmokeDose * dt;
        const fxc = f % fw;
        const hot =
          (fxc + 1 < fw && fireState[f + 1] === FIRE.burning && C.edgeRightOpen[f] > 0) ||
          (fxc > 0 && fireState[f - 1] === FIRE.burning && C.edgeRightOpen[f - 1] > 0) ||
          (f + fw < fsize && fireState[f + fw] === FIRE.burning && C.edgeDownOpen[f] > 0) ||
          (f - fw >= 0 && fireState[f - fw] === FIRE.burning && C.edgeDownOpen[f - fw] > 0);
        if (hot) dose[i] += P.heatDosePerS * dt;
      }
      if (dose[i] >= 1) toGhost(i);
    }

    // 7. recording and end conditions
    if (record && stepNo % FRAME_EVERY_STEPS === 0) recordFrame();
    if (record && stepNo % Math.round(SMOKE_EVERY_S / dt) === 0) recordSmoke();
    if (resolved >= n) {
      done = true;
      if (lastOutId >= 0) events.push({ t: lastOutS!, kind: 'lastOut', occId: lastOutId });
      events.push({ t, kind: 'end', reason: 'allResolved' });
    } else if (t >= P.maxTimeS - 1e-9) {
      done = true;
      if (lastOutId >= 0) events.push({ t: lastOutS!, kind: 'lastOut', occId: lastOutId });
      events.push({ t, kind: 'end', reason: 'timeLimit' });
    }
    if (done && record) {
      if (stepNo % FRAME_EVERY_STEPS !== 0) recordFrame();
      recordSmoke();
    }
  };

  const result = (): RecordedRun => {
    const frameCount = frameX.length;
    const xsAll = new Float32Array(frameCount * n);
    const ysAll = new Float32Array(frameCount * n);
    const stAll = new Uint8Array(frameCount * n);
    for (let k = 0; k < frameCount; k++) {
      xsAll.set(frameX[k], k * n);
      ysAll.set(frameY[k], k * n);
      stAll.set(frameS[k], k * n);
    }
    events.sort((a, b) => a.t - b.t);
    return {
      config: cfg,
      durationS: t,
      occupantCount: n,
      frameEveryS: FRAME_EVERY_STEPS * P.dt,
      frameCount,
      xs: xsAll,
      ys: ysAll,
      states: stAll,
      fireChanges: Float32Array.from(fireChanges),
      smokeEveryS: SMOKE_EVERY_S,
      smokeFrames,
      fireWidth: fw,
      fireHeight: fh,
      ghosts,
      events,
      outCount,
      lastOutS,
      densityAccum,
    };
  };

  return {
    get timeS() { return t; },
    get done() { return done; },
    compiled: C,
    params: P,
    n,
    xs,
    ys,
    state: st,
    fireState,
    smoke,
    ghosts,
    events,
    step,
    result,
    inspect: (i: number) => {
      const c = navIndex(xs[i], ys[i]);
      const field = exitIdx[i] >= 0 ? exitFields[exitIdx[i]] : null;
      const [dx, dy] = field && c >= 0 ? steer(field, c, xs[i], ys[i]) : [0, 0];
      return {
        state: st[i], exitIdx: exitIdx[i], startRoom: startRoom[i], roomHere: c >= 0 ? C.room[c] : -1,
        arrivedBack: arrivedBack[i], fieldHere: field && c >= 0 ? field[c] : -1,
        dirX: dx, dirY: dy, vx: vx[i], vy: vy[i], ax: ax[i], ay: ay[i], dose: dose[i], preDelay: preDelay[i],
      };
    },
  };
}

export function runToEnd(model: BuildingModel, cfg: RunConfig, opts: SimOptions = {}): RecordedRun {
  const sim = createSimulation(model, cfg, opts);
  while (!sim.done) sim.step();
  return sim.result();
}
