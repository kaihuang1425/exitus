/**
 * Draws a Layout the way an architect's plan looks, so auto-detect can be tested on drawings
 * whose true rooms, doors, exits and scale are known: thick walls, thin door swings, windows
 * as glazed gaps in the outer wall, text in the rooms, and optionally a page frame and title block.
 */
import { CELL_SIZE_M, buildFromLayout, layoutSize, runsToMask, type Layout } from '@exitus/model';

export interface DrawingOptions {
  pxPerM: number;
  /** Blank paper around the building, in pixels. */
  margin: number;
  /** A heavy frame round the sheet and a title block, like a printed drawing. */
  frame?: boolean;
  /** Glazed window gaps in the outer wall. */
  windows?: boolean;
  /** Room names as thin text strokes. */
  text?: boolean;
}

export function drawLayout(layout: Layout, o: DrawingOptions): { grey: Uint8Array; w: number; h: number; ox: number; oy: number } {
  const model = buildFromLayout(layout);
  const { width, height } = layoutSize(layout);
  const cellPx = o.pxPerM * CELL_SIZE_M;
  // a sheet frame sits on the paper's edge, never over the building
  if (o.frame) o = { ...o, margin: Math.max(o.margin, Math.round(2 * Math.max(3, cellPx)) + 12) };
  const ox = o.margin;
  const oy = o.margin + (o.frame ? Math.round(o.pxPerM * 1.2) : 0);
  const w = Math.ceil(width * cellPx + 2 * o.margin);
  const h = Math.ceil(height * cellPx + 2 * o.margin + (o.frame ? Math.round(o.pxPerM * 3) : 0));
  const img = new Uint8Array(w * h).fill(250);
  const rect = (x0: number, y0: number, x1: number, y1: number, v: number) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x1)); x++) img[y * w + x] = Math.min(img[y * w + x], v);
  };
  const dot = (x: number, y: number, v = 60) => rect(x, y, x + 1.5, y + 1.5, v);

  const wall = runsToMask(model.walls, width * height);
  for (let c = 0; c < width * height; c++) {
    if (!wall[c]) continue;
    const cx = c % width;
    const cy = (c - cx) / width;
    rect(ox + cx * cellPx, oy + cy * cellPx, ox + (cx + 1) * cellPx, oy + (cy + 1) * cellPx, 25);
  }
  // door swings: a leaf and a quarter arc from the hinge, inside the room
  for (const d of layout.doors) {
    const len = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) * o.pxPerM;
    const horizontal = d.a[1] === d.b[1];
    const hx = ox + d.a[0] * o.pxPerM + (horizontal ? 0 : cellPx / 2);
    const hy = oy + d.a[1] * o.pxPerM + (horizontal ? cellPx / 2 : 0);
    for (let k = 0; k <= 240; k++) {
      const a = (k / 240) * (Math.PI / 2);
      if (horizontal) dot(hx + Math.cos(a) * len, hy - Math.sin(a) * len);
      else dot(hx - Math.sin(a) * len, hy + Math.cos(a) * len);
    }
    for (let k = 0; k <= 120; k++) {
      if (horizontal) dot(hx, hy - (k / 120) * len);
      else dot(hx - (k / 120) * len, hy);
    }
  }
  // windows: a 1.2 m gap in the outer wall of a room, with two glazing lines across it
  if (o.windows) {
    for (const lb of layout.labels) {
      const top = lb.y < layout.heightM / 2;
      const wy = top ? 0 : layout.heightM - CELL_SIZE_M;
      const x0 = Math.round((lb.x - 0.6) / CELL_SIZE_M) * CELL_SIZE_M;
      const x1 = x0 + 1.2;
      const blocked = [...layout.doors, ...layout.exits].some((e) => Math.abs(e.a[1] - wy) < 0.3 && e.a[0] < x1 + 0.5 && Math.max(e.a[0], e.b[0]) > x0 - 0.5);
      if (blocked || x0 < 0.5 || x1 > layout.widthM - 0.5) continue;
      const px0 = ox + x0 * o.pxPerM;
      const px1 = ox + x1 * o.pxPerM;
      const py0 = oy + wy * o.pxPerM;
      rect(px0, py0, px1, py0 + cellPx, 255);
      for (const f of [0.3, 0.7]) rect(px0, py0 + cellPx * f - 0.5, px1, py0 + cellPx * f + 0.5, 70);
    }
  }
  // room names as thin strokes
  if (o.text) {
    for (const lb of layout.labels) {
      const cx = ox + lb.x * o.pxPerM;
      const cy = oy + lb.y * o.pxPerM;
      for (let i = 0; i < 5; i++) {
        const x = cx - 18 + i * 8;
        rect(x, cy - 5, x + 1, cy + 5, 60);
        rect(x, cy - 5, x + 5, cy - 4, 60);
      }
    }
  }
  if (o.frame) {
    const f = Math.max(3, Math.round(cellPx));
    rect(4, 4, w - 4, 4 + f, 20);
    rect(4, h - 4 - f, w - 4, h - 4, 20);
    rect(4, 4, 4 + f, h - 4, 20);
    rect(w - 4 - f, 4, w - 4, h - 4, 20);
    // title block in the bottom-right corner, with heavy lettering
    const tb = { x0: w - 4 - o.pxPerM * 6, y0: h - 4 - o.pxPerM * 1.6 };
    rect(tb.x0, tb.y0, tb.x0 + f, h - 4, 20);
    rect(tb.x0, tb.y0, w - 4, tb.y0 + f, 20);
    for (let i = 0; i < 6; i++) rect(tb.x0 + 10 + i * o.pxPerM * 0.8, tb.y0 + f + 6, tb.x0 + 10 + i * o.pxPerM * 0.8 + f, h - 12, 30);
  }
  return { grey: img, w, h, ox, oy };
}
