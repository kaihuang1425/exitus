import { CELL_SIZE_M, MAX_CELLS, encodeRuns, maskToRuns, type BuildingModel, type PresetId } from '@exitus/model';

export type P = [number, number]; // pixel coordinates

export interface EditorState {
  imgW: number;
  imgH: number;
  /** 1 = wall, per image pixel (after detection and the user's brush edits). */
  wall: Uint8Array;
  doors: { id: string; a: P; b: P; kind: 'normal' | 'fire'; open: boolean }[];
  exits: { id: string; a: P; b: P; name: string; isMain: boolean }[];
  rooms: { id: string; seed: P; label: string; occupants: number }[];
  scale: { a: P; b: P; meters: number } | null;
}

export type Patch =
  | { kind: 'wall'; idx: Int32Array; before: Uint8Array; value: number }
  | { kind: 'list'; key: 'doors' | 'exits' | 'rooms'; before: unknown[]; after: unknown[] }
  | { kind: 'scale'; before: EditorState['scale']; after: EditorState['scale'] };

export function applyPatch(s: EditorState, p: Patch): EditorState {
  if (p.kind === 'wall') {
    const wall = s.wall.slice();
    for (const i of p.idx) wall[i] = p.value;
    return { ...s, wall };
  }
  if (p.kind === 'list') return { ...s, [p.key]: p.after } as EditorState;
  return { ...s, scale: p.after };
}

export function invertPatch(s: EditorState, p: Patch): EditorState {
  if (p.kind === 'wall') {
    const wall = s.wall.slice();
    p.idx.forEach((i, k) => (wall[i] = p.before[k]));
    return { ...s, wall };
  }
  if (p.kind === 'list') return { ...s, [p.key]: p.before } as EditorState;
  return { ...s, scale: p.before };
}

/** Pixels inside a round brush, and a patch that sets them to value. */
export function brushPatch(s: EditorState, cx: number, cy: number, r: number, value: number): Patch | null {
  const idx: number[] = [];
  const before: number[] = [];
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(s.imgH - 1, Math.ceil(cy + r)); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(s.imgW - 1, Math.ceil(cx + r)); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const i = y * s.imgW + x;
      if (s.wall[i] === value) continue;
      idx.push(i);
      before.push(s.wall[i]);
    }
  if (!idx.length) return null;
  return { kind: 'wall', idx: Int32Array.from(idx), before: Uint8Array.from(before), value };
}

export function metresPerPixel(s: EditorState): number | null {
  if (!s.scale || s.scale.meters <= 0) return null;
  const d = Math.hypot(s.scale.b[0] - s.scale.a[0], s.scale.b[1] - s.scale.a[1]);
  return d > 0 ? s.scale.meters / d : null;
}

export const DENSITY: Record<PresetId, number> = { office: 0.1, 'residential-night': 0.05, attraction: 0.5 }; // people per m²

export interface ValidationError {
  code: 'NO_SCALE' | 'TOO_SMALL' | 'TOO_BIG' | 'NO_EXIT' | 'MAIN_COUNT' | 'UNREACHABLE' | 'EXIT_INSIDE' | 'NO_PEOPLE' | 'ROOM_IN_WALL' | 'SAME_ROOM';
  message: string;
  /** Pixel position to focus, when there is one. */
  at?: P;
  warning?: boolean;
}

export interface RasterResult {
  model: BuildingModel | null;
  errors: ValidationError[];
  /** Nav-grid preview for the editor: 0 floor, 1 wall, 2 door, 3 exit, 4 outside; plus room index per cell. */
  grid?: { w: number; h: number; kind: Uint8Array; room: Int16Array; pxPerCell: number };
}

/** Line cells between two grid points (Bresenham). */
function lineCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [];
  let dx = Math.abs(x1 - x0);
  let dy = -Math.abs(y1 - y0);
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
  dx = 0;
  return out;
}

/** Turns the editor's pixel state into a validated BuildingModel on the 0.25 m navigation grid. */
export function rasterise(s: EditorState, name: string, preset: PresetId): RasterResult {
  const errors: ValidationError[] = [];
  const mpp = metresPerPixel(s);
  if (!mpp) return { model: null, errors: [{ code: 'NO_SCALE', message: 'Set the scale: draw a line along something you know the length of.' }] };
  const pxPerCell = CELL_SIZE_M / mpp;
  const w = Math.ceil(s.imgW / pxPerCell);
  const h = Math.ceil(s.imgH / pxPerCell);
  const longest = Math.max(s.imgW, s.imgH) * mpp;
  if (w > MAX_CELLS || h > MAX_CELLS) return { model: null, errors: [{ code: 'TOO_BIG', message: `At this scale the plan is ${longest.toFixed(0)} m across. EXITUS supports buildings up to 80 m.` }] };
  if (longest < 4) errors.push({ code: 'TOO_SMALL', message: `At this scale the plan is only ${longest.toFixed(1)} m across. Check the scale.`, warning: true });

  const size = w * h;
  const kind = new Uint8Array(size); // 0 floor, 1 wall, 2 door, 3 exit, 4 outside
  // walls: a cell is wall if ≥ 40% of the pixels it covers are wall
  for (let cy = 0; cy < h; cy++) {
    const y0 = Math.floor(cy * pxPerCell);
    const y1 = Math.min(s.imgH, Math.max(y0 + 1, Math.floor((cy + 1) * pxPerCell)));
    for (let cx = 0; cx < w; cx++) {
      const x0 = Math.floor(cx * pxPerCell);
      const x1 = Math.min(s.imgW, Math.max(x0 + 1, Math.floor((cx + 1) * pxPerCell)));
      let n = 0;
      let k = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { n++; k += s.wall[y * s.imgW + x]; }
      if (n === 0 || k / n >= 0.4) kind[cy * w + cx] = 1;
    }
  }
  const toCell = (p: P): [number, number] => [Math.min(w - 1, Math.max(0, Math.floor(p[0] / pxPerCell))), Math.min(h - 1, Math.max(0, Math.floor(p[1] / pxPerCell)))];
  // carve a marked opening: the line's cells plus the wall thickness on either side
  const carve = (a: P, b: P, value: 2 | 3): number[] => {
    const [x0, y0] = toCell(a);
    const [x1, y1] = toCell(b);
    const horizontal = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
    const cells = new Set<number>();
    for (const [x, y] of lineCells(x0, y0, x1, y1)) {
      cells.add(y * w + x);
      for (const dir of [-1, 1]) {
        for (let k = 1; k <= 4; k++) {
          const xx = horizontal ? x : x + dir * k;
          const yy = horizontal ? y + dir * k : y;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h || kind[yy * w + xx] !== 1) break;
          cells.add(yy * w + xx);
        }
      }
    }
    for (const c of cells) kind[c] = value;
    return [...cells];
  };
  const doorCells = s.doors.map((d) => carve(d.a, d.b, 2));
  const exitCells = s.exits.map((e) => carve(e.a, e.b, 3));

  // regions over plain floor
  const region = new Int32Array(size).fill(-1);
  const regions: number[][] = [];
  for (let i = 0; i < size; i++) {
    if (kind[i] !== 0 || region[i] >= 0) continue;
    const id = regions.length;
    const cells = [i];
    region[i] = id;
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k];
      const x = c % w;
      const y = (c - x) / w;
      if (x > 0 && kind[c - 1] === 0 && region[c - 1] < 0) { region[c - 1] = id; cells.push(c - 1); }
      if (x < w - 1 && kind[c + 1] === 0 && region[c + 1] < 0) { region[c + 1] = id; cells.push(c + 1); }
      if (y > 0 && kind[c - w] === 0 && region[c - w] < 0) { region[c - w] = id; cells.push(c - w); }
      if (y < h - 1 && kind[c + w] === 0 && region[c + w] < 0) { region[c + w] = id; cells.push(c + w); }
    }
    regions.push(cells);
  }
  // which regions are seeded rooms
  const seededBy = new Map<number, number>();
  s.rooms.forEach((r, ri) => {
    const [cx, cy] = toCell(r.seed);
    const reg = region[cy * w + cx];
    if (reg < 0) errors.push({ code: 'ROOM_IN_WALL', message: `“${r.label || 'A room'}” is marked on a wall or doorway. Move it onto the floor.`, at: r.seed });
    else if (!seededBy.has(reg)) seededBy.set(reg, ri);
    else {
      const first = s.rooms[seededBy.get(reg)!];
      errors.push({ code: 'SAME_ROOM', message: `“${r.label}” is in the same open space as “${first.label}”. Draw a door across the doorway between them, or remove one.`, at: r.seed, warning: true });
    }
  });
  // regions touching the image edge with no room marked are outside the building
  const outside = new Uint8Array(regions.length);
  regions.forEach((cells, id) => {
    if (seededBy.has(id)) return;
    for (const c of cells) {
      const x = c % w;
      const y = (c - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { outside[id] = 1; break; }
    }
  });
  regions.forEach((cells, id) => { if (outside[id]) for (const c of cells) kind[c] = 4; });

  // exits must open to the outside
  s.exits.forEach((e, i) => {
    const touches = exitCells[i].some((c) => {
      const x = c % w;
      const y = (c - x) / w;
      return x === 0 || y === 0 || x === w - 1 || y === h - 1 || [c - 1, c + 1, c - w, c + w].some((n) => n >= 0 && n < size && kind[n] === 4);
    });
    if (!touches) errors.push({ code: 'EXIT_INSIDE', message: `“${e.name}” doesn’t open to the outside. Exits go on the building’s outer wall.`, at: e.a, warning: true });
  });
  if (s.exits.length === 0) errors.push({ code: 'NO_EXIT', message: 'Mark at least one exit on the outer wall.' });
  else if (s.exits.filter((e) => e.isMain).length !== 1) errors.push({ code: 'MAIN_COUNT', message: 'Mark exactly one exit as the main entrance, the way most people came in.' });

  // reachability from every occupied room to an exit (8-connected, no corner cutting)
  const walk = new Uint8Array(size);
  for (let i = 0; i < size; i++) walk[i] = kind[i] === 0 || kind[i] === 2 || kind[i] === 3 ? 1 : 0;
  const seen = new Uint8Array(size);
  const q: number[] = [];
  for (const cells of exitCells) for (const c of cells) if (!seen[c]) { seen[c] = 1; q.push(c); }
  for (let k = 0; k < q.length; k++) {
    const c = q[k];
    const x = c % w;
    const y = (c - x) / w;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const nx = x + ox;
        const ny = y + oy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (!walk[n] || seen[n]) continue;
        if (ox && oy && (!walk[y * w + nx] || !walk[ny * w + x])) continue;
        seen[n] = 1;
        q.push(n);
      }
  }

  const roomIdx = new Int16Array(size).fill(-1);
  const rooms: BuildingModel['rooms'] = [];
  let totalPeople = 0;
  regions.forEach((cells, id) => {
    if (outside[id]) return;
    const ri = seededBy.get(id);
    const r = ri !== undefined ? s.rooms[ri] : undefined;
    const label = r?.label?.trim() || 'Corridor';
    const occupants = r ? Math.max(0, Math.round(r.occupants)) : 0;
    totalPeople += occupants;
    const index = rooms.length;
    for (const c of cells) roomIdx[c] = index;
    rooms.push({ id: `r${id}`, label, cells: encodeRuns(cells), occupants });
    if (occupants > 0 && !cells.some((c) => seen[c])) errors.push({ code: 'UNREACHABLE', message: `Nobody in “${label}” can reach an exit. Mark the missing door.`, at: r?.seed });
  });
  if (totalPeople === 0) errors.push({ code: 'NO_PEOPLE', message: 'Nobody is inside yet. Click a room to add people.', warning: true });

  const wallMask = new Uint8Array(size);
  for (let i = 0; i < size; i++) wallMask[i] = kind[i] === 1 || kind[i] === 4 ? 1 : 0;
  const grid = { w, h, kind, room: roomIdx, pxPerCell };
  if (errors.some((e) => !e.warning) || totalPeople === 0) return { model: null, errors, grid };
  const model: BuildingModel = {
    version: 1,
    name,
    preset,
    cellSizeM: CELL_SIZE_M,
    width: w,
    height: h,
    walls: maskToRuns(wallMask),
    doors: s.doors.map((d, i) => ({ id: d.id, cells: encodeRuns(doorCells[i]), kind: d.kind, open: d.open })),
    exits: s.exits.map((e, i) => ({ id: e.id, name: e.name, cells: encodeRuns(exitCells[i]), isMain: e.isMain })),
    rooms,
    fictional: false,
  };
  return { model, errors, grid };
}
