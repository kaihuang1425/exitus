/**
 * Auto-detect: turns any floor plan's wall mask into a filled-in editor state (rooms, doors,
 * exits and a scale), so a plan can be simulated without marking anything by hand.
 * Spec: .kiro/specs/universal-import. Everything here is plain typed arrays; no DOM.
 *
 * How it reads a plan:
 *  1. Footprint: close the walls with a large radius and fill the holes. The biggest blob is the
 *     building; walls outside it (title blocks, legends, north arrows, a page frame) are dropped.
 *  2. Exits: openings in the outer wall, i.e. floor pixels inside the footprint that touch outside.
 *  3. Rooms: close the walls again with the smallest radius that splits the floor into the most
 *     rooms. That radius seals doorways but not corridors.
 *  4. Doors: the thin bands that closing added inside a wall, with a different room on each side.
 *  5. Scale: the median doorway is taken as 0.9 m (a standard door); with no doorways, the wall
 *     thickness is taken as 0.2 m. The result is shown as a dimension along the building so the
 *     person can check it against the drawing.
 */
import type { PresetId } from '@exitus/model';
import { close } from './morph.ts';
import { DENSITY, type EditorState, type P } from './importer.ts';

export const DOOR_WIDTH_M = 0.9;
export const WALL_THICKNESS_M = 0.2;
/** A typical room (homes ~12 m², classrooms ~50 m²), used only to choose between two scale readings that disagree. */
export const TYPICAL_ROOM_M2 = 20;
const MAX_SIDE_M = 78;
const MIN_SIDE_M = 6;

export interface AutoDetect {
  /** Walls with stray marks outside the building removed. */
  wall: Uint8Array;
  doors: EditorState['doors'];
  exits: EditorState['exits'];
  rooms: EditorState['rooms'];
  scale: NonNullable<EditorState['scale']>;
  scaleFrom: 'given' | 'doors' | 'walls';
  pxPerM: number;
  /** Corridors found (left unseeded: the importer names unmarked floor "Corridor"). */
  corridors: number;
}

interface Comp {
  area: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pixels: number[];
}

/** Connected components of mask === value (4- or 8-connected). Labels are -1 elsewhere. */
export function components(mask: Uint8Array, w: number, h: number, value = 1, eight = false): { label: Int32Array; comps: Comp[] } {
  const label = new Int32Array(w * h).fill(-1);
  const comps: Comp[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== value || label[i] >= 0) continue;
    const id = comps.length;
    const c: Comp = { area: 0, x0: w, y0: h, x1: -1, y1: -1, pixels: [] };
    label[i] = id;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      c.area++;
      c.pixels.push(p);
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          if ((!ox && !oy) || (!eight && ox && oy)) continue;
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          if (mask[n] === value && label[n] < 0) {
            label[n] = id;
            stack.push(n);
          }
        }
    }
    comps.push(c);
  }
  return { label, comps };
}

/** 1 where the pixel is enclosed by the mask (not reachable from the border through 0s). */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h).fill(1);
  const q: number[] = [];
  const push = (i: number) => {
    if (out[i] && !mask[i]) {
      out[i] = 0;
      q.push(i);
    }
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let k = 0; k < q.length; k++) {
    const p = q[k];
    const x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < w * (h - 1)) push(p + w);
  }
  return out;
}

/** Chamfer (3-4) distance to the nearest pixel outside the mask, in units of 1/3 pixel. */
function distanceInside(mask: Uint8Array, w: number, h: number): Uint16Array {
  const d = new Uint16Array(w * h);
  const BIG = 60000;
  for (let i = 0; i < d.length; i++) d[i] = mask[i] ? BIG : 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 3);
      else v = Math.min(v, 3);
      if (y > 0) {
        v = Math.min(v, d[i - w] + 3);
        if (x > 0) v = Math.min(v, d[i - w - 1] + 4);
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4);
      } else v = Math.min(v, 3);
      d[i] = v;
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
      else v = Math.min(v, 3);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 3);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4);
        if (x > 0) v = Math.min(v, d[i + w - 1] + 4);
      } else v = Math.min(v, 3);
      d[i] = v;
    }
  return d;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

let uid = 0;
const nextId = (p: string) => `${p}${(uid++).toString(36)}`;

/**
 * Reads rooms, doors, exits and scale from a wall mask (1 = wall) of size W×H pixels.
 * strokeFull is the drawn wall thickness in pixels (from detectWalls). Returns null when no
 * building outline can be found.
 */
export function autoDetect(
  wallFull: Uint8Array,
  W: number,
  H: number,
  strokeFull: number,
  preset: PresetId,
  opts: { pxPerM?: number; /** the ink before thin lines were removed, to tell windows from doorways */ raw?: Uint8Array; debug?: (name: string, mask: Uint8Array, w: number, h: number) => void } = {},
): AutoDetect | null {
  // work at a resolution where walls are about four pixels thick
  const k = Math.max(1, Math.floor(strokeFull / 4));
  const t = Math.max(2, Math.round(strokeFull / k));
  const sw = Math.ceil(W / k);
  const sh = Math.ceil(H / k);
  const Rf = 8 * t;
  const pad = 2 * Rf + 2;
  const w = sw + 2 * pad;
  const h = sh + 2 * pad;
  const toFull = (x: number, y: number): P => [Math.round((x - pad) * k + k / 2), Math.round((y - pad) * k + k / 2)];

  const m = new Uint8Array(w * h);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    const sy = Math.floor(y / k) + pad;
    for (let x = 0; x < W; x++) if (wallFull[row + x]) m[sy * w + Math.floor(x / k) + pad] = 1;
  }

  // a sheet frame would swallow the page. A frame is a closed rectangle spanning the sheet, with
  // clear paper between it and the drawing inside. A building drawn edge to edge is not one: its
  // outline is broken by exits and its inner walls touch it.
  {
    const { comps } = components(m, w, h, 1, true);
    for (const c of comps) {
      const bw = c.x1 - c.x0 + 1;
      const bh = c.y1 - c.y0 + 1;
      if (bw < sw * 0.85 || bh < sh * 0.85) continue;
      const band = 3 * t;
      const top = new Uint8Array(bw);
      const bottom = new Uint8Array(bw);
      const left = new Uint8Array(bh);
      const right = new Uint8Array(bh);
      for (const p of c.pixels) {
        const x = p % w;
        const y = (p - x) / w;
        if (y - c.y0 <= band) top[x - c.x0] = 1;
        if (c.y1 - y <= band) bottom[x - c.x0] = 1;
        if (x - c.x0 <= band) left[y - c.y0] = 1;
        if (c.x1 - x <= band) right[y - c.y0] = 1;
      }
      const cover = (a: Uint8Array) => a.reduce((n, v) => n + v, 0) / a.length;
      if (Math.min(cover(top), cover(bottom), cover(left), cover(right)) < 0.95) continue;
      let inside = 0;
      let ix0 = w;
      let iy0 = h;
      let ix1 = 0;
      let iy1 = 0;
      for (const o of comps) {
        if (o === c || o.x0 <= c.x0 || o.x1 >= c.x1 || o.y0 <= c.y0 || o.y1 >= c.y1) continue;
        inside += o.area;
        ix0 = Math.min(ix0, o.x0);
        iy0 = Math.min(iy0, o.y0);
        ix1 = Math.max(ix1, o.x1);
        iy1 = Math.max(iy1, o.y1);
      }
      const clear = 2 * t; // the frame's own thickness plus some paper
      const separate = ix0 - c.x0 > clear && c.x1 - ix1 > clear && iy0 - c.y0 > clear && c.y1 - iy1 > clear;
      if (inside > c.area * 0.2 && separate) for (const p of c.pixels) m[p] = 0;
    }
  }

  // keep the building's own walls. Openings split walls into pieces (a corridor open at both ends
  // splits a building in two), so grow a cluster from the largest piece: wall pieces join across
  // a gap up to a wide corridor (20 wall-thicknesses, about 4 m), small marks only when they touch.
  // Lettering, legends and north arrows outside the building are dropped.
  {
    const { comps } = components(m, w, h, 1, true);
    if (!comps.length) return null;
    // a wall piece is longer than any lettering: at least 8 wall-thicknesses (about 1.6 m)
    const long = (c: Comp) => Math.max(c.x1 - c.x0 + 1, c.y1 - c.y0 + 1) >= 8 * t;
    const gap = (a: Comp, b: Comp) => Math.max(0, a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);
    let main = 0;
    comps.forEach((c, i) => { if (c.area > comps[main].area) main = i; });
    const inCluster = new Uint8Array(comps.length);
    inCluster[main] = 1;
    const queue = [main];
    for (let qi = 0; qi < queue.length; qi++) {
      const a = comps[queue[qi]];
      comps.forEach((b, j) => {
        if (inCluster[j]) return;
        const reach = long(a) && long(b) ? 20 * t : 2 * t;
        if (gap(a, b) <= reach) {
          inCluster[j] = 1;
          queue.push(j);
        }
      });
    }
    let bx0 = w;
    let by0 = h;
    let bx1 = 0;
    let by1 = 0;
    comps.forEach((c, i) => {
      if (!inCluster[i]) return;
      bx0 = Math.min(bx0, c.x0);
      by0 = Math.min(by0, c.y0);
      bx1 = Math.max(bx1, c.x1);
      by1 = Math.max(by1, c.y1);
    });
    comps.forEach((c, i) => {
      const inside = c.x0 >= bx0 && c.x1 <= bx1 && c.y0 >= by0 && c.y1 <= by1;
      if (!inCluster[i] && !inside) for (const p of c.pixels) m[p] = 0;
    });
  }

  // 1. footprint: the walls closed and filled; the biggest blob is the building. A wide opening
  // (a corridor open at both ends) can let the fill leak, so close harder until the outline stops
  // growing, and keep the gentlest closing that already has it all.
  let F = new Uint8Array(w * h);
  let fb: Comp | null = null;
  {
    const tries = [Rf, Math.round(1.5 * Rf), 2 * Rf].map((R) => {
      const filled = fillHoles(close(m, w, h, Math.min(R, pad - 2)), w, h);
      const fcs = components(filled, w, h, 1, false).comps;
      return fcs.length ? fcs.reduce((a, c) => (c.area > a.area ? c : a)) : null;
    });
    const fullest = tries[tries.length - 1];
    if (!fullest) return null;
    fb = tries.find((c) => c && c.area >= fullest.area * 0.97) ?? fullest;
    for (const p of fb.pixels) F[p] = 1;
  }
  if (!fb) return null;
  for (let i = 0; i < m.length; i++) if (!F[i]) m[i] = 0;
  opts.debug?.('footprint', F, w, h);
  opts.debug?.('walls', m, w, h);

  // 2. exits: floor inside the footprint that touches outside
  const seed = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!F[i] || m[i]) continue;
      if (!F[i - 1] || !F[i + 1] || !F[i - w] || !F[i + w]) seed[i] = 1;
    }
  const gaps = components(seed, w, h, 1, true).comps.filter((c) => Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1 >= 1.5 * t);
  // a window is a gap with glazing lines drawn across it; a door's gap is empty (its swing is in the room)
  const glazed = (c: Comp) => {
    const raw = opts.raw;
    if (!raw) return false;
    const horizontal = c.x1 - c.x0 >= c.y1 - c.y0;
    const inward = horizontal ? ((c.y0 + c.y1) / 2 < (fbBox.y0 + fbBox.y1) / 2 ? 1 : -1) : (c.x0 + c.x1) / 2 < (fbBox.x0 + fbBox.x1) / 2 ? 1 : -1;
    const along0 = ((horizontal ? c.x0 : c.y0) - pad) * k;
    const along1 = ((horizontal ? c.x1 : c.y1) + 1 - pad) * k;
    const edge = ((horizontal ? c.y0 : c.x0) - pad) * k + (inward > 0 ? 0 : k - 1);
    const depth = t * k;
    let lines = 0;
    let total = 0;
    for (let a = Math.max(0, along0 + k); a < Math.min(horizontal ? W : H, along1 - k); a++) {
      total++;
      for (let d = 0; d < depth; d++) {
        const q = edge + inward * d;
        const x = horizontal ? a : q;
        const y = horizontal ? q : a;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        if (raw[y * W + x]) { lines++; break; }
      }
    }
    return total > 0 && lines / total > 0.6;
  };
  const fbBox = fb;
  const doorways = gaps.filter((c) => !glazed(c));
  // if every gap looks glazed, the drawing style fooled the check; keep them all for the person to sort out
  const exitComps = doorways.length ? doorways : gaps;

  // 3. rooms: the smallest closing radius that gives the most rooms
  const Amin = (5 * t) ** 2;
  const free = new Uint8Array(w * h);
  let chosen: { R: number; closed: Uint8Array; regions: { label: Int32Array; comps: Comp[] }; count: number } = { R: 0, closed: m, regions: { label: new Int32Array(0), comps: [] }, count: -1 };
  const step = Math.max(1, Math.round(t / 2));
  for (let R = Math.max(1, Math.ceil(0.8 * t)); R <= 7 * t; R += step) {
    const c = close(m, w, h, R);
    for (let i = 0; i < free.length; i++) free[i] = F[i] && !c[i] ? 1 : 0;
    const regions = components(free, w, h, 1, false);
    const count = regions.comps.filter((r) => r.area >= Amin).length;
    if (count > chosen.count) chosen = { R, closed: c, regions, count };
  }
  const { closed, regions } = chosen;
  const roomOf = new Int32Array(w * h).fill(-1);
  const big = regions.comps.map((r) => r.area >= Amin);
  for (let i = 0; i < roomOf.length; i++) {
    const r = regions.label[i];
    if (r >= 0 && big[r]) roomOf[i] = r;
  }

  // 4. doors: thin bands closing added inside the footprint, joining two rooms
  const added = new Uint8Array(w * h);
  for (let i = 0; i < added.length; i++) added[i] = closed[i] && !m[i] && F[i] ? 1 : 0;
  type Opening = { a: [number, number]; b: [number, number]; len: number; between: [number, number] };
  const doorOpenings: Opening[] = [];
  for (const c of components(added, w, h, 1, true).comps) {
    const bw = c.x1 - c.x0 + 1;
    const bh = c.y1 - c.y0 + 1;
    if (Math.min(bw, bh) > 2.5 * t + 2 || Math.max(bw, bh) < 1.2 * t) continue;
    const sides = new Set<number>();
    let touchesOutside = false;
    for (const p of c.pixels) {
      for (const n of [p - 1, p + 1, p - w, p + w]) {
        if (!F[n]) touchesOutside = true;
        if (roomOf[n] >= 0) sides.add(roomOf[n]);
      }
    }
    if (touchesOutside || sides.size < 2) continue;
    const horizontal = bw >= bh;
    const ext = t / 2;
    const [r1, r2] = [...sides];
    doorOpenings.push(
      horizontal
        ? { a: [c.x0 - ext, (c.y0 + c.y1) / 2], b: [c.x1 + 1 + ext, (c.y0 + c.y1) / 2], len: bw, between: [r1, r2] }
        : { a: [(c.x0 + c.x1) / 2, c.y0 - ext], b: [(c.x0 + c.x1) / 2, c.y1 + 1 + ext], len: bh, between: [r1, r2] },
    );
  }
  const exitOpenings = exitComps.map((c) => {
    const bw = c.x1 - c.x0 + 1;
    const bh = c.y1 - c.y0 + 1;
    const ext = t / 2;
    const horizontal = bw >= bh;
    return {
      c,
      len: Math.max(bw, bh),
      a: (horizontal ? [c.x0 - ext, (c.y0 + c.y1) / 2] : [(c.x0 + c.x1) / 2, c.y0 - ext]) as [number, number],
      b: (horizontal ? [c.x1 + 1 + ext, (c.y0 + c.y1) / 2] : [(c.x0 + c.x1) / 2, c.y1 + 1 + ext]) as [number, number],
      mx: (c.x0 + c.x1) / 2,
      my: (c.y0 + c.y1) / 2,
    };
  });

  // 5. scale
  let pxPerM: number;
  let scaleFrom: AutoDetect['scaleFrom'];
  if (opts.pxPerM) {
    pxPerM = opts.pxPerM;
    scaleFrom = 'given';
  } else if (doorOpenings.length >= 2 || doorOpenings.length + exitOpenings.length >= 1) {
    const widths = (doorOpenings.length >= 2 ? doorOpenings.map((d) => d.len) : [...doorOpenings, ...exitOpenings].map((d) => d.len)).map((l) => l * k);
    pxPerM = median(widths) / DOOR_WIDTH_M;
    scaleFrom = 'doors';
    // doorways aren't always 0.9 m (a maze's lanes, double doors everywhere). When the doorways and
    // the wall thickness disagree by more than half, trust whichever gives rooms a typical size.
    const byWalls = strokeFull / WALL_THICKNESS_M;
    const ratio = Math.max(pxPerM, byWalls) / Math.min(pxPerM, byWalls);
    const roomAreas = regions.comps.filter((r, i) => big[i]).map((r) => r.area * k * k);
    if (ratio > 1.5 && roomAreas.length) {
      const typical = median(roomAreas);
      const miss = (ppm: number) => Math.abs(Math.log(typical / (ppm * ppm) / TYPICAL_ROOM_M2));
      if (miss(byWalls) < miss(pxPerM)) {
        pxPerM = byWalls;
        scaleFrom = 'walls';
      }
    }
  } else {
    pxPerM = strokeFull / WALL_THICKNESS_M;
    scaleFrom = 'walls';
  }
  const sidePx = Math.max(fb.x1 - fb.x0 + 1, fb.y1 - fb.y0 + 1) * k;
  if (sidePx / pxPerM > MAX_SIDE_M) pxPerM = sidePx / MAX_SIDE_M;
  if (sidePx / pxPerM < MIN_SIDE_M) pxPerM = sidePx / MIN_SIDE_M;
  const m2PerSmallPx = (k / pxPerM) ** 2;

  // rooms: a seed at the point farthest from any wall; long thin spaces are corridors
  const roomMask = new Uint8Array(w * h);
  for (let i = 0; i < roomMask.length; i++) roomMask[i] = roomOf[i] >= 0 ? 1 : 0;
  const dist = distanceInside(roomMask, w, h);
  type Found = { id: number; seed: [number, number]; areaM2: number; corridor: boolean };
  // how many openings each room touches: corridors join several
  const degree = new Map<number, number>();
  for (const d of doorOpenings) for (const r of d.between) degree.set(r, (degree.get(r) ?? 0) + 1);
  for (const e of exitOpenings) {
    const touched = new Set<number>();
    for (const p of e.c.pixels) for (const n of [p - 1, p + 1, p - w, p + w, p - 2 * w, p + 2 * w, p - 2, p + 2]) if (n >= 0 && n < roomOf.length && roomOf[n] >= 0) touched.add(roomOf[n]);
    for (const r of touched) degree.set(r, (degree.get(r) ?? 0) + 1);
  }
  const found: Found[] = [];
  regions.comps.forEach((r, id) => {
    if (!big[id]) return;
    let bestP = r.pixels[0];
    for (const p of r.pixels) if (dist[p] > dist[bestP]) bestP = p;
    const halfWidthPx = (dist[bestP] / 3) * k;
    const widthM = (2 * halfWidthPx) / pxPerM;
    const areaM2 = r.area * m2PerSmallPx;
    const aspect = areaM2 / Math.max(0.01, widthM * widthM);
    found.push({ id, seed: [bestP % w, Math.floor(bestP / w)], areaM2, corridor: aspect >= 2.5 && widthM <= 2.6 && (degree.get(id) ?? 0) >= 2 });
  });
  const named = found.filter((f) => !f.corridor).sort((a, b) => {
    const band = 6 * t;
    const ay = Math.floor(a.seed[1] / band);
    const by = Math.floor(b.seed[1] / band);
    return ay !== by ? ay - by : a.seed[0] - b.seed[0];
  });
  const areas = named.map((f) => f.areaM2);
  const largest = named.reduce<Found | null>((acc, f) => (!acc || f.areaM2 > acc.areaM2 ? f : acc), null);
  const hall = largest && named.length > 2 && largest.areaM2 >= 40 && largest.areaM2 >= 1.8 * median(areas) ? largest : null;
  let n = 0;
  const rooms: EditorState['rooms'] = named.map((f) => ({
    id: nextId('r'),
    seed: toFull(f.seed[0], f.seed[1]),
    label: f === hall ? 'Hall' : `Room ${++n}`,
    occupants: f.areaM2 >= 4 ? Math.max(1, Math.round(f.areaM2 * DENSITY[preset])) : 0,
  }));

  // exits: named by the side of the building they face; the widest is the main entrance
  const cx = (fb.x0 + fb.x1) / 2;
  const cy = (fb.y0 + fb.y1) / 2;
  const hw = (fb.x1 - fb.x0) / 2;
  const hh = (fb.y1 - fb.y0) / 2;
  let main = -1;
  exitOpenings.forEach((e, i) => {
    const m0 = main >= 0 ? exitOpenings[main] : null;
    if (!m0 || e.len > m0.len * 1.05 || (Math.abs(e.len - m0.len) <= m0.len * 0.05 && e.my > m0.my)) main = i;
  });
  const used = new Map<string, number>();
  const exits: EditorState['exits'] = exitOpenings.map((e, i) => {
    const dx = (e.mx - cx) / Math.max(1, hw);
    const dy = (e.my - cy) / Math.max(1, hh);
    let name = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'East exit' : 'West exit') : dy > 0 ? 'South exit' : 'North exit';
    if (i === main) name = 'Main entrance';
    const seen = used.get(name) ?? 0;
    used.set(name, seen + 1);
    return { id: nextId('e'), a: toFull(...e.a), b: toFull(...e.b), name: seen ? `${name} ${seen + 1}` : name, isMain: i === main };
  });
  const doors: EditorState['doors'] = doorOpenings.map((d) => ({ id: nextId('d'), a: toFull(...d.a), b: toFull(...d.b), kind: 'normal', open: true }));

  // the scale, shown as the building's width along its top edge
  const yTop = fb.y0;
  const a = toFull(fb.x0, yTop);
  const b = toFull(fb.x1 + 1, yTop);
  a[1] = b[1] = Math.max(0, a[1] - Math.round(strokeFull));
  const meters = Math.round((Math.hypot(b[0] - a[0], b[1] - a[1]) / pxPerM) * 10) / 10;

  // walls with everything outside the building removed
  const wall = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const sy = Math.floor(y / k) + pad;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (wallFull[i] && F[sy * w + Math.floor(x / k) + pad]) wall[i] = 1;
    }
  }

  return {
    wall,
    doors,
    exits,
    rooms,
    scale: { a, b, meters },
    scaleFrom,
    pxPerM: Math.hypot(b[0] - a[0], b[1] - a[1]) / meters,
    corridors: found.length - named.length,
  };
}
