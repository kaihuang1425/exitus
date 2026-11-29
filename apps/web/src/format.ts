import { CELL_SIZE_M, decodeRuns, type BuildingModel } from '@exitus/model';
import type { Compiled } from '@exitus/sim';

export function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function roomOfFireCell(C: Compiled | null, f: number): string {
  if (!C || f < 0) return 'nowhere yet';
  const r = C.fireRoom[f];
  return r >= 0 ? C.rooms[r].label : 'this spot';
}

export function nearestExitName(C: Compiled, x: number, y: number): string {
  let best = C.exits[0]?.name ?? 'the exit';
  let bd = Infinity;
  for (const e of C.exits) {
    const d = Math.hypot(e.cx - x, e.cy - y);
    if (d < bd) {
      bd = d;
      best = e.name;
    }
  }
  return best;
}

export function roomAt(C: Compiled, x: number, y: number): string | null {
  const cx = Math.floor(x / CELL_SIZE_M);
  const cy = Math.floor(y / CELL_SIZE_M);
  if (cx < 0 || cy < 0 || cx >= C.w || cy >= C.h) return null;
  const r = C.room[cy * C.w + cx];
  return r >= 0 ? C.rooms[r].label : null;
}

/**
 * Names a spot the way a person would: the doorway it sits in when one is within 2.5 m
 * ("Doorway between Ticket Hall and The Crypt"), else where it is in its room
 * ("north-west corner of Ticket Hall"), with the exit when one is close.
 */
export function placeName(C: Compiled, x: number, y: number): string {
  const { w, h } = C;
  const cx = Math.min(w - 1, Math.max(0, Math.floor(x / CELL_SIZE_M)));
  const cy = Math.min(h - 1, Math.max(0, Math.floor(y / CELL_SIZE_M)));
  const here = C.room[cy * w + cx];
  let door = -1;
  let bd = Infinity;
  const R = 10;
  for (let oy = -R; oy <= R; oy++)
    for (let ox = -R; ox <= R; ox++) {
      const xx = cx + ox;
      const yy = cy + oy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
      const d = C.door[yy * w + xx];
      if (d < 0) continue;
      const dist = Math.hypot(ox, oy);
      if (dist < bd) { bd = dist; door = d; }
    }
  if (door >= 0) {
    const rooms = new Set<number>();
    for (let c = 0; c < C.size; c++) {
      if (C.door[c] !== door) continue;
      const dx0 = c % w;
      const dy0 = (c - dx0) / w;
      for (let oy = -2; oy <= 2; oy++)
        for (let ox = -2; ox <= 2; ox++) {
          const xx = dx0 + ox;
          const yy = dy0 + oy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const r = C.room[yy * w + xx];
          if (r >= 0) rooms.add(r);
        }
    }
    const order = [...rooms].sort((a, b) => (a === here ? -1 : b === here ? 1 : a - b));
    const names = order.map((r) => C.rooms[r].label);
    if (names.length >= 2) return `Doorway between ${names[0]} and ${names[1]}`;
    if (names.length === 1) return `Doorway in ${names[0]}`;
  }
  if (here < 0) return 'Open floor';
  const room = C.rooms[here];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of room.cells) {
    const xx = c % w;
    const yy = (c - xx) / w;
    if (xx < minX) minX = xx;
    if (xx > maxX) maxX = xx;
    if (yy < minY) minY = yy;
    if (yy > maxY) maxY = yy;
  }
  const fx = (cx - minX) / Math.max(1, maxX - minX);
  const fy = (cy - minY) / Math.max(1, maxY - minY);
  const ns = fy < 0.33 ? 'north' : fy > 0.67 ? 'south' : '';
  const ew = fx < 0.33 ? 'west' : fx > 0.67 ? 'east' : '';
  const where = ns && ew ? `${ns}-${ew} corner of ` : ns || ew ? `${ns || ew} side of ` : 'middle of ';
  let exit = '';
  for (const e of C.exits) if (Math.hypot(e.cx - x, e.cy - y) < 4) exit = `, by ${e.name}`;
  return `${where[0].toUpperCase()}${where.slice(1)}${room.label}${exit}`;
}

/** Where a door is, by the rooms it joins. */
export function doorPlace(model: BuildingModel, C: Compiled, id: string | undefined): string {
  const d = model.doors.find((x) => x.id === id);
  if (!d) return 'A doorway';
  const cells = decodeRuns(d.cells);
  let sx = 0;
  let sy = 0;
  for (const c of cells) {
    sx += c % model.width;
    sy += Math.floor(c / model.width);
  }
  return placeName(C, (sx / cells.length + 0.5) * CELL_SIZE_M, (sy / cells.length + 0.5) * CELL_SIZE_M);
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
