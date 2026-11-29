import { CELL_SIZE_M, type BuildingModel, type Cause, type Ghost, type RecordedRun, type RunSummary } from '@exitus/model';

export interface Chokepoint {
  x: number;
  y: number;
  score: number;
  ghostCount: number;
  topCause: Cause | null;
}

export interface HauntingResult {
  runs: number;
  summaries: RunSummary[];
  ghosts: (Ghost & { seed: number })[];
  /** Mean person-seconds at high density per nav cell. */
  density: Float32Array;
  maxDensity: number;
  chokepoints: Chokepoint[];
  stats: {
    medianGhosts: number;
    worstGhosts: number;
    medianLastOutS: number | null;
    worstLastOutS: number | null;
    worstSeed: number;
  };
}

export function summarize(run: RecordedRun): RunSummary {
  return {
    seed: run.config.seed,
    ghostCount: run.ghosts.length,
    outCount: run.outCount,
    lastOutS: run.lastOutS,
    durationS: run.durationS,
  };
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Stack many runs: all ghosts, mean crowd density, top three chokepoints. */
export function aggregateHaunting(model: BuildingModel, runs: Pick<RecordedRun, 'config' | 'ghosts' | 'densityAccum' | 'outCount' | 'lastOutS' | 'durationS'>[]): HauntingResult {
  const { width: w, height: h } = model;
  const size = w * h;
  const density = new Float32Array(size);
  const ghosts: (Ghost & { seed: number })[] = [];
  const summaries: RunSummary[] = [];
  for (const r of runs) {
    for (let c = 0; c < size; c++) density[c] += r.densityAccum[c] / runs.length;
    for (const g of r.ghosts) ghosts.push({ ...g, seed: r.config.seed });
    summaries.push(summarize(r as RecordedRun));
  }
  let maxDensity = 0;
  for (let c = 0; c < size; c++) if (density[c] > maxDensity) maxDensity = density[c];

  // heat = crowd density + a bonus where ghosts fell
  const heat = Float32Array.from(density);
  for (const g of ghosts) {
    const c = Math.min(h - 1, Math.floor(g.y / CELL_SIZE_M)) * w + Math.min(w - 1, Math.floor(g.x / CELL_SIZE_M));
    heat[c] += 10 / runs.length;
  }
  // 3×3 box blur so single cells don't dominate
  const blurred = new Float32Array(size);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let oy = -2; oy <= 2; oy++)
        for (let ox = -2; ox <= 2; ox++) {
          const xx = x + ox;
          const yy = y + oy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) s += heat[yy * w + xx];
        }
      blurred[y * w + x] = s;
    }
  const order: number[] = [];
  for (let c = 0; c < size; c++) if (blurred[c] > 0) order.push(c);
  order.sort((a, b) => blurred[b] - blurred[a] || a - b);
  const picked: Chokepoint[] = [];
  const minSep = 3 / CELL_SIZE_M;
  for (const c of order) {
    if (picked.length >= 3) break;
    const x = c % w;
    const y = (c - x) / w;
    const px = (x + 0.5) * CELL_SIZE_M;
    const py = (y + 0.5) * CELL_SIZE_M;
    if (picked.some((p) => Math.hypot(p.x / CELL_SIZE_M - (x + 0.5), p.y / CELL_SIZE_M - (y + 0.5)) < minSep)) continue;
    const near = ghosts.filter((g) => Math.hypot(g.x - px, g.y - py) <= 3);
    const counts = new Map<Cause, number>();
    for (const g of near) for (const cause of g.causes) counts.set(cause, (counts.get(cause) ?? 0) + 1);
    let topCause: Cause | null = null;
    let best = 0;
    for (const [cause, k] of counts) if (k > best) { best = k; topCause = cause; }
    picked.push({ x: px, y: py, score: blurred[c], ghostCount: near.length, topCause });
  }

  const ghostCounts = summaries.map((s) => s.ghostCount);
  const lastOuts = summaries.map((s) => s.lastOutS).filter((v): v is number => v !== null);
  let worstSeed = summaries[0]?.seed ?? 0;
  let worstG = -1;
  let worstL = -1;
  for (const s of summaries) {
    const l = s.lastOutS ?? 0;
    if (s.ghostCount > worstG || (s.ghostCount === worstG && l > worstL)) {
      worstG = s.ghostCount;
      worstL = l;
      worstSeed = s.seed;
    }
  }
  return {
    runs: runs.length,
    summaries,
    ghosts,
    density,
    maxDensity,
    chokepoints: picked,
    stats: {
      medianGhosts: median(ghostCounts),
      worstGhosts: Math.max(0, ...ghostCounts),
      medianLastOutS: lastOuts.length ? median(lastOuts) : null,
      worstLastOutS: lastOuts.length ? Math.max(...lastOuts) : null,
      worstSeed,
    },
  };
}
