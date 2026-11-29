import type { PresetId } from './building.ts';

export const CAUSES = ['LATE_START', 'FAMILIAR_EXIT', 'CROWD', 'WENT_BACK', 'CUT_OFF', 'TRAPPED', 'SMOKE'] as const;
export type Cause = (typeof CAUSES)[number];

export const CAUSE_LABELS: Record<Cause, string> = {
  LATE_START: 'Started late',
  FAMILIAR_EXIT: 'Chose the familiar exit',
  CROWD: 'Stuck in a crowd',
  WENT_BACK: 'Went back for belongings',
  CUT_OFF: 'Route cut off by fire',
  TRAPPED: 'No way out',
  SMOKE: 'Overcome by smoke',
};

/** Occupant state codes used in recorded frames. */
export const OCC = { waiting: 0, moving: 1, goingBack: 2, out: 3, ghost: 4 } as const;
export type OccStateCode = (typeof OCC)[keyof typeof OCC];

export interface Ghost {
  occId: number;
  x: number;
  y: number;
  timeS: number;
  causes: Cause[];
  epitaph: string;
}

export type SimEvent =
  | { t: number; kind: 'ignition'; cell: number }
  | { t: number; kind: 'firstGhost'; occId: number }
  | { t: number; kind: 'jam'; x: number; y: number }
  | { t: number; kind: 'lastOut'; occId: number }
  | { t: number; kind: 'end'; reason: 'allResolved' | 'timeLimit' };

export interface Ward {
  kind: 'fireDoor' | 'exitSign' | 'extinguisher';
  /** fireDoor: door id; extinguisher: room id; exitSign: unused */
  ref?: string;
  /** exitSign position in metres */
  x?: number;
  y?: number;
}

/** Parameter overrides produced by Haunt-mode wards. */
export interface RunOverrides {
  /** Nav cells where occupants ignore exit familiarity (exit-sign zones). */
  signZoneCells?: number[];
  /** Rooms where fire cannot spread beyond its first cell until delayS has passed (extinguishers). */
  extinguishedRooms?: { roomId: string; delayS: number }[];
  /** Disable fire entirely (used for liveness tests and baseline drills). */
  noFire?: boolean;
}

export interface RunConfig {
  ignitionCell: number; // index on the 0.5 m fire grid
  preset: PresetId;
  seed: number;
  overrides?: RunOverrides;
  maxTimeS?: number;
}

export interface RecordedRun {
  config: RunConfig;
  durationS: number;
  occupantCount: number;
  /** Occupant frames every frameEveryS: x, y in metres; state codes. Flattened [frame * n + i]. */
  frameEveryS: number;
  frameCount: number;
  xs: Float32Array;
  ys: Float32Array;
  states: Uint8Array;
  /** Fire state changes: flattened [timeS, cell, newState] triples. */
  fireChanges: Float32Array;
  /** Smoke frames every smokeEveryS on the 0.5 m fire grid, quantised 0..255. */
  smokeEveryS: number;
  smokeFrames: Uint8Array[];
  fireWidth: number;
  fireHeight: number;
  ghosts: Ghost[];
  events: SimEvent[];
  outCount: number;
  lastOutS: number | null;
  /** Person-seconds at local density >= 2 people/m², per nav cell. */
  densityAccum: Float32Array;
}

export interface RunSummary {
  seed: number;
  ghostCount: number;
  outCount: number;
  lastOutS: number | null;
  durationS: number;
}
