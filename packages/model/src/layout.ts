import { CELL_SIZE_M, type BuildingModel, type PresetId, type PropKind } from './building.ts';
import { encodeRuns, maskToRuns } from './runs.ts';

/**
 * A tiny layout language for drawing buildings in metres with axis-aligned segments.
 * Used for the sample plans and for generated test buildings.
 */
export type Pt = [number, number];

export interface Layout {
  name: string;
  preset: PresetId;
  widthM: number;
  heightM: number;
  fictional: boolean;
  /** Add walls around the whole building (default true). */
  outline?: boolean;
  walls: { a: Pt; b: Pt }[];
  doors: { a: Pt; b: Pt; kind?: 'normal' | 'fire'; open?: boolean }[];
  exits: { a: Pt; b: Pt; name: string; isMain: boolean }[];
  labels: { x: number; y: number; label: string; occupants: number }[];
  /** Glazed stretches of wall (they stay walls). */
  windows?: { a: Pt; b: Pt }[];
  /** Furniture as rectangles in metres; solid to the simulation. */
  props?: { kind: PropKind; x0: number; y0: number; x1: number; y1: number }[];
}

export function layoutSize(l: Layout) {
  return { width: Math.round(l.widthM / CELL_SIZE_M), height: Math.round(l.heightM / CELL_SIZE_M) };
}

/** Cells covered by an axis-aligned segment, one cell thick. */
export function segmentCells(a: Pt, b: Pt, width: number, height: number): number[] {
  const col = (x: number) => Math.min(width - 1, Math.max(0, Math.floor(x / CELL_SIZE_M + 1e-9)));
  const row = (y: number) => Math.min(height - 1, Math.max(0, Math.floor(y / CELL_SIZE_M + 1e-9)));
  const out: number[] = [];
  if (Math.abs(a[1] - b[1]) < 1e-9) {
    const r = row(a[1]);
    const c1 = col(Math.min(a[0], b[0]));
    // the end point is exclusive unless it is the building edge, so 0..W covers every column
    const c2 = Math.max(c1, Math.min(width - 1, Math.ceil(Math.max(a[0], b[0]) / CELL_SIZE_M - 1e-9) - 1));
    for (let c = c1; c <= c2; c++) out.push(r * width + c);
  } else if (Math.abs(a[0] - b[0]) < 1e-9) {
    const c = col(a[0]);
    const r1 = row(Math.min(a[1], b[1]));
    const r2 = Math.max(r1, Math.min(height - 1, Math.ceil(Math.max(a[1], b[1]) / CELL_SIZE_M - 1e-9) - 1));
    for (let r = r1; r <= r2; r++) out.push(r * width + c);
  } else {
    throw new Error(`segment ${a} → ${b} is not axis-aligned`);
  }
  return out;
}

export function buildFromLayout(l: Layout): BuildingModel {
  const { width, height } = layoutSize(l);
  const size = width * height;
  const wall = new Uint8Array(size);
  const W = l.widthM;
  const H = l.heightM;
  const segs = [...l.walls];
  if (l.outline !== false) {
    segs.push({ a: [0, 0], b: [W, 0] }, { a: [0, H - CELL_SIZE_M], b: [W, H - CELL_SIZE_M] });
    segs.push({ a: [0, 0], b: [0, H] }, { a: [W - CELL_SIZE_M, 0], b: [W - CELL_SIZE_M, H] });
  }
  for (const s of segs) for (const c of segmentCells(s.a, s.b, width, height)) wall[c] = 1;
  const windowCells = new Uint8Array(size);
  for (const wnd of l.windows ?? []) for (const c of segmentCells(wnd.a, wnd.b, width, height)) if (wall[c]) windowCells[c] = 1;
  // furniture: solid cells, recorded so the viewer can draw them as furniture, not walls
  const props = (l.props ?? []).map((p) => {
    const cells: number[] = [];
    const c0 = Math.max(0, Math.floor(p.x0 / CELL_SIZE_M));
    const c1 = Math.min(width, Math.ceil(p.x1 / CELL_SIZE_M));
    const r0 = Math.max(0, Math.floor(p.y0 / CELL_SIZE_M));
    const r1 = Math.min(height, Math.ceil(p.y1 / CELL_SIZE_M));
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) { wall[r * width + c] = 1; cells.push(r * width + c); }
    return { kind: p.kind, cells: encodeRuns(cells) };
  });

  const special = new Uint8Array(size); // 1 door, 2 exit
  const doors = l.doors.map((d, i) => {
    const cells = segmentCells(d.a, d.b, width, height);
    for (const c of cells) {
      wall[c] = 0;
      special[c] = 1;
    }
    return { id: `d${i}`, cells: encodeRuns(cells), kind: d.kind ?? 'normal', open: d.open ?? true };
  });
  const exits = l.exits.map((e, i) => {
    const cells = segmentCells(e.a, e.b, width, height);
    for (const c of cells) {
      wall[c] = 0;
      special[c] = 2;
    }
    return { id: `e${i}`, name: e.name, cells: encodeRuns(cells), isMain: e.isMain };
  });

  // Regions: 4-connected flood fill over plain floor (not wall, door or exit).
  const region = new Int32Array(size).fill(-1);
  const regions: number[][] = [];
  const stack: number[] = [];
  for (let i = 0; i < size; i++) {
    if (wall[i] || special[i] || region[i] >= 0) continue;
    const id = regions.length;
    const cells: number[] = [];
    region[i] = id;
    stack.push(i);
    while (stack.length) {
      const c = stack.pop()!;
      cells.push(c);
      const x = c % width;
      const y = (c - x) / width;
      const nb = [x > 0 ? c - 1 : -1, x < width - 1 ? c + 1 : -1, y > 0 ? c - width : -1, y < height - 1 ? c + width : -1];
      for (const n of nb) {
        if (n >= 0 && !wall[n] && !special[n] && region[n] < 0) {
          region[n] = id;
          stack.push(n);
        }
      }
    }
    regions.push(cells);
  }

  const labelFor = new Map<number, { label: string; occupants: number }>();
  for (const lb of l.labels) {
    const c = Math.min(width - 1, Math.floor(lb.x / CELL_SIZE_M)) + Math.min(height - 1, Math.floor(lb.y / CELL_SIZE_M)) * width;
    const r = region[c];
    if (r >= 0 && !labelFor.has(r)) labelFor.set(r, { label: lb.label, occupants: lb.occupants });
  }
  const rooms = regions.map((cells, i) => {
    const lb = labelFor.get(i);
    return { id: `r${i}`, label: lb?.label ?? 'Corridor', cells: encodeRuns(cells), occupants: lb?.occupants ?? 0 };
  });

  return {
    version: 1,
    name: l.name,
    preset: l.preset,
    cellSizeM: CELL_SIZE_M,
    width,
    height,
    walls: maskToRuns(wall),
    doors,
    exits,
    rooms,
    ...(l.windows?.length ? { windows: maskToRuns(windowCells) } : {}),
    ...(props.length ? { props } : {}),
    fictional: l.fictional,
  };
}
