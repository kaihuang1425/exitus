/**
 * The suggested spot: where the ring stands when a building opens, and the fire that is worked out ahead of the first
 * click. One function decides it for everyone who needs it (the store when a building is put on screen, and the worker
 * that starts that fire while the page is still opening), so the two always mean the same cell.
 *
 * A sample may name its own spot (a hint, in metres); that one is kept as it is. Otherwise it is the most open spot of
 * the largest room, as before, but never one the opening 3D view cannot show: floor that a wall, a door or a piece of
 * furniture stands in front of is passed over for the most open floor of that room the view does show.
 *
 * Pure, and it knows nothing of the window: "the opening view" is every camera the scene may open with (viewer/home.ts),
 * so the spot is the same on a phone, on a desktop and in the worker.
 */
import { CELL_SIZE_M, runsToMask, type BuildingModel } from '@exitus/model';
import { chooseCandidates, type Compiled } from '@exitus/sim';
import { WALL_H } from '../viewer/geo.ts';
import { HOME_BACK, HOME_UP, homeDistance } from '../viewer/home.ts';

type FireGrid = Pick<Compiled, 'fw' | 'fh' | 'fireFlammable' | 'fireRoom'>;

/** A fire can start in this cell of the fire grid: it can burn, and it has a room's open floor in it. */
export const canStartAt = (C: FireGrid, cell: number) => cell >= 0 && cell < C.fw * C.fh && !!C.fireFlammable[cell] && C.fireRoom[cell] >= 0;

/** How tall the scene draws each piece of furniture, in metres (viewer/Fittings.tsx). Anything else is a low box. */
const PROP_H: Record<string, number> = { table: 0.8, desk: 0.8, shelf: 2, piano: 1, counter: 0.95, sofa: 0.9, bed: 0.55, column: WALL_H, planter: 1.4, stairs: 2.4 };
const LOW_PROP_H = 0.8;

/** What stands on the plan, as the scene draws it: for each nav cell, how tall (0 for open floor). */
export interface Standing {
  w: number;
  h: number;
  tall: Float32Array;
}

/**
 * Walls and windows stand to the walls' height, and so do a doorway's leaf and an exit with its sign; furniture stands
 * as tall as its kind.
 */
export function standing(model: BuildingModel, C: Compiled): Standing {
  const tall = new Float32Array(C.size);
  for (let c = 0; c < C.size; c++) if (C.wall[c] || C.door[c] >= 0 || C.exit[c] >= 0) tall[c] = WALL_H;
  for (const p of model.props ?? []) {
    const cells = runsToMask(p.cells, C.size);
    const h = PROP_H[p.kind] ?? LOW_PROP_H;
    for (let c = 0; c < C.size; c++) if (cells[c]) tall[c] = h;
  }
  return { w: C.w, h: C.h, tall };
}

/** Things count a little wider than they are, so a sight line never grazes a corner. */
const CLEAR_M = 0.02;

type Pt = readonly [number, number];

/** A triangle (it may be as thin as a line) and a box overlap: no line separates them (the separating axis test). */
function triangleMeetsBox(t: readonly [Pt, Pt, Pt], x0: number, y0: number, x1: number, y1: number): boolean {
  if (Math.max(t[0][0], t[1][0], t[2][0]) < x0 || Math.min(t[0][0], t[1][0], t[2][0]) > x1) return false;
  if (Math.max(t[0][1], t[1][1], t[2][1]) < y0 || Math.min(t[0][1], t[1][1], t[2][1]) > y1) return false;
  for (let i = 0; i < 3; i++) {
    const a = t[i];
    const b = t[(i + 1) % 3];
    // the edge's normal
    const nx = a[1] - b[1];
    const ny = b[0] - a[0];
    if (nx === 0 && ny === 0) continue;
    const on = (x: number, y: number) => x * nx + y * ny;
    const tri = [on(t[0][0], t[0][1]), on(t[1][0], t[1][1]), on(t[2][0], t[2][1])];
    const box = [on(x0, y0), on(x1, y0), on(x0, y1), on(x1, y1)];
    if (Math.max(...tri) < Math.min(...box) || Math.min(...tri) > Math.max(...box)) return false;
  }
  return true;
}

/**
 * The opening 3D view shows this point of the floor (plan metres): nothing stands between it and the camera.
 * The camera may be anywhere on its line, from the nearest it ever stands (a wide stage) outward (a narrow one). Seen
 * from above, the sight lines to all of those cameras fan out from the point between two directions, and each stays
 * under the top of a thing of some height for a length that grows with that height: a thin triangle for each height.
 * The point shows when nothing stands inside the triangle of its own height.
 */
export function floorSeenFromHome(S: Standing, x: number, y: number): boolean {
  const W = S.w * CELL_SIZE_M;
  const H = S.h * CELL_SIZE_M;
  const at = (cx: number, cy: number) => (cx >= 0 && cy >= 0 && cx < S.w && cy < S.h ? S.tall[cy * S.w + cx] : 0);
  // the point itself is open floor
  if (at(Math.floor(x / CELL_SIZE_M), Math.floor(y / CELL_SIZE_M)) > 0) return false;
  // per metre of height, how far along the plan a sight line runs before it clears that height: towards the farthest
  // camera (straight down the plan) and towards the nearest (leaning to the plan's middle, where the camera looks)
  const d = homeDistance(W, H, Infinity);
  const far: Pt = [0, HOME_BACK / HOME_UP];
  const near: Pt = [-(x - W / 2) / (HOME_UP * d), HOME_BACK / HOME_UP - (y - H / 2) / (HOME_UP * d)];
  const top = WALL_H;
  const xs = [x, x + far[0] * top, x + near[0] * top];
  const ys = [y, y + far[1] * top, y + near[1] * top];
  const cx0 = Math.max(0, Math.floor((Math.min(...xs) - CLEAR_M) / CELL_SIZE_M));
  const cx1 = Math.min(S.w - 1, Math.floor((Math.max(...xs) + CLEAR_M) / CELL_SIZE_M));
  const cy0 = Math.max(0, Math.floor((Math.min(...ys) - CLEAR_M) / CELL_SIZE_M));
  const cy1 = Math.min(S.h - 1, Math.floor((Math.max(...ys) + CLEAR_M) / CELL_SIZE_M));
  for (let cy = cy0; cy <= cy1; cy++)
    for (let cx = cx0; cx <= cx1; cx++) {
      const tall = S.tall[cy * S.w + cx];
      if (!tall) continue;
      const h = Math.min(top, tall);
      const fan: [Pt, Pt, Pt] = [[x, y], [x + far[0] * h, y + far[1] * h], [x + near[0] * h, y + near[1] * h]];
      if (triangleMeetsBox(fan, cx * CELL_SIZE_M - CLEAR_M, cy * CELL_SIZE_M - CLEAR_M, (cx + 1) * CELL_SIZE_M + CLEAR_M, (cy + 1) * CELL_SIZE_M + CLEAR_M)) return false;
    }
  return true;
}

/** A fire cell's middle, in plan metres (the ring's centre). */
export const spotMiddle = (C: Pick<Compiled, 'fw'>, cell: number): [number, number] => [(cell % C.fw) * 0.5 + 0.25, Math.floor(cell / C.fw) * 0.5 + 0.25];

/** The opening 3D view shows the middle of this fire cell, where the ring's centre is. */
export function spotSeenFromHome(S: Standing, C: Pick<Compiled, 'fw'>, cell: number): boolean {
  const [x, y] = spotMiddle(C, cell);
  // the middle of a fire cell is the corner where four nav cells meet: none of them may have something standing on it
  const e = CELL_SIZE_M / 2;
  return floorSeenFromHome(S, x - e, y - e) && floorSeenFromHome(S, x + e, y - e) && floorSeenFromHome(S, x - e, y + e) && floorSeenFromHome(S, x + e, y + e);
}

/** For each of these fire cells: how many cells it is from the nearest cell that is not one of them (1 at the edge). */
function depthWithin(C: Pick<Compiled, 'fw' | 'fh'>, cells: readonly number[]): Map<number, number> {
  const depth = new Map<number, number>();
  const inside = new Set(cells);
  const around = (f: number) => {
    const x = f % C.fw;
    const y = Math.floor(f / C.fw);
    const out: number[] = [];
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const xx = x + ox;
        const yy = y + oy;
        out.push(xx < 0 || yy < 0 || xx >= C.fw || yy >= C.fh ? -1 : yy * C.fw + xx);
      }
    return out;
  };
  const q: number[] = [];
  for (const f of cells)
    if (around(f).some((n) => !inside.has(n))) {
      depth.set(f, 1);
      q.push(f);
    }
  for (let i = 0; i < q.length; i++)
    for (const n of around(q[i]))
      if (inside.has(n) && !depth.has(n)) {
        depth.set(n, depth.get(q[i])! + 1);
        q.push(n);
      }
  return depth;
}

/**
 * The suggested spot, as a cell of the fire grid (-1 only for a plan with no floor a fire can start on).
 * `hint` is a sample's own spot in metres: kept as it is whenever a fire can burn there.
 */
export function suggestedSpot(model: BuildingModel, C: Compiled, hint?: readonly [number, number] | null): number {
  const hinted = hint ? C.navToFire[Math.floor(hint[1] / CELL_SIZE_M) * C.w + Math.floor(hint[0] / CELL_SIZE_M)] : -1;
  if (hinted >= 0 && C.fireFlammable[hinted]) return hinted;
  // the first place the search would try: the most open spot of the largest room
  const first = chooseCandidates(model, 1, C)[0] ?? -1;
  const S = standing(model, C);
  if (first >= 0 && spotSeenFromHome(S, C, first)) return first;
  // the view hides it. Of the floor of that room the view does show, the cell deepest inside it (furthest from the
  // room's edge and from the floor that is hidden), and of those as deep as each other the one in their middle. A room
  // with no such floor hands on to the next: the other rooms, largest first.
  const own = first >= 0 ? C.fireRoom[first] : -1;
  const rooms = C.rooms
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.cells.length > 0)
    .sort((a, b) => Number(b.i === own) - Number(a.i === own) || Number(a.r.isCorridor) - Number(b.r.isCorridor) || b.r.cells.length - a.r.cells.length || a.i - b.i);
  for (const { r, i } of rooms) {
    const shown = [...new Set(r.cells.map((c) => C.navToFire[c]))].filter((f) => C.fireRoom[f] === i && canStartAt(C, f) && spotSeenFromHome(S, C, f)).sort((a, b) => a - b);
    if (!shown.length) continue;
    const deep = depthWithin(C, shown);
    const most = Math.max(...shown.map((f) => deep.get(f)!));
    const best = shown.filter((f) => deep.get(f) === most);
    const mx = best.reduce((s, f) => s + (f % C.fw), 0) / best.length;
    const my = best.reduce((s, f) => s + Math.floor(f / C.fw), 0) / best.length;
    const off = (f: number) => Math.hypot((f % C.fw) - mx, Math.floor(f / C.fw) - my);
    return best.reduce((a, b) => (off(b) < off(a) ? b : a));
  }
  // nothing shows anywhere (a plan of narrow rooms, one behind another): the old spot, or any floor a fire can start on
  if (first >= 0) return first;
  for (let f = 0; f < C.fsize; f++) if (canStartAt(C, f)) return f;
  return -1;
}
