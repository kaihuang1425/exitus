/**
 * Run-length encoding of cell sets over a row-major grid: [start, length, start, length, ...].
 * Runs are sorted, non-overlapping and non-adjacent (adjacent runs are merged).
 */
export type CellRuns = number[];

export function encodeRuns(cells: Iterable<number>): CellRuns {
  const sorted = Array.from(new Set(cells)).sort((a, b) => a - b);
  const out: number[] = [];
  let start = -1;
  let prev = -2;
  for (const c of sorted) {
    if (c === prev + 1) {
      prev = c;
      continue;
    }
    if (start >= 0) out.push(start, prev - start + 1);
    start = c;
    prev = c;
  }
  if (start >= 0) out.push(start, prev - start + 1);
  return out;
}

export function decodeRuns(runs: CellRuns): number[] {
  const out: number[] = [];
  for (let i = 0; i < runs.length; i += 2) {
    const s = runs[i];
    const n = runs[i + 1];
    for (let k = 0; k < n; k++) out.push(s + k);
  }
  return out;
}

export function maskToRuns(mask: ArrayLike<number>): CellRuns {
  const out: number[] = [];
  let i = 0;
  const n = mask.length;
  while (i < n) {
    if (mask[i]) {
      const s = i;
      while (i < n && mask[i]) i++;
      out.push(s, i - s);
    } else i++;
  }
  return out;
}

export function runsToMask(runs: CellRuns, size: number, value = 1, into?: Uint8Array): Uint8Array {
  const m = into ?? new Uint8Array(size);
  for (let i = 0; i < runs.length; i += 2) {
    const s = runs[i];
    const e = Math.min(size, s + runs[i + 1]);
    for (let k = s; k < e; k++) m[k] = value;
  }
  return m;
}

export function runsCount(runs: CellRuns): number {
  let n = 0;
  for (let i = 1; i < runs.length; i += 2) n += runs[i];
  return n;
}

/** True when runs are sorted, positive-length, non-overlapping and non-adjacent. */
export function runsAreCanonical(runs: CellRuns): boolean {
  if (runs.length % 2 !== 0) return false;
  let end = -2;
  for (let i = 0; i < runs.length; i += 2) {
    const s = runs[i];
    const n = runs[i + 1];
    if (!Number.isInteger(s) || !Number.isInteger(n) || s < 0 || n <= 0) return false;
    if (s <= end) return false; // overlap or adjacency (end is exclusive end; adjacency means s === end)
    end = s + n;
  }
  return true;
}
