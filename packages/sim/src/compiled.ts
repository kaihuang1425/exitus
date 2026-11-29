import { CELL_SIZE_M, decodeRuns, runsToMask, type BuildingModel } from '@exitus/model';

export interface CompiledExit {
  id: string;
  name: string;
  isMain: boolean;
  cells: number[];
  cx: number; // metres
  cy: number;
  widthM: number;
}

export interface CompiledRoom {
  id: string;
  label: string;
  cells: number[];
  occupants: number;
  isCorridor: boolean;
}

/** Grids derived once from a BuildingModel. Nav grid 0.25 m, fire grid 0.5 m (2 × 2 nav cells). */
export interface Compiled {
  w: number;
  h: number;
  size: number;
  wall: Uint8Array;
  door: Int16Array; // door index or -1
  exit: Int16Array; // exit index or -1
  room: Int16Array; // room index or -1
  doorOpen: boolean[];
  doorKind: ('normal' | 'fire')[];
  doorIds: string[];
  exits: CompiledExit[];
  rooms: CompiledRoom[];
  fw: number;
  fh: number;
  fsize: number;
  navToFire: Int32Array;
  fireFlammable: Uint8Array;
  fireRoom: Int16Array;
  fireExit: Uint8Array;
  /** Open nav-cell pairs (0..2) across the fire cell's right / down edge. */
  edgeRightOpen: Uint8Array;
  edgeDownOpen: Uint8Array;
  /** Door index whose cells lie on the edge, or -1. */
  edgeRightDoor: Int16Array;
  edgeDownDoor: Int16Array;
}

/** Circulation spaces: lower fuel, no default occupants, sampled separately by the poltergeist. "Hall of Mirrors" is a room. */
const CORRIDOR_RE = new RegExp('\\b(corridor|hallway|stairs?|landing)\\b', 'i');

export function compile(model: BuildingModel): Compiled {
  const { width: w, height: h } = model;
  const size = w * h;
  const wall = runsToMask(model.walls, size);
  const door = new Int16Array(size).fill(-1);
  const exit = new Int16Array(size).fill(-1);
  const room = new Int16Array(size).fill(-1);
  model.doors.forEach((d, i) => {
    for (const c of decodeRuns(d.cells)) {
      door[c] = i;
      wall[c] = 0;
    }
  });
  const exits: CompiledExit[] = model.exits.map((e, i) => {
    const cells = decodeRuns(e.cells);
    let sx = 0;
    let sy = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of cells) {
      exit[c] = i;
      wall[c] = 0;
      const x = c % w;
      const y = (c - x) / w;
      sx += x;
      sy += y;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const n = Math.max(1, cells.length);
    const span = Math.max(maxX - minX, maxY - minY) + 1;
    return {
      id: e.id,
      name: e.name,
      isMain: e.isMain,
      cells,
      cx: (sx / n + 0.5) * CELL_SIZE_M,
      cy: (sy / n + 0.5) * CELL_SIZE_M,
      widthM: Math.max(CELL_SIZE_M, span * CELL_SIZE_M),
    };
  });
  const rooms: CompiledRoom[] = model.rooms.map((r, i) => {
    const cells = decodeRuns(r.cells).filter((c) => !wall[c]);
    for (const c of cells) room[c] = i;
    return { id: r.id, label: r.label, cells, occupants: r.occupants, isCorridor: CORRIDOR_RE.test(r.label) };
  });

  const fw = Math.ceil(w / 2);
  const fh = Math.ceil(h / 2);
  const fsize = fw * fh;
  const navToFire = new Int32Array(size);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) navToFire[y * w + x] = (y >> 1) * fw + (x >> 1);

  const fireFlammable = new Uint8Array(fsize);
  const fireRoom = new Int16Array(fsize).fill(-1);
  const fireExit = new Uint8Array(fsize);
  for (let c = 0; c < size; c++) {
    if (wall[c]) continue;
    const f = navToFire[c];
    fireFlammable[f] = 1;
    if (exit[c] >= 0) fireExit[f] = 1;
    if (room[c] >= 0 && fireRoom[f] < 0) fireRoom[f] = room[c];
  }

  const navOpen = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !wall[y * w + x];
  const navDoor = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? door[y * w + x] : -1);
  const edgeRightOpen = new Uint8Array(fsize);
  const edgeDownOpen = new Uint8Array(fsize);
  const edgeRightDoor = new Int16Array(fsize).fill(-1);
  const edgeDownDoor = new Int16Array(fsize).fill(-1);
  for (let fy = 0; fy < fh; fy++) {
    for (let fx = 0; fx < fw; fx++) {
      const f = fy * fw + fx;
      if (fx + 1 < fw) {
        let open = 0;
        for (let k = 0; k < 2; k++) {
          const ay = 2 * fy + k;
          const ax = 2 * fx + 1;
          if (navOpen(ax, ay) && navOpen(ax + 1, ay)) {
            open++;
            const d = navDoor(ax, ay) >= 0 ? navDoor(ax, ay) : navDoor(ax + 1, ay);
            if (d >= 0) edgeRightDoor[f] = d;
          }
        }
        edgeRightOpen[f] = open;
      }
      if (fy + 1 < fh) {
        let open = 0;
        for (let k = 0; k < 2; k++) {
          const ax = 2 * fx + k;
          const ay = 2 * fy + 1;
          if (navOpen(ax, ay) && navOpen(ax, ay + 1)) {
            open++;
            const d = navDoor(ax, ay) >= 0 ? navDoor(ax, ay) : navDoor(ax, ay + 1);
            if (d >= 0) edgeDownDoor[f] = d;
          }
        }
        edgeDownOpen[f] = open;
      }
    }
  }

  return {
    w, h, size, wall, door, exit, room,
    doorOpen: model.doors.map((d) => d.open),
    doorKind: model.doors.map((d) => d.kind),
    doorIds: model.doors.map((d) => d.id),
    exits, rooms, fw, fh, fsize, navToFire,
    fireFlammable, fireRoom, fireExit,
    edgeRightOpen, edgeDownOpen, edgeRightDoor, edgeDownDoor,
  };
}

/** Fire-grid cell containing the nav cell at metres (x, y). */
export function fireCellAt(c: Compiled, xM: number, yM: number): number {
  const x = Math.min(c.w - 1, Math.max(0, Math.floor(xM / CELL_SIZE_M)));
  const y = Math.min(c.h - 1, Math.max(0, Math.floor(yM / CELL_SIZE_M)));
  return c.navToFire[y * c.w + x];
}
