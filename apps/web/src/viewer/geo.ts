import type { RecordedRun } from '@exitus/model';

/** Shared by the 3D scene's parts. */
export const WALL_H = 2.6;
export const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface Geo {
  W: number;
  H: number;
  ox: number; // world x of model x = 0
  oz: number;
}

export const toWorld = (g: Geo, x: number, y: number): [number, number] => [x + g.ox, y + g.oz];

export function frameAt(run: RecordedRun, t: number) {
  const f = Math.max(0, Math.min(run.frameCount - 1, t / run.frameEveryS));
  const k0 = Math.floor(f);
  const k1 = Math.min(run.frameCount - 1, k0 + 1);
  return { k0, k1, a: f - k0 };
}
