/**
 * The director's cut: where the camera should be at each moment of a run. Shots come from the
 * recorded run itself, so the camera only ever goes where something happened: the fire starting,
 * the first jam at a door, the busiest exit, and the first death. Between shots it pulls back.
 */
import { useMemo } from 'react';
import { OCC, type RecordedRun } from '@exitus/model';
import type { Geo } from './geo.ts';

export interface Shot {
  t0: number;
  t1: number;
  x: number; // metres, model space
  y: number;
  d: number; // camera distance
  yaw: number; // which side the camera looks from
  why: 'fire' | 'jam' | 'exit' | 'death';
  rank: number;
}

const RANK = { fire: 1, exit: 2, jam: 3, death: 4 } as const;

export function computeShots(run: RecordedRun): Shot[] {
  const raw: Shot[] = [];
  const ign = run.config.ignitionCell;
  if (ign >= 0) {
    const fx = ign % run.fireWidth;
    const fy = Math.floor(ign / run.fireWidth);
    raw.push({ t0: 0, t1: 8, x: fx * 0.5 + 0.25, y: fy * 0.5 + 0.25, d: 12, yaw: 0.45, why: 'fire', rank: RANK.fire });
  }
  const jam = run.events.find((e): e is Extract<typeof e, { kind: 'jam' }> => e.kind === 'jam');
  if (jam) raw.push({ t0: Math.max(0, jam.t - 1), t1: jam.t + 7, x: jam.x, y: jam.y, d: 9, yaw: -0.65, why: 'jam', rank: RANK.jam });
  const first = [...run.ghosts].sort((a, b) => a.timeS - b.timeS)[0];
  if (first) raw.push({ t0: Math.max(0, first.timeS - 2), t1: first.timeS + 5.5, x: first.x, y: first.y, d: 8, yaw: 0.95, why: 'death', rank: RANK.death });

  // the busiest exit: the 8-second window and 4 m spot where most people got out
  const n = run.occupantCount;
  const outs: { t: number; x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 1; k < run.frameCount; k++) {
      if (run.states[k * n + i] === OCC.out && run.states[(k - 1) * n + i] !== OCC.out) {
        outs.push({ t: k * run.frameEveryS, x: run.xs[(k - 1) * n + i], y: run.ys[(k - 1) * n + i] });
        break;
      }
    }
  }
  if (outs.length >= 6) {
    const counts = new Map<string, { c: number; t: number; x: number; y: number }>();
    for (const o of outs) {
      const key = `${Math.floor(o.t / 8)}:${Math.floor(o.x / 4)}:${Math.floor(o.y / 4)}`;
      const e = counts.get(key) ?? { c: 0, t: Math.floor(o.t / 8) * 8, x: 0, y: 0 };
      e.c++;
      e.x += o.x;
      e.y += o.y;
      counts.set(key, e);
    }
    const best = [...counts.values()].sort((a, b) => b.c - a.c)[0];
    if (best && best.c >= 4) raw.push({ t0: best.t, t1: best.t + 8, x: best.x / best.c, y: best.y / best.c, d: 10, yaw: -0.25, why: 'exit', rank: RANK.exit });
  }

  // resolve overlaps: the more important shot keeps its time
  raw.sort((a, b) => a.t0 - b.t0);
  const out: Shot[] = [];
  for (const s of raw) {
    const prev = out[out.length - 1];
    if (prev && s.t0 < prev.t1) {
      if (s.rank >= prev.rank) prev.t1 = s.t0;
      else {
        s.t0 = prev.t1;
        if (s.t1 - s.t0 < 3) continue;
      }
      if (prev.t1 - prev.t0 < 2.5) out.pop();
    }
    out.push({ ...s });
  }
  // short gaps between shots read as whiplash: hold the earlier shot instead
  for (let i = 0; i < out.length - 1; i++) if (out[i + 1].t0 - out[i].t1 < 3) out[i].t1 = out[i + 1].t0;
  return out;
}

export function shotAt(shots: Shot[], t: number): Shot | null {
  for (let i = shots.length - 1; i >= 0; i--) if (t >= shots[i].t0 && t < shots[i].t1) return shots[i];
  return null;
}

export function useShots(run: RecordedRun | null, geo: Geo): Shot[] {
  return useMemo(() => (run ? computeShots(run) : []), [run, geo.W, geo.H]);
}
