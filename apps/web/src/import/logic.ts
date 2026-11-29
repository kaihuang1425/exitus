/**
 * Your plan's rules, as pure functions over the editor's state: the history (patches, plus a re-read and a change of
 * who's inside as one entry each), the door snap and its swing, the checks and their keys, the four figures and the
 * reveal's timing, the scale entry, the samples' known scale, and turning a saved model back into an editable plan.
 * No DOM here, so the contract suite (logic.test.ts) runs them in node.
 */
import { CELL_SIZE_M, decodeRuns, type BuildingModel, type PresetId } from '@exitus/model';
import { DENSITY, applyPatch, invertPatch, rasterise, type AutoDetect, type EditorState, type P, type Patch, type RasterResult, type ValidationError } from '@exitus/imaging';

export type Phase = 'empty' | 'reading' | 'reveal' | 'edit';
export type Tool = 'pan' | 'wall' | 'erase' | 'door' | 'exit' | 'main' | 'room' | 'scale';
export type ListKey = 'rooms' | 'exits' | 'doors';
export interface Line {
  a: P;
  b: P;
}

/* ---------------- the history ---------------- */

/** Everything a re-read replaces: what reads as wall and all it found, the reading settings, the width line. */
export interface ReadSnap {
  S: EditorState;
  threshold: number;
  invert: boolean;
  auto: AutoDetect | null;
  widthLine: Line;
  dark: number;
  /** The drawn wall thickness this read measured, in pixels: doors and exits snap with it. */
  stroke: number;
}
export interface PresetSnap {
  preset: PresetId;
  rooms: EditorState['rooms'];
}
/** One step of Undo: a patch from the reader's own set, a whole re-read, or a change of who's inside. */
export type Entry = Patch | { kind: 'read'; before: ReadSnap; after: ReadSnap } | { kind: 'preset'; before: PresetSnap; after: PresetSnap };

/** The document the history steps through. */
export interface Doc extends ReadSnap {
  preset: PresetId;
}

export const HISTORY_CAP = 100;
export interface History {
  past: Entry[];
  future: Entry[];
}
export const emptyHistory = (): History => ({ past: [], future: [] });

export function applyEntry(doc: Doc, e: Entry, dir: 1 | -1): Doc {
  if (e.kind === 'read') return { ...doc, ...(dir > 0 ? e.after : e.before) };
  if (e.kind === 'preset') {
    const v = dir > 0 ? e.after : e.before;
    return { ...doc, preset: v.preset, S: { ...doc.S, rooms: v.rooms } };
  }
  return { ...doc, S: dir > 0 ? applyPatch(doc.S, e) : invertPatch(doc.S, e) };
}

/** A new change: the oldest falls off past 100, and anything undone can no longer be redone. */
export function record(h: History, e: Entry): History {
  const past = [...h.past, e];
  if (past.length > HISTORY_CAP) past.shift();
  return { past, future: [] };
}

export function stepBack(doc: Doc, h: History): { doc: Doc; h: History; entry: Entry } | null {
  const entry = h.past[h.past.length - 1];
  if (!entry) return null;
  return { doc: applyEntry(doc, entry, -1), h: { past: h.past.slice(0, -1), future: [...h.future, entry] }, entry };
}

export function stepForward(doc: Doc, h: History): { doc: Doc; h: History; entry: Entry } | null {
  const entry = h.future[h.future.length - 1];
  if (!entry) return null;
  return { doc: applyEntry(doc, entry, 1), h: { past: [...h.past, entry], future: h.future.slice(0, -1) }, entry };
}

export const snapRead = (d: Doc): ReadSnap => ({ S: d.S, threshold: d.threshold, invert: d.invert, auto: d.auto, widthLine: d.widthLine, dark: d.dark, stroke: d.stroke });

/** Who's inside: head counts follow the crowd type (a home at night holds fewer people than an event). */
export function rescaleRooms(rooms: EditorState['rooms'], from: PresetId, to: PresetId): EditorState['rooms'] {
  const k = DENSITY[to] / DENSITY[from];
  return rooms.map((r) => ({ ...r, occupants: r.occupants ? Math.max(1, Math.round(r.occupants * k)) : 0 }));
}

/** The change of who's inside, as one entry (Undo puts back the crowd type and every room's head count together). */
export function presetEntry(doc: Doc, to: PresetId): Entry | null {
  if (to === doc.preset) return null;
  return { kind: 'preset', before: { preset: doc.preset, rooms: doc.S.rooms }, after: { preset: to, rooms: rescaleRooms(doc.S.rooms, doc.preset, to) } };
}

/** A re-read previewed while the slider moves becomes one entry when it is let go: from before the first move to now. */
export function readEntry(before: ReadSnap, after: ReadSnap): Entry | null {
  if (before.S === after.S && before.threshold === after.threshold && before.invert === after.invert) return null;
  return { kind: 'read', before, after };
}

/* ---------------- the samples' scale, and the estimate ---------------- */

/** The sample drawings are drawn at 40 px per metre (tools/make-samples.ts). */
export const SAMPLE_PX_PER_M = 40;
/** A drawing scaled down to fit the editor covers `factor` original pixels per working pixel. */
export const samplePxPerM = (factor: number) => SAMPLE_PX_PER_M / Math.max(1, factor);

const sameLine = (s: Line, l: Line, tol = 0.5) =>
  Math.abs(s.a[0] - l.a[0]) < tol && Math.abs(s.a[1] - l.a[1]) < tol && Math.abs(s.b[0] - l.b[0]) < tol && Math.abs(s.b[1] - l.b[1]) < tol;
export { sameLine };

/**
 * The scale is the reader's estimate (shown with "≈") while it is still the one the reader guessed from the doorways or
 * the walls. A sample's known scale, a scale someone typed and a saved plan's scale are not estimates.
 */
export function isEstimate(auto: AutoDetect | null, scale: EditorState['scale']): boolean {
  if (!auto || !scale || auto.scaleFrom === 'given') return false;
  return scale.meters === auto.scale.meters && sameLine(scale, auto.scale);
}

/** The scale a re-read keeps: a known one (sample, typed, saved) carries over; an estimate is estimated again. */
export function knownPxPerM(auto: AutoDetect | null, scale: EditorState['scale']): number | undefined {
  if (!scale || !(scale.meters > 0) || isEstimate(auto, scale)) return undefined;
  const d = Math.hypot(scale.b[0] - scale.a[0], scale.b[1] - scale.a[1]);
  return d > 0 ? d / scale.meters : undefined;
}

/* ---------------- the scale entry ---------------- */

export const FT = 0.3048;
/** A length typed in metres or feet, as metres; any decimal ("39.37", "12,5", ".5"); null for anything else. */
export function parseLength(text: string, unit: 'm' | 'ft'): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const v = Number(t);
  if (!Number.isFinite(v) || v <= 0) return null;
  return unit === 'ft' ? v * FT : v;
}

/* ---------------- figures ---------------- */

/** The building's width in metres, measured along its top edge with the current scale. */
export function widthM(S: EditorState | null, widthLine: Line | null): number | null {
  if (!S || !S.scale || !(S.scale.meters > 0) || !widthLine) return null;
  const len = Math.hypot(S.scale.b[0] - S.scale.a[0], S.scale.b[1] - S.scale.a[1]);
  if (!len) return null;
  return (Math.hypot(widthLine.b[0] - widthLine.a[0], widthLine.b[1] - widthLine.a[1]) * S.scale.meters) / len;
}
export const fmtM = (v: number | null) => (v == null ? '? m' : `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10} m`);
export const wideText = (v: number | null, estimate: boolean) => (v == null ? '? m' : `${estimate ? '≈' : ''}${fmtM(v)}`);

export interface Figures {
  rooms: number;
  doors: number;
  exits: number;
  wide: number | null;
}
/** The four figures: rooms · doorways · exits · ≈ m wide. */
export function figuresOf(S: EditorState, widthLine: Line | null): Figures {
  return { rooms: S.rooms.length, doors: S.doors.length, exits: S.exits.length, wide: widthM(S, widthLine) };
}
export const figureWords = (f: Figures) => ({ rooms: f.rooms === 1 ? 'room' : 'rooms', doors: f.doors === 1 ? 'doorway' : 'doorways', exits: f.exits === 1 ? 'exit' : 'exits' });

/** The reveal: walls sweep, rooms fill one by one, doors pop, exits glow, then the width draws along the top. Seconds. */
export interface Reveal {
  rs: number;
  ds: number;
  dAt: number;
  eAt: number;
  sAt: number;
  end: number;
}
export function revealPlan(nRooms: number, nDoors: number, found: boolean): Reveal {
  const rs = nRooms ? Math.min(0.14, 1.1 / nRooms) : 0;
  const ds = nDoors ? Math.min(0.08, 0.8 / nDoors) : 0;
  const dAt = 0.9 + nRooms * rs;
  const eAt = dAt + nDoors * ds + (nDoors ? 0.25 : 0);
  const sAt = eAt + 0.35;
  return { rs, ds, dAt, eAt, sAt, end: found ? sAt + 0.5 : 1.2 };
}
export const roomAt = (R: Reveal, i: number) => 0.75 + i * R.rs;
export const doorAt = (R: Reveal, i: number) => R.dAt + i * R.ds;

/** The figures as they stand `t` seconds into the reveal: each counts up as its part lands. */
export function revealCounts(R: Reveal, t: number, f: Figures): { rooms: number; doors: number; exits: number; wideK: number } {
  let rooms = 0;
  for (let i = 0; i < f.rooms; i++) if (t >= roomAt(R, i) + 0.05) rooms++;
  let doors = 0;
  for (let i = 0; i < f.doors; i++) if (t >= doorAt(R, i)) doors++;
  const exits = t >= R.eAt ? f.exits : 0;
  const wideK = Math.max(0, Math.min(1, (t - R.sAt) / 0.45));
  return { rooms, doors, exits, wideK };
}

/* ---------------- checks ---------------- */

export interface Check {
  /** The code and the room or exit it names: renaming a room keeps its key (a message-text key would show a false "Fixed"). */
  key: string;
  code: ValidationError['code'];
  message: string;
  warning: boolean;
  /** Stops Run: a blocker, or nobody inside at all. */
  block: boolean;
  at?: P;
}

const samePt = (p?: P, q?: P) => !!p && !!q && p[0] === q[0] && p[1] === q[1];

export function checksOf(raster: RasterResult | null, S: EditorState | null): Check[] {
  if (!raster || !S) return [];
  const owner = (e: ValidationError) => {
    if (!e.at) return '';
    const r = S.rooms.find((x) => samePt(x.seed, e.at));
    if (r) return r.id;
    const x = S.exits.find((y) => samePt(y.a, e.at));
    return x ? x.id : '';
  };
  const seen = new Map<string, number>();
  const out = raster.errors.map((e) => {
    let key = `${e.code}|${owner(e)}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n) key += `#${n}`;
    return { key, code: e.code, message: e.message, warning: !!e.warning, block: !e.warning || (e.code === 'NO_PEOPLE' && !raster.model), at: e.at };
  });
  return out.sort((a, b) => Number(b.block) - Number(a.block));
}
export const blockers = (c: Check[]) => c.filter((x) => x.block);

/** The tool that fixes a check, switched on when the check is clicked. */
export function toolForCheck(code: Check['code']): Tool | 'width' | 'rooms' | null {
  switch (code) {
    case 'UNREACHABLE':
    case 'SAME_ROOM':
      return 'door';
    case 'NO_EXIT':
    case 'EXIT_INSIDE':
      return 'exit';
    case 'MAIN_COUNT':
      return 'main';
    case 'NO_SCALE':
      return 'scale';
    case 'TOO_SMALL':
    case 'TOO_BIG':
      return 'width';
    case 'NO_PEOPLE':
    case 'ROOM_IN_WALL':
      return 'rooms';
    default:
      return null;
  }
}

/* ---------------- drawing doors and exits ---------------- */

type WallGrid = Pick<EditorState, 'imgW' | 'imgH' | 'wall'>;

/**
 * A door or exit drawn near a doorway snaps to it: straightened, centred in the wall, its ends on the wall faces either
 * side of the opening. With no opening there (a doorway drawn shut), it is straightened along the wall it crosses.
 * `stroke` is the drawn wall thickness in pixels.
 */
export function snapLine(S: WallGrid, stroke: number, a: P, b: P): Line {
  const { imgW: W, imgH: H, wall } = S;
  const isWall = (x: number, y: number) => {
    x = Math.round(x);
    y = Math.round(y);
    return x >= 0 && y >= 0 && x < W && y < H && wall[y * W + x] === 1;
  };
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const horiz = Math.abs(dx) >= Math.abs(dy);
  const u: P = horiz ? [1, 0] : [0, 1];
  const n: P = horiz ? [0, 1] : [1, 0];
  const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const len = Math.hypot(dx, dy);
  const maxR = Math.max(len * 0.9, 24);
  const band = Math.max(4, Math.round(stroke * 1.2));
  const hits: { o: number; l: number; r: number }[] = [];
  if (!isWall(mid[0], mid[1]))
    for (let o = -band; o <= band; o++) {
      const cx = mid[0] + n[0] * o;
      const cy = mid[1] + n[1] * o;
      if (isWall(cx, cy)) continue;
      let l = 0;
      let r = 0;
      for (let k = 1; k <= maxR; k++) if (isWall(cx - u[0] * k, cy - u[1] * k)) { l = k; break; }
      for (let k = 1; k <= maxR; k++) if (isWall(cx + u[0] * k, cy + u[1] * k)) { r = k; break; }
      if (l && r) hits.push({ o, l, r });
    }
  const along = (p: P) => (p[0] - mid[0]) * u[0] + (p[1] - mid[1]) * u[1];
  if (hits.length >= 2) {
    // the narrowest rows are the opening between the wall faces (wider rows are the rooms either side)
    const minW = Math.min(...hits.map((h) => h.l + h.r));
    const rows = hits.filter((h) => h.l + h.r <= minW + 2);
    const o = rows.reduce((s, h) => s + h.o, 0) / rows.length;
    const med = (arr: number[]) => arr.sort((x, y) => x - y)[Math.floor(arr.length / 2)];
    const l = med(rows.map((h) => h.l));
    const r = med(rows.map((h) => h.r));
    const c: P = [mid[0] + n[0] * o, mid[1] + n[1] * o];
    const A: P = [Math.round(c[0] - u[0] * (l - 1)), Math.round(c[1] - u[1] * (l - 1))];
    const B: P = [Math.round(c[0] + u[0] * (r - 1)), Math.round(c[1] + u[1] * (r - 1))];
    return along(a) > along(b) ? { a: B, b: A } : { a: A, b: B };
  }
  // no opening here: straighten the line along the wall it crosses
  let o = 0;
  let found = isWall(mid[0], mid[1]);
  for (let k = 1; k <= band * 2 && !found; k++) {
    if (isWall(mid[0] + n[0] * k, mid[1] + n[1] * k)) { o = k; found = true; }
    else if (isWall(mid[0] - n[0] * k, mid[1] - n[1] * k)) { o = -k; found = true; }
  }
  if (found) {
    let lo = o;
    let hi = o;
    while (lo - 1 >= o - band * 3 && isWall(mid[0] + n[0] * (lo - 1), mid[1] + n[1] * (lo - 1))) lo--;
    while (hi + 1 <= o + band * 3 && isWall(mid[0] + n[0] * (hi + 1), mid[1] + n[1] * (hi + 1))) hi++;
    o = (lo + hi) / 2;
  }
  const c: P = [mid[0] + n[0] * o, mid[1] + n[1] * o];
  const ta = along(a);
  const tb = along(b);
  return { a: [Math.round(c[0] + u[0] * ta), Math.round(c[1] + u[1] * ta)], b: [Math.round(c[0] + u[0] * tb), Math.round(c[1] + u[1] * tb)] };
}

export interface Swing {
  hinge: 'a' | 'b';
  /** Which way the leaf turns from the opening, as a sign of the angle (y down). */
  dir: 1 | -1;
}
/**
 * Which way a door swings: the side where the drawing's own arc is. Rays from each end, each way, look for thin dark ink
 * (not wall) about one door-width out; the best-matching quarter wins. With no arc drawn, a quiet default.
 */
export function swingOf(grey: Uint8Array, w: number, h: number, wall: Uint8Array, d: Line): Swing {
  const len = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]);
  let best: Swing & { score: number } = { score: -1, hinge: 'a', dir: -1 };
  for (const hinge of ['a', 'b'] as const)
    for (const dir of [-1, 1] as const) {
      const Hh = hinge === 'a' ? d.a : d.b;
      const O = hinge === 'a' ? d.b : d.a;
      const a0 = Math.atan2(O[1] - Hh[1], O[0] - Hh[0]);
      let score = 0;
      for (let k = 2; k <= 9; k++) {
        const ang = a0 + (dir * (Math.PI / 2) * k) / 11;
        let hit = 0;
        for (let rp = Math.round(len * 0.6); rp <= Math.round(len * 1.15) && !hit; rp++) {
          const x = Math.round(Hh[0] + Math.cos(ang) * rp);
          const y = Math.round(Hh[1] + Math.sin(ang) * rp);
          if (x >= 0 && y >= 0 && x < w && y < h && grey[y * w + x] < 128 && !wall[y * w + x]) hit = 1;
        }
        score += hit;
      }
      if (score > best.score) best = { score, hinge, dir };
    }
  return best.score < 4 ? { hinge: 'a', dir: -1 } : { hinge: best.hinge, dir: best.dir };
}

/* ---------------- files ---------------- */

export const MAX_BYTES = 10 * 1024 * 1024;
export type FileKind = { kind: 'json' } | { kind: 'pdf' } | { kind: 'image' } | { kind: 'error'; message: string };
/** What a dropped or chosen file is, or why it can't be used (said in place, in plain words). */
export function fileKind(f: { name: string; type: string; size: number }): FileKind {
  if (/\.json$/i.test(f.name) || f.type === 'application/json') return { kind: 'json' };
  if (f.size > MAX_BYTES) return { kind: 'error', message: `That file is ${(f.size / 1048576).toFixed(1)} MB. The limit is 10 MB.` };
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return { kind: 'pdf' };
  if (/^image\/(png|jpeg)$/.test(f.type) || /\.(png|jpe?g)$/i.test(f.name)) return { kind: 'image' };
  return { kind: 'error', message: 'Use a PNG, JPEG or PDF floor plan.' };
}
export const nameFromFile = (n: string) => n.replace(/\.[a-z0-9]+$/i, '').slice(0, 40) || 'My building';

/* ---------------- steps and words ---------------- */

export const stepOf = (p: Phase): 1 | 2 | 3 => (p === 'empty' ? 1 : p === 'edit' ? 3 : 2);

/** One line per tool; it leaves once the tool has been used. */
export function hintFor(t: Tool, coarse: boolean): string {
  const tap = coarse ? 'Tap' : 'Click';
  return {
    pan: 'Drag to move the plan',
    wall: 'Drag to add a wall',
    erase: 'Drag over a wall to remove it',
    door: 'Draw across a doorway',
    exit: 'Draw across an opening in the outer wall',
    main: `${tap} the exit most people came in by`,
    room: `${tap} inside a room`,
    scale: 'Draw along something you know the length of',
  }[t];
}

/* ---------------- a saved or exported model, back into an editable plan ---------------- */

/** Pixels per cell when a model (no drawing) is opened in the editor. */
export const MODEL_PX = 8;

/** How far either side of a drawn line the reader takes the wall's thickness into a door or exit, in cells. */
const CARVE_REACH = 4;

/** The cells between two cells, as the reader walks a drawn line (Bresenham, the reader's own walk). */
function lineCells(x0: number, y0: number, x1: number, y1: number): P[] {
  const out: P[] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return out;
}

/**
 * The line a door's or exit's cells were made from. The reader takes the cells along the drawn line plus up to four
 * wall cells either side of each (the wall's thickness), so the cells alone don't say where the line ran: a door at a
 * T-junction is an I shape, taller than it is wide. This finds a line that makes exactly those cells again: one cell
 * per column (or row), each with its run of cells either side, stopping where the reader would have stopped.
 * `solid` says whether a cell beyond a run is still wall when the plan is read again (so the run can't have ended there).
 */
function spineOf(cells: number[], W: number, H: number, solid: (c: number) => boolean): { a: P; b: P; cells: number[]; stops: number[] } | null {
  type Found = { a: P; b: P; cells: number[]; stops: number[]; len: number; cost: number };
  let best: Found | null = null;
  for (const across of [true, false]) {
    // `u` runs along the line, `v` across it
    const at = (u: number, v: number) => (across ? v * W + u : u * W + v);
    const maxV = across ? H : W;
    const span = new Map<number, { lo: number; hi: number; n: number }>();
    for (const c of cells) {
      const x = c % W;
      const y = (c - x) / W;
      const u = across ? x : y;
      const v = across ? y : x;
      const s = span.get(u);
      if (!s) span.set(u, { lo: v, hi: v, n: 1 });
      else { s.lo = Math.min(s.lo, v); s.hi = Math.max(s.hi, v); s.n++; }
    }
    const us = [...span.keys()].sort((p, q) => p - q);
    const u0 = us[0];
    const u1 = us[us.length - 1];
    // every step along the line has its cells in one unbroken run
    if (u1 - u0 + 1 !== us.length || [...span.values()].some((s) => s.hi - s.lo + 1 !== s.n)) continue;
    const first = span.get(u0)!;
    const last = span.get(u1)!;
    for (let va = first.lo; va <= first.hi; va++)
      for (let vb = last.lo; vb <= last.hi; vb++) {
        // the reader calls a line "across" when it is at least as wide as it is tall
        if (across ? Math.abs(vb - va) > u1 - u0 : Math.abs(vb - va) >= u1 - u0) continue;
        const walk = across ? lineCells(u0, va, u1, vb) : lineCells(va, u0, vb, u1);
        let ok = walk.length === us.length;
        let cost = va === vb ? 0 : 1000;
        // a run shorter than the reach ended at something that isn't wall
        const stops: number[] = [];
        for (const p of walk) {
          if (!ok) break;
          const u = across ? p[0] : p[1];
          const v = across ? p[1] : p[0];
          const s = span.get(u)!;
          const down = v - s.lo;
          const up = s.hi - v;
          if (down < 0 || up < 0 || down > CARVE_REACH || up > CARVE_REACH) ok = false;
          if (ok && down < CARVE_REACH && s.lo > 0) stops.push(at(u, s.lo - 1));
          if (ok && up < CARVE_REACH && s.hi < maxV - 1) stops.push(at(u, s.hi + 1));
          cost += Math.abs(up - down);
        }
        if (!ok || stops.some(solid)) continue;
        const f: Found = { a: walk[0], b: walk[walk.length - 1], cells: walk.map((p) => p[1] * W + p[0]), stops, len: walk.length, cost };
        if (!best || f.len > best.len || (f.len === best.len && f.cost < best.cost)) best = f;
      }
  }
  return best;
}

/**
 * A BuildingModel as an editor state that reads back to the same building: walls as blocks, a seed in each room, and
 * each door and exit as the line that makes its cells again. A model keeps the ground outside the building as wall;
 * here it is open ground again where the building needs it to be, so exits still open to the outside.
 */
export function modelToState(m: BuildingModel): { S: EditorState; widthLine: Line } {
  const K = MODEL_PX;
  const W = m.width;
  const H = m.height;
  const size = W * H;
  const wallC = new Uint8Array(size);
  for (const c of decodeRuns(m.walls)) wallC[c] = 1;
  const openings = [...(m.doors ?? []), ...m.exits].map((o) => decodeRuns(o.cells));
  // 1 floor, 2 a door's or exit's cells, 0 wall
  const inside = new Uint8Array(size);
  for (let c = 0; c < size; c++) inside[c] = wallC[c] ? 0 : 1;
  for (const cells of openings) for (const c of cells) inside[c] = 2;
  const near = (c: number, fn: (n: number) => void) => {
    const x = c % W;
    if (x > 0) fn(c - 1);
    if (x < W - 1) fn(c + 1);
    if (c >= W) fn(c - W);
    if (c < size - W) fn(c + W);
  };

  // the ground outside: any wall cell with no floor beside it, reached from the edge of the grid, may have been open
  // ground. They fall into patches; a patch is opened only when the building needs it open (below).
  const patch = new Int32Array(size).fill(-1);
  const patches: { first: number; n: number; open: boolean }[] = [];
  const maybe = (c: number) => {
    if (!wallC[c] || patch[c] >= 0) return false;
    let floor = false;
    near(c, (n) => { if (inside[n] === 1) floor = true; });
    return !floor;
  };
  for (let c = 0; c < size; c++) {
    const x = c % W;
    if ((x > 0 && x < W - 1 && c >= W && c < size - W) || !maybe(c)) continue;
    const id = patches.length;
    const queue = [c];
    patch[c] = id;
    for (let k = 0; k < queue.length; k++)
      near(queue[k], (n) => {
        if (maybe(n)) { patch[n] = id; queue.push(n); }
      });
    patches.push({ first: queue.reduce((p, q) => Math.min(p, q), c), n: queue.length, open: false });
  }
  const openAt = (c: number) => {
    if (patch[c] >= 0) patches[patch[c]].open = true;
  };

  // doors and exits: the line each was made from. Where the reader stopped taking wall, there was open ground.
  const solid = (c: number) => wallC[c] === 1 && patch[c] < 0;
  const spines = openings.map((cells) => spineOf(cells, W, H, solid));
  for (const sp of spines) sp?.stops.forEach(openAt);
  // an exit away from the edge of the grid opens onto the ground beside it
  const nd = (m.doors ?? []).length;
  openings.slice(nd).forEach((cells) => {
    const atEdge = cells.some((c) => c % W === 0 || c % W === W - 1 || c < W || c >= size - W);
    if (!atEdge) for (const c of cells) near(c, openAt);
  });
  // a reader's room ids count every region before the room, open ground too: open as many more patches as they say
  const firsts = m.rooms.map((r) => r.cells[0] ?? -1);
  const want = m.rooms.map((r, j) => {
    const k = /^r(\d+)$/.exec(r.id);
    return k ? Number(k[1]) - j : -1;
  });
  if (want.every((v, j) => v >= 0 && (j === 0 || (v >= want[j - 1] && firsts[j] > firsts[j - 1])))) {
    const more: typeof patches = [];
    let lo = -1;
    let fits = true;
    want.forEach((v, j) => {
      const here = patches.filter((p) => p.first > lo && p.first < firsts[j]);
      const need = v - (j ? want[j - 1] : 0) - here.filter((p) => p.open).length;
      const spare = here.filter((p) => !p.open).sort((p, q) => q.n - p.n);
      if (need < 0 || need > spare.length) fits = false;
      else more.push(...spare.slice(0, need));
      lo = firsts[j];
    });
    if (fits) for (const p of more) p.open = true;
  }

  // walls: the model's, less the open ground; the rest of a door's or exit's cells are wall for the reader to take again
  const wallR = new Uint8Array(size);
  for (let c = 0; c < size; c++) wallR[c] = wallC[c] && !(patch[c] >= 0 && patches[patch[c]].open) ? 1 : 0;
  const lines = openings.map((cells, i): Line => {
    const sp = spines[i];
    if (sp) {
      const on = new Set(sp.cells);
      for (const c of cells) if (!on.has(c)) wallR[c] = 1;
      const end = (p: P, q: P): P => [p[0] * K + (p[0] === q[0] ? K / 2 : p[0] < q[0] ? 0 : K - 1), p[1] * K + (p[1] === q[1] ? K / 2 : p[1] < q[1] ? 0 : K - 1)];
      return sp.cells.length === 1 ? { a: [sp.a[0] * K, sp.a[1] * K + K / 2], b: [sp.a[0] * K + K - 1, sp.a[1] * K + K / 2] } : { a: end(sp.a, sp.b), b: end(sp.b, sp.a) };
    }
    // no line makes these cells: the nearest thing, through the middle of their box (it will not read back the same)
    let x0 = W;
    let y0 = H;
    let x1 = -1;
    let y1 = -1;
    for (const c of cells) {
      const x = c % W;
      const y = (c - x) / W;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    const cx = Math.round(((x0 + x1 + 1) * K) / 2);
    const cy = Math.round(((y0 + y1 + 1) * K) / 2);
    return x1 - x0 >= y1 - y0 ? { a: [x0 * K, cy], b: [(x1 + 1) * K - 1, cy] } : { a: [cx, y0 * K], b: [cx, (y1 + 1) * K - 1] };
  });

  const w = W * K;
  const h = H * K;
  const wall = new Uint8Array(w * h);
  for (let c = 0; c < size; c++) {
    if (!wallR[c]) continue;
    const cx = c % W;
    const cy = (c - cx) / W;
    for (let y = cy * K; y < cy * K + K; y++) wall.fill(1, y * w + cx * K, y * w + cx * K + K);
  }

  // how far each floor cell is from the nearest wall or opening, to seat each room's seed (and its name) in the open
  const dist = new Uint16Array(size);
  for (let c = 0; c < size; c++) {
    if (inside[c] !== 1) continue;
    const x = c % W;
    dist[c] = Math.min(x > 0 ? dist[c - 1] : 0, c >= W ? dist[c - W] : 0) + 1;
  }
  for (let c = size - 1; c >= 0; c--) {
    if (inside[c] !== 1) continue;
    const x = c % W;
    dist[c] = Math.min(dist[c], (x < W - 1 ? dist[c + 1] : 0) + 1, (c < size - W ? dist[c + W] : 0) + 1);
  }
  let n = 0;
  const id = (p: string) => `${p}m${(n++).toString(36)}`;
  const rooms: EditorState['rooms'] = [];
  for (const r of m.rooms) {
    const cells = decodeRuns(r.cells);
    let seat = cells[0];
    let edge = false;
    let sx = 0;
    let sy = 0;
    for (const c of cells) {
      const x = c % W;
      const y = (c - x) / W;
      sx += x;
      sy += y;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge = true;
    }
    sx /= cells.length || 1;
    sy /= cells.length || 1;
    const off = (c: number) => Math.abs((c % W) - sx) + Math.abs(Math.floor(c / W) - sy);
    for (const c of cells) if (dist[c] > dist[seat] || (dist[c] === dist[seat] && off(c) < off(seat))) seat = c;
    // floor nobody marked is a corridor to the reader; it needs a seed only where it would otherwise read as outside
    if (seat === undefined || (r.label === 'Corridor' && !r.occupants && !edge)) continue;
    rooms.push({ id: r.id || id('r'), seed: [(seat % W) * K + K / 2, Math.floor(seat / W) * K + K / 2], label: r.label, occupants: r.occupants });
  }
  const doors = (m.doors ?? []).map((d, i) => ({ id: d.id || id('d'), ...lines[i], kind: d.kind === 'fire' ? ('fire' as const) : ('normal' as const), open: d.open !== false }));
  const exits = m.exits.map((e, i) => ({ id: e.id || id('e'), ...lines[nd + i], name: e.name, isMain: !!e.isMain }));

  // the building's width along its top edge: everything that can't have been open ground
  let bx0 = W;
  let bx1 = -1;
  let by0 = 0;
  for (let c = 0; c < size; c++) {
    if (patch[c] >= 0) continue;
    if (bx1 < 0) by0 = Math.floor(c / W);
    bx0 = Math.min(bx0, c % W);
    bx1 = Math.max(bx1, c % W);
  }
  const top: Line = bx1 < 0 ? { a: [0, 0], b: [w, 0] } : { a: [bx0 * K, by0 * K], b: [(bx1 + 1) * K, by0 * K] };
  // the scale is that same line: a whole number of cells, so every cell reads back as exactly MODEL_PX pixels
  const meters = ((top.b[0] - top.a[0]) / K) * CELL_SIZE_M;
  return { S: { imgW: w, imgH: h, wall, doors, exits, rooms, scale: { a: [...top.a], b: [...top.b], meters } }, widthLine: top };
}

const sameRuns = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The same building to the simulator and to the editor: grid, walls, doors, exits, rooms, names and head counts. */
export function sameBuilding(a: BuildingModel, b: BuildingModel): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.preset === b.preset &&
    a.fictional === b.fictional &&
    sameRuns(a.walls, b.walls) &&
    a.doors.length === b.doors.length &&
    a.doors.every((d, i) => d.id === b.doors[i].id && d.kind === b.doors[i].kind && d.open === b.doors[i].open && sameRuns(d.cells, b.doors[i].cells)) &&
    a.exits.length === b.exits.length &&
    a.exits.every((e, i) => e.id === b.exits[i].id && e.name === b.exits[i].name && e.isMain === b.exits[i].isMain && sameRuns(e.cells, b.exits[i].cells)) &&
    a.rooms.length === b.rooms.length &&
    a.rooms.every((r, i) => r.label === b.rooms[i].label && r.occupants === b.rooms[i].occupants && sameRuns(r.cells, b.rooms[i].cells))
  );
}

/**
 * A saved or exported model, opened for editing: only when the editor hands the very same building back. A model with
 * furniture or windows (the editor draws neither), or one whose doors no drawn line could make, is not offered for
 * editing: reading it back would quietly change it.
 */
export function reopen(m: BuildingModel): { S: EditorState; widthLine: Line } | null {
  if (m.props?.length || m.windows?.length) return null;
  const st = modelToState(m);
  const back = rasterise(st.S, m.name, m.preset).model;
  return back && sameBuilding(back, m) ? st : null;
}
