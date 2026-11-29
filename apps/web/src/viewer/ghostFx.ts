import type { RecordedRun } from '@exitus/model';

/**
 * When each ghost of the current run rose, in real time (performance.now() ms).
 * -1: not yet (playhead before its death). -Infinity: already risen without a show
 * (reached by seeking or loading). A number: it rose during playback at that moment,
 * so the death moment plays. Real time on purpose: at 16× the moment still lasts 1.4 s.
 */
export const ghostFx = {
  run: null as RecordedRun | null,
  born: new Float64Array(0),
  lastT: -1,
  /** occupant id → ghost index, for greying the figure at the moment of death */
  occToGhost: new Map<number, number>(),
  /** the newest ghost that rose during playback, for the live announcement */
  latest: -1,
};

export const RISE_MS = 1400;
export const RING_MS = 1800;
export const SINK_MS = 1100;
export const LAND_MS = 900;

/** Advances the clock. `from`/`to` are the playhead before and after this frame's own playback step. */
export function syncGhostFx(run: RecordedRun | null, tBefore: number, tAfter: number, played: boolean, now: number): void {
  if (ghostFx.run !== run) {
    ghostFx.run = run;
    ghostFx.born = new Float64Array(run?.ghosts.length ?? 0).fill(-1);
    ghostFx.occToGhost = new Map((run?.ghosts ?? []).map((g, i) => [g.occId, i]));
    ghostFx.lastT = -1;
    ghostFx.latest = -1;
  }
  if (!run) return;
  const born = ghostFx.born;
  const ghosts = run.ghosts;
  // someone moved the playhead (seek, reset, new run): settle without a show
  if (tBefore !== ghostFx.lastT) {
    for (let i = 0; i < ghosts.length; i++) {
      if (ghosts[i].timeS > tBefore + 1e-6) born[i] = -1;
      else if (born[i] === -1) born[i] = -Infinity;
    }
  }
  if (played) {
    for (let i = 0; i < ghosts.length; i++) {
      const ts = ghosts[i].timeS;
      if (ts > tBefore + 1e-6 && ts <= tAfter + 1e-6) {
        born[i] = now;
        ghostFx.latest = i;
      }
    }
  }
  ghostFx.lastT = tAfter;
}

/** 0 → 1 over `ms` after the ghost rose during playback; 1 when it rose off-screen; -1 when not yet dead. */
export function progress(i: number, ms: number, now: number): number {
  const b = ghostFx.born[i];
  if (b === undefined || b === -1) return -1;
  if (b === -Infinity) return 1;
  return Math.min(1, Math.max(0, (now - b) / ms));
}
