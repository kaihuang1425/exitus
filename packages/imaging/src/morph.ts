/** Image primitives on plain typed arrays. Masks are 1 = dark (wall), 0 = light. No DOM. */

export function toGrey(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const a = rgba[p + 3] / 255;
    // transparent pixels count as white paper
    const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    out[i] = Math.round(lum * a + 255 * (1 - a));
  }
  return out;
}

/** Otsu's threshold: the grey level that best separates dark ink from light paper. */
export function otsuThreshold(grey: Uint8Array): number {
  const hist = new Float64Array(256);
  for (const v of grey) hist[v]++;
  const total = grey.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestT = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      bestT = t;
    }
  }
  return bestT;
}

export function binarise(grey: Uint8Array, t: number, invert = false): Uint8Array {
  const out = new Uint8Array(grey.length);
  for (let i = 0; i < grey.length; i++) out[i] = (grey[i] <= t) !== invert ? 1 : 0;
  return out;
}

/** Most common length of dark runs (≥ 3 px) across rows and columns: the drawn wall thickness. */
export function estimateStrokeWidth(mask: Uint8Array, w: number, h: number): number {
  const hist = new Map<number, number>();
  const add = (len: number) => {
    if (len >= 3 && len <= 80) hist.set(len, (hist.get(len) ?? 0) + 1);
  };
  for (let y = 0; y < h; y++) {
    let run = 0;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) run++;
      else { add(run); run = 0; }
    }
    add(run);
  }
  for (let x = 0; x < w; x++) {
    let run = 0;
    for (let y = 0; y < h; y++) {
      if (mask[y * w + x]) run++;
      else { add(run); run = 0; }
    }
    add(run);
  }
  let best = 3;
  let bestN = -1;
  for (const [len, n] of hist) if (n > bestN || (n === bestN && len < best)) { bestN = n; best = len; }
  return best;
}

/** Square-kernel erosion (r ≥ 1), separable, O(N) with running counts. Outside the image counts as 0. */
export function erode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return pass(pass(mask, w, h, r, true, 'x'), w, h, r, true, 'y');
}

export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return pass(pass(mask, w, h, r, false, 'x'), w, h, r, false, 'y');
}

function pass(src: Uint8Array, w: number, h: number, r: number, isErode: boolean, axis: 'x' | 'y'): Uint8Array {
  const out = new Uint8Array(src.length);
  const len = axis === 'x' ? w : h;
  const lines = axis === 'x' ? h : w;
  const stride = axis === 'x' ? 1 : w;
  const lineStep = axis === 'x' ? w : 1;
  const full = 2 * r + 1;
  for (let l = 0; l < lines; l++) {
    const base = l * lineStep;
    let count = 0;
    // window [i - r, i + r]; prime with [0, r - 1]
    for (let k = 0; k < Math.min(r, len); k++) count += src[base + k * stride];
    for (let i = 0; i < len; i++) {
      const add = i + r;
      if (add < len) count += src[base + add * stride];
      const rem = i - r - 1;
      if (rem >= 0) count -= src[base + rem * stride];
      out[base + i * stride] = isErode ? (count === full ? 1 : 0) : count > 0 ? 1 : 0;
    }
  }
  return out;
}

/** Opening (erode then dilate): removes strokes thinner than 2r + 1. */
export function open(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return dilate(erode(mask, w, h, r), w, h, r);
}

/** Closing (dilate then erode): seals gaps narrower than 2r + 1. */
export function close(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return erode(dilate(mask, w, h, r), w, h, r);
}

/** Full automatic wall detection. */
export function detectWalls(grey: Uint8Array, w: number, h: number, opts: { threshold?: number; invert?: boolean } = {}) {
  const threshold = opts.threshold ?? otsuThreshold(grey);
  const raw = binarise(grey, threshold, opts.invert ?? false);
  const stroke = estimateStrokeWidth(raw, w, h);
  const r = Math.max(1, Math.floor(stroke / 3));
  const mask = close(open(raw, w, h, r), w, h, 1);
  let dark = 0;
  for (const v of mask) dark += v;
  return { mask, raw, threshold, stroke, radius: r, darkShare: dark / mask.length };
}

/** Scales a greyscale image down so its long side is at most maxSide (box filter). */
export function downscale(grey: Uint8Array, w: number, h: number, maxSide: number): { grey: Uint8Array; w: number; h: number; factor: number } {
  const factor = Math.max(1, Math.ceil(Math.max(w, h) / maxSide));
  if (factor === 1) return { grey, w, h, factor };
  const nw = Math.floor(w / factor);
  const nh = Math.floor(h / factor);
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++)
    for (let x = 0; x < nw; x++) {
      let s = 0;
      for (let oy = 0; oy < factor; oy++) for (let ox = 0; ox < factor; ox++) s += grey[(y * factor + oy) * w + x * factor + ox];
      out[y * nw + x] = Math.round(s / (factor * factor));
    }
  return { grey: out, w: nw, h: nh, factor };
}
