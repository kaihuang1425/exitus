import { CELL_SIZE_M, type BuildingModel, type PresetId, type RunOverrides, type Ward } from '@exitus/model';
import { compile, type Compiled } from './compiled.ts';
import { runToEnd } from './simulation.ts';

export const SALT_BUDGET = 10;
export const SALT_COST: Record<Ward['kind'], number> = { fireDoor: 3, exitSign: 1, extinguisher: 2 };
export const EXTINGUISHER_DELAY_S = 90;
export const SEARCH_SEEDS = [1, 2, 3] as const;
export const MAX_CANDIDATES = 24;

export function wardCost(wards: readonly Ward[]): number {
  return wards.reduce((s, w) => s + SALT_COST[w.kind], 0);
}

export interface WardError {
  index: number;
  message: string;
}

function cellAt(model: BuildingModel, x: number, y: number): number {
  const cx = Math.floor(x / CELL_SIZE_M);
  const cy = Math.floor(y / CELL_SIZE_M);
  if (cx < 0 || cy < 0 || cx >= model.width || cy >= model.height) return -1;
  return cy * model.width + cx;
}

export function validateWards(model: BuildingModel, wards: readonly Ward[], C: Compiled = compile(model)): WardError[] {
  const errors: WardError[] = [];
  let spent = 0;
  const seenDoors = new Set<string>();
  const seenRooms = new Set<string>();
  wards.forEach((w, index) => {
    spent += SALT_COST[w.kind];
    if (spent > SALT_BUDGET) errors.push({ index, message: `Out of salt: wards may cost at most ${SALT_BUDGET}.` });
    if (w.kind === 'fireDoor') {
      const d = model.doors.find((dd) => dd.id === w.ref);
      if (!d) errors.push({ index, message: 'Fire doors go on an existing doorway.' });
      else if (d.kind === 'fire') errors.push({ index, message: 'That doorway already has a fire door.' });
      else if (seenDoors.has(d.id)) errors.push({ index, message: 'That doorway is already warded.' });
      if (w.ref) seenDoors.add(w.ref);
    } else if (w.kind === 'extinguisher') {
      const r = model.rooms.find((rr) => rr.id === w.ref);
      if (!r) errors.push({ index, message: 'Extinguishers go inside a room.' });
      else if (seenRooms.has(r.id)) errors.push({ index, message: 'That room already has an extinguisher.' });
      if (w.ref) seenRooms.add(w.ref);
    } else {
      const c = w.x === undefined || w.y === undefined ? -1 : cellAt(model, w.x, w.y);
      if (c < 0 || C.wall[c] || C.room[c] < 0) errors.push({ index, message: 'Exit signs go on open floor inside a room or corridor.' });
    }
  });
  return errors;
}

/** Wards become model edits (fire doors) and run overrides (sign zones, extinguishers). */
export function applyWards(model: BuildingModel, wards: readonly Ward[], C: Compiled = compile(model)): { model: BuildingModel; overrides: RunOverrides } {
  if (wards.length === 0) return { model, overrides: {} };
  const doorIds = new Set(wards.filter((w) => w.kind === 'fireDoor').map((w) => w.ref));
  const m: BuildingModel = {
    ...model,
    doors: model.doors.map((d) => (doorIds.has(d.id) ? { ...d, kind: 'fire' as const, open: false } : d)),
  };
  const sign = new Set<number>();
  for (const w of wards) {
    if (w.kind !== 'exitSign' || w.x === undefined || w.y === undefined) continue;
    const c = cellAt(model, w.x, w.y);
    if (c < 0) continue;
    const r = C.room[c];
    if (r < 0) continue;
    for (const cell of C.rooms[r].cells) sign.add(cell);
  }
  const overrides: RunOverrides = {};
  if (sign.size) overrides.signZoneCells = [...sign].sort((a, b) => a - b);
  const ext = wards.filter((w) => w.kind === 'extinguisher' && w.ref).map((w) => ({ roomId: w.ref!, delayS: EXTINGUISHER_DELAY_S }));
  if (ext.length) overrides.extinguishedRooms = ext;
  return { model: m, overrides };
}

/**
 * Up to 24 ignition candidates on the fire grid: the most interior point of each room
 * (largest rooms first), then corridor points spread by farthest-point sampling.
 */
export function chooseCandidates(model: BuildingModel, max = MAX_CANDIDATES, C: Compiled = compile(model)): number[] {
  const { w, h, size } = C;
  // distance (in cells, Chebyshev) to the nearest cell outside the cell's own room
  const dist = new Int32Array(size).fill(-1);
  const q: number[] = [];
  for (let c = 0; c < size; c++) {
    const r = C.room[c];
    if (r < 0) continue;
    const x = c % w;
    const y = (c - x) / w;
    let edge = false;
    for (let oy = -1; oy <= 1 && !edge; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const xx = x + ox;
        const yy = y + oy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || C.room[yy * w + xx] !== r) { edge = true; break; }
      }
    if (edge) { dist[c] = 0; q.push(c); }
  }
  for (let i = 0; i < q.length; i++) {
    const c = q[i];
    const x = c % w;
    const y = (c - x) / w;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const xx = x + ox;
        const yy = y + oy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const n = yy * w + xx;
        if (dist[n] >= 0 || C.room[n] !== C.room[c]) continue;
        dist[n] = dist[c] + 1;
        q.push(n);
      }
  }
  const out: number[] = [];
  const used = new Set<number>();
  const roomOrder = C.rooms
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !r.isCorridor && r.cells.length > 0)
    .sort((a, b) => b.r.cells.length - a.r.cells.length || a.i - b.i);
  for (const { r } of roomOrder) {
    if (out.length >= max) break;
    let best = r.cells[0];
    for (const c of r.cells) if (dist[c] > dist[best] || (dist[c] === dist[best] && c < best)) best = c;
    const f = C.navToFire[best];
    if (!used.has(f) && C.fireFlammable[f]) { used.add(f); out.push(f); }
  }
  // then spread the rest over corridors first, and over big rooms if there are slots left, by farthest-point sampling
  const corridor: number[] = [];
  const roomCells: number[] = [];
  for (let f = 0; f < C.fsize; f++) {
    const r = C.fireRoom[f];
    if (r < 0 || !C.fireFlammable[f] || used.has(f)) continue;
    (C.rooms[r].isCorridor ? corridor : roomCells).push(f);
  }
  if (corridor.length === 0) corridor.push(...roomCells);
  const fx = (f: number) => f % C.fw;
  const fy = (f: number) => Math.floor(f / C.fw);
  const minD = new Float64Array(corridor.length).fill(Infinity);
  const updateMin = (from: number) => {
    for (let k = 0; k < corridor.length; k++) {
      const d = Math.hypot(fx(corridor[k]) - fx(from), fy(corridor[k]) - fy(from));
      if (d < minD[k]) minD[k] = d;
    }
  };
  for (const f of out) updateMin(f);
  while (out.length < max && corridor.length) {
    let bestK = -1;
    let bestV = -1;
    for (let k = 0; k < corridor.length; k++) {
      if (used.has(corridor[k])) continue;
      const v = minD[k] === Infinity ? 1e9 - corridor[k] : minD[k];
      if (v > bestV) { bestV = v; bestK = k; }
    }
    if (bestK < 0 || (bestV < 4 && out.length > 0)) break; // stop when points would be closer than 2 m
    const f = corridor[bestK];
    used.add(f);
    out.push(f);
    updateMin(f);
  }
  return out;
}

export interface CandidateScore {
  cell: number;
  meanGhosts: number;
  meanLastOutS: number;
  worstSeed: number;
  worstSeedGhosts: number;
}

export function scoreCandidate(model: BuildingModel, preset: PresetId, overrides: RunOverrides, cell: number, seeds: readonly number[] = SEARCH_SEEDS, C?: Compiled): CandidateScore {
  const compiled = C ?? compile(model);
  let g = 0;
  let l = 0;
  let worstSeed = seeds[0];
  let worstSeedGhosts = -1;
  for (const seed of seeds) {
    const r = runToEnd(model, { ignitionCell: cell, preset, seed, overrides }, { compiled });
    g += r.ghosts.length;
    l += r.lastOutS ?? r.durationS;
    if (r.ghosts.length > worstSeedGhosts) { worstSeedGhosts = r.ghosts.length; worstSeed = seed; }
  }
  return { cell, meanGhosts: g / seeds.length, meanLastOutS: l / seeds.length, worstSeed, worstSeedGhosts };
}

export function rankScores(scores: CandidateScore[]): CandidateScore[] {
  return [...scores].sort((a, b) => b.meanGhosts - a.meanGhosts || b.meanLastOutS - a.meanLastOutS || a.cell - b.cell);
}

/** Synchronous search (tests and single worker). The web app spreads candidates over a worker pool. */
export function searchWorst(model: BuildingModel, preset: PresetId, overrides: RunOverrides = {}, seeds: readonly number[] = SEARCH_SEEDS): CandidateScore[] {
  const C = compile(model);
  return rankScores(chooseCandidates(model, MAX_CANDIDATES, C).map((c) => scoreCandidate(model, preset, overrides, c, seeds, C)));
}

// ---------- share links ----------
export interface ShareState {
  planId: string;
  wards: Ward[];
  simVersion: string;
  score?: number;
}

const b64urlEncode = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64urlDecode = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

export function encodeShare(s: ShareState): string {
  const cm = (v: number | undefined) => (v === undefined ? null : Math.round(v * 100) / 100 || 0); // centimetres, no -0
  const compact = s.wards.slice(0, 20).map((w) => [w.kind, w.ref ?? null, cm(w.x), cm(w.y)]);
  const params = new URLSearchParams({ w: b64urlEncode(JSON.stringify(compact)), v: s.simVersion });
  if (s.score !== undefined) params.set('s', String(s.score));
  return `#/haunt/${encodeURIComponent(s.planId)}?${params.toString()}`;
}

export function decodeShare(hash: string): ShareState | null {
  const m = /^#\/haunt\/([^?]+)\?(.*)$/.exec(hash);
  if (!m) return null;
  try {
    const params = new URLSearchParams(m[2]);
    const raw = JSON.parse(b64urlDecode(params.get('w') ?? '')) as unknown;
    if (!Array.isArray(raw)) return null;
    const wards: Ward[] = [];
    for (const item of raw.slice(0, 20)) {
      if (!Array.isArray(item)) return null;
      const [kind, ref, x, y] = item as [unknown, unknown, unknown, unknown];
      if (kind !== 'fireDoor' && kind !== 'exitSign' && kind !== 'extinguisher') return null;
      const w: Ward = { kind };
      if (typeof ref === 'string') w.ref = ref;
      if (typeof x === 'number') w.x = x;
      if (typeof y === 'number') w.y = y;
      wards.push(w);
    }
    const sRaw = params.get('s');
    const out: ShareState = { planId: decodeURIComponent(m[1]), wards, simVersion: params.get('v') ?? '' };
    if (sRaw !== null && sRaw !== '' && Number.isFinite(Number(sRaw))) out.score = Number(sRaw);
    return out;
  } catch {
    return null;
  }
}
