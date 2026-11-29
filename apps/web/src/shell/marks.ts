/** The dock's marks for one run, as fractions of the scrubber: the fire, one tick per loss, the jams, the last one out. */
import type { RecordedRun } from '@exitus/model';

export interface DockMarks {
  dur: number;
  ignition: number;
  ticks: { at: number; i: number }[];
  jams: number[];
  out: number | null;
}

type MarkSource = Pick<RecordedRun, 'durationS' | 'ghosts' | 'events' | 'lastOutS'>;

export function dockMarks(run: MarkSource): DockMarks {
  const dur = run.durationS > 0 ? run.durationS : 0;
  const at = (t: number) => (dur > 0 ? Math.min(1, Math.max(0, t / dur)) : 0);
  const ign = run.events.find((e) => e.kind === 'ignition');
  const last = run.events.find((e) => e.kind === 'lastOut');
  const outT = last ? last.t : run.lastOutS;
  return {
    dur,
    ignition: at(ign ? ign.t : 0),
    ticks: run.ghosts.map((g, i) => ({ at: at(g.timeS), i })),
    jams: run.events.filter((e) => e.kind === 'jam').map((e) => at(e.t)),
    out: outT === null || outT === undefined ? null : at(outT),
  };
}
