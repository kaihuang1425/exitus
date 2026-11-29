export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Greedy cover of set cells by non-overlapping axis-aligned rectangles (row runs, then grown downward). */
export function greedyRects(mask: ArrayLike<number>, w: number, h: number): Rect[] {
  const used = new Uint8Array(w * h);
  const out: Rect[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i] || used[i]) continue;
      let rw = 1;
      while (x + rw < w && mask[i + rw] && !used[i + rw]) rw++;
      let rh = 1;
      grow: while (y + rh < h) {
        for (let k = 0; k < rw; k++) {
          const j = (y + rh) * w + x + k;
          if (!mask[j] || used[j]) break grow;
        }
        rh++;
      }
      for (let yy = y; yy < y + rh; yy++) used.fill(1, yy * w + x, yy * w + x + rw);
      out.push({ x, y, w: rw, h: rh });
    }
  }
  return out;
}
