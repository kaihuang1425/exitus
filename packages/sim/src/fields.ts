/**
 * Distance fields on the navigation grid: Dijkstra with integer costs 10 (orthogonal) and
 * 14 (diagonal), implemented as Dial's algorithm (circular bucket queue, O(1) per operation).
 */
export const INF = 0x3fffffff;
export const COST_ORTHO = 10;
export const COST_DIAG = 14;
const NB = COST_DIAG + 1; // bucket count: every queued distance lies in [D, D + 14]

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

export class FieldSolver {
  private w: number;
  private h: number;
  private entryCell: Int32Array;
  private entryNext: Int32Array;
  private head = new Int32Array(NB);

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    // each cell can be queued at most once per incoming neighbour (8), plus sources
    this.entryCell = new Int32Array(w * h * 9 + 16);
    this.entryNext = new Int32Array(w * h * 9 + 16);
  }

  /** Fills `out` with distances from `sources` over cells where walk[c] = 1. */
  solve(walk: Uint8Array, sources: readonly number[], out: Int32Array): void {
    const { w, h, entryCell, entryNext, head } = this;
    out.fill(INF);
    head.fill(-1);
    let entries = 0;
    let live = 0;
    for (const s of sources) {
      if (!walk[s] || out[s] === 0) continue;
      out[s] = 0;
      entryCell[entries] = s;
      entryNext[entries] = head[0];
      head[0] = entries++;
      live++;
    }
    for (let D = 0; live > 0; D++) {
      const b = D % NB;
      while (head[b] !== -1) {
        const e = head[b];
        head[b] = entryNext[e];
        live--;
        const c = entryCell[e];
        if (out[c] !== D) continue; // stale entry
        const x = c % w;
        const y = (c - x) / w;
        for (let k = 0; k < 8; k++) {
          const nx = x + DX[k];
          const ny = y + DY[k];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nc = ny * w + nx;
          if (!walk[nc]) continue;
          let cost = COST_ORTHO;
          if (k >= 4) {
            // no corner cutting: both orthogonal neighbours must be walkable
            if (!walk[y * w + nx] || !walk[ny * w + x]) continue;
            cost = COST_DIAG;
          }
          const nd = D + cost;
          if (nd < out[nc]) {
            out[nc] = nd;
            const nb = nd % NB;
            entryCell[entries] = nc;
            entryNext[entries] = head[nb];
            head[nb] = entries++;
            live++;
          }
        }
      }
    }
  }
}

/** Neighbour of `c` with the lowest field value (respecting corner cutting), or -1 at a minimum. */
export function bestNeighbor(field: Int32Array, walk: Uint8Array, w: number, h: number, c: number): number {
  const x = c % w;
  const y = (c - x) / w;
  let best = -1;
  let bestD = field[c];
  for (let k = 0; k < 8; k++) {
    const nx = x + DX[k];
    const ny = y + DY[k];
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
    const nc = ny * w + nx;
    if (!walk[nc]) continue;
    if (k >= 4 && (!walk[y * w + nx] || !walk[ny * w + x])) continue;
    if (field[nc] < bestD) {
      bestD = field[nc];
      best = nc;
    }
  }
  return best;
}

/** Plain BFS reachability from sources (used by tests and the validator). */
export function reachable(walk: Uint8Array, w: number, h: number, sources: readonly number[]): Uint8Array {
  const seen = new Uint8Array(w * h);
  const q: number[] = [];
  for (const s of sources) if (walk[s] && !seen[s]) { seen[s] = 1; q.push(s); }
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    const x = c % w;
    const y = (c - x) / w;
    for (let k = 0; k < 8; k++) {
      const nx = x + DX[k];
      const ny = y + DY[k];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const nc = ny * w + nx;
      if (!walk[nc] || seen[nc]) continue;
      if (k >= 4 && (!walk[y * w + nx] || !walk[ny * w + x])) continue;
      seen[nc] = 1;
      q.push(nc);
    }
  }
  return seen;
}
