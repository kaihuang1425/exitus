import { useStore } from '../store.ts';
import { playhead } from './playhead.ts';

// The timeline itself is the shell's dock now (shell/Stage.tsx); the live counts stay here for the scene's readers.

/** Live counts at the playhead, from the recorded frames. */
export function useCounts() {
  const run = useStore((s) => s.run);
  useStore((s) => s.t);
  if (!run || run.frameCount === 0) return null;
  const k = Math.max(0, Math.min(run.frameCount - 1, Math.round(playhead.t / run.frameEveryS)));
  const n = run.occupantCount;
  const c = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) c[run.states[k * n + i]]++;
  return { waiting: c[0], moving: c[1], back: c[2], out: c[3], ghosts: c[4], total: n };
}
