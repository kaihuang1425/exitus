/**
 * The Simulate screen's rules, as pure functions: what the results say at a moment of the run, who is named, how the
 * places that go wrong are grouped, what the fixes cost and where they may go, what the search found, and what a
 * failure offers. The components only draw what these return.
 */
import { CAUSE_LABELS, CELL_SIZE_M, decodeRuns, type BuildingModel, type Cause, type RecordedRun, type Ward } from '@exitus/model';
import { SALT_BUDGET, SALT_COST, validateWards, wardCost, type CandidateScore, type Chokepoint, type Compiled } from '@exitus/sim';
import { guestName } from '../landing/names.ts';
import { canStartAt } from './spot.ts';

/* ---------- causes and names ---------- */

/** One colour per cause, the landing page's. */
export const CAUSE_COLOR: Record<Cause, string> = {
  SMOKE: '#B9AEDA',
  LATE_START: '#FFD66B',
  FAMILIAR_EXIT: '#C59EFF',
  CROWD: '#FF9F45',
  WENT_BACK: '#7FD6C2',
  CUT_OFF: '#FF7A5C',
  TRAPPED: '#FF8FA3',
};

export const causeText = (c: Cause) => CAUSE_LABELS[c] ?? c;

/** The landing page names a run's lost guests by this key, so a hand-off keeps the same names. */
export const runKey = (run: Pick<RecordedRun, 'config'>) => run.config.ignitionCell + run.config.seed * 7;

/** Lost person `i` of a run, by name. */
export const personName = (run: Pick<RecordedRun, 'config'>, i: number) => guestName(i, runKey(run));

/* ---------- the run at a moment ---------- */

const EPS = 1e-6;

export interface Tally {
  /** People lost by time t: never the run's final count before it happens. */
  lost: number;
  total: number;
  ended: boolean;
  /** The run ended and nobody was lost. */
  everyone: boolean;
  /** The last one out, once the playhead has reached it. */
  lastOut: number | null;
  /** Causes of the losses so far (first cause of each), most first. */
  causes: { cause: Cause; n: number }[];
}

type RunLike = Pick<RecordedRun, 'ghosts' | 'occupantCount' | 'durationS' | 'lastOutS'>;

export function tallyAt(run: RunLike, t: number): Tally {
  const so = run.ghosts.filter((g) => g.timeS <= t + EPS);
  const ended = t >= run.durationS - 0.01;
  const by = new Map<Cause, number>();
  for (const g of so) {
    const c = g.causes[0];
    if (c) by.set(c, (by.get(c) ?? 0) + 1);
  }
  return {
    lost: so.length,
    total: run.occupantCount,
    ended,
    everyone: ended && so.length === 0,
    lastOut: run.lastOutS !== null && t >= run.lastOutS - EPS ? run.lastOutS : null,
    causes: [...by].map(([cause, n]) => ({ cause, n })).sort((a, b) => b.n - a.n || a.cause.localeCompare(b.cause)),
  };
}

/** The rows of the results at time t: one per loss that has happened, in the order they happened. */
export function lostRowsAt(run: Pick<RecordedRun, 'ghosts'>, t: number): number[] {
  return run.ghosts
    .map((g, i) => ({ t: g.timeS, i }))
    .filter((x) => x.t <= t + EPS)
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.i);
}

/** The losses between two moments of playback, for the live region and the rows that drop in. */
export function lossesBetween(run: Pick<RecordedRun, 'ghosts'>, from: number, to: number): number[] {
  if (to <= from) return [];
  return lostRowsAt(run, to).filter((i) => run.ghosts[i].timeS > from + EPS);
}

/** Who the scene's tag names: one of the run's own lost, or one of the twelve crowds' pooled lost under the heat map. */
export type TagTarget = { from: 'run'; i: number } | { from: 'crowds'; i: number } | null;

/**
 * A results row, and a click on a person, always carry an index into the run's own lost, with or without the heat
 * map. Only a mark of the heat map pointed at in the scene (`pooled`) indexes the twelve crowds' pool, and only while
 * the heat map is on. What is pointed at wins over what was picked.
 */
export function tagTarget(s: { hover: number | null; selected: number | null; pooled: number | null; heat: boolean; runLost: number; poolLost: number }): TagTarget {
  const inRun = (i: number | null): i is number => i !== null && i >= 0 && i < s.runLost;
  if (inRun(s.hover)) return { from: 'run', i: s.hover };
  if (s.heat && s.pooled !== null && s.pooled >= 0 && s.pooled < s.poolLost) return { from: 'crowds', i: s.pooled };
  if (inRun(s.selected)) return { from: 'run', i: s.selected };
  return null;
}

/* ---------- twelve crowds ---------- */

export interface ChokeGroup {
  place: string;
  /** Indexes into the haunting's chokepoints. */
  idx: number[];
  causes: Cause[];
  /** Where the camera looks: the middle of the group's marks. */
  x: number;
  y: number;
}

/** Chokepoints that share a place name are one row, with all their marks and all their causes. */
export function groupChokepoints(chokes: readonly Pick<Chokepoint, 'x' | 'y' | 'topCause'>[], placeOf: (x: number, y: number) => string): ChokeGroup[] {
  const out: ChokeGroup[] = [];
  chokes.forEach((c, i) => {
    const place = placeOf(c.x, c.y);
    let g = out.find((q) => q.place === place);
    if (!g) out.push((g = { place, idx: [], causes: [], x: 0, y: 0 }));
    g.idx.push(i);
    if (c.topCause && !g.causes.includes(c.topCause)) g.causes.push(c.topCause);
  });
  for (const g of out) {
    g.x = g.idx.reduce((s, i) => s + chokes[i].x, 0) / g.idx.length;
    g.y = g.idx.reduce((s, i) => s + chokes[i].y, 0) / g.idx.length;
  }
  return out;
}

/** The group number each chokepoint shows in the scene (merged rows share one number). */
export function chokeNumbers(groups: readonly ChokeGroup[], n: number): number[] {
  const out = new Array<number>(n).fill(0);
  groups.forEach((g, k) => g.idx.forEach((i) => (out[i] = k + 1)));
  return out;
}

/* ---------- the fixes and their budget ---------- */

export const BUDGET = SALT_BUDGET;
export const COST = SALT_COST;
export const FIX_NAME: Record<Ward['kind'], string> = { fireDoor: 'Fire door', exitSign: 'Exit sign', extinguisher: 'Extinguisher' };

/** What is left to spend. A fix being moved still counts: moving never frees budget for something else. */
export function budgetLeft(wards: readonly Ward[]): number {
  return Math.max(0, BUDGET - wardCost(wards));
}

/** A tool can be armed when it can be paid for and no search is running. */
export function canArm(kind: Ward['kind'], wards: readonly Ward[], searching: boolean): boolean {
  return !searching && COST[kind] <= budgetLeft(wards);
}

/** The list with a fix added, or (during a Move) the moved fix replaced where it was. */
export function withFix(wards: readonly Ward[], ward: Ward, moving: number | null): Ward[] {
  if (moving !== null && moving >= 0 && moving < wards.length) return wards.map((w, i) => (i === moving ? ward : w));
  return [...wards, ward];
}

/** Old, internal words to the ones on screen; each refusal says where the fix can go. */
export function refusalText(message: string): string {
  if (/^Out of salt/.test(message)) return 'That costs more than you have left.';
  if (message === 'That doorway is already warded.') return 'That doorway already has a fire door. Pick another doorway.';
  if (message === 'That doorway already has a fire door.') return 'That doorway already has a fire door. Pick another doorway.';
  if (message === 'That room already has an extinguisher.') return 'That room already has an extinguisher. Pick another room.';
  return message;
}

/** The nearest doorway within 2.5 m of a point, with its centre, in model metres. */
export function nearestDoor(model: Pick<BuildingModel, 'doors' | 'width'>, x: number, y: number): { id: string; x: number; y: number } | null {
  let best: { id: string; x: number; y: number } | null = null;
  let bestD = 2.5;
  for (const d of model.doors) {
    const cells = decodeRuns(d.cells);
    let sx = 0;
    let sy = 0;
    let near = Infinity;
    for (const c of cells) {
      const px = ((c % model.width) + 0.5) * CELL_SIZE_M;
      const py = (Math.floor(c / model.width) + 0.5) * CELL_SIZE_M;
      sx += px;
      sy += py;
      near = Math.min(near, Math.hypot(px - x, py - y));
    }
    if (near < bestD) {
      bestD = near;
      best = { id: d.id, x: sx / cells.length, y: sy / cells.length };
    }
  }
  return best;
}

export type Spot = { ok: true; ward: Ward; x: number; y: number } | { ok: false; why: string; x: number; y: number };

/** Where a fix of this kind would land for a point on the plan, or why it can't go there. */
export function evalSpot(model: BuildingModel, C: Compiled, wards: readonly Ward[], kind: Ward['kind'], x: number, y: number, moving: number | null): Spot {
  let ward: Ward;
  let at = { x, y };
  if (kind === 'fireDoor') {
    const d = nearestDoor(model, x, y);
    if (!d) return { ok: false, why: 'Fire doors go on an existing doorway.', x, y };
    ward = { kind, ref: d.id };
    at = { x: d.x, y: d.y };
  } else if (kind === 'extinguisher') {
    const cx = Math.floor(x / CELL_SIZE_M);
    const cy = Math.floor(y / CELL_SIZE_M);
    const nav = cx >= 0 && cy >= 0 && cx < C.w && cy < C.h ? cy * C.w + cx : -1;
    const r = nav >= 0 && !C.wall[nav] ? C.room[nav] : -1;
    ward = { kind, ref: r >= 0 ? model.rooms[r]?.id : undefined };
  } else {
    ward = { kind, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
  }
  const next = withFix(wards, ward, moving);
  const index = moving !== null && moving >= 0 && moving < wards.length ? moving : next.length - 1;
  const err = validateWards(model, next, C).find((e) => e.index === index);
  return err ? { ok: false, why: refusalText(err.message), ...at } : { ok: true, ward, ...at };
}

/** A stable key for a set of fixes, to tell whether they changed since the last search. */
export function fixesKey(wards: readonly Ward[]): string {
  return wards.map((w) => `${w.kind}:${w.ref ?? ''}:${w.x ?? ''},${w.y ?? ''}`).sort().join('|');
}

/* ---------- the worst place for a fire ---------- */

export const one = (n: number) => String(Math.round(n * 10) / 10);

/** The places tried so far, worst first, for the list that grows while the search runs. */
export function worstSoFar(tried: readonly CandidateScore[], k = 3): CandidateScore[] {
  return [...tried].sort((a, b) => b.meanGhosts - a.meanGhosts || a.cell - b.cell).slice(0, k);
}

/** Each room's worst average so far (fire-grid room index → mean lost), to light the rooms tried. */
export function roomHeat(tried: readonly CandidateScore[], roomOfCell: (cell: number) => number): Map<number, number> {
  const h = new Map<number, number>();
  for (const s of tried) {
    const r = roomOfCell(s.cell);
    if (r >= 0) h.set(r, Math.max(h.get(r) ?? 0, s.meanGhosts));
  }
  return h;
}

/** What a set of fixes saves on the worst fire: lost on average before, less lost on average after, to a tenth. */
export function savedOnWorst(before: readonly Pick<CandidateScore, 'meanGhosts'>[] | null, after: readonly Pick<CandidateScore, 'meanGhosts'>[] | null): number | null {
  if (!before?.length || !after?.length) return null;
  return Math.round((before[0].meanGhosts - after[0].meanGhosts) * 10) / 10;
}

/** What the second search says: the old worst, the new worst, where it is now, and what became of the old place. */
export function afterSummary(before: readonly CandidateScore[], after: readonly CandidateScore[], roomName: (cell: number) => string) {
  const b = before[0];
  const a = after[0];
  const from = b.meanGhosts;
  const to = a.meanGhosts;
  const was = roomName(b.cell);
  const now = roomName(a.cell);
  const same = after.filter((s) => roomName(s.cell) === was);
  const oldNow = same.length ? Math.max(...same.map((s) => s.meanGhosts)) : null;
  let sentence: string;
  if (to >= from) sentence = `The worst spot is still ${from === to ? 'as bad' : 'worse'}: ${now.toLowerCase()}, ${one(to)} lost on average.`;
  else if (now === was) sentence = `The ${was.toLowerCase()} is still the worst place, now ${one(to)} lost on average.`;
  else sentence = `Now the ${now.toLowerCase()} is the worst. The ${was.toLowerCase()} drops to ${oldNow === null ? 'nothing to fear' : one(oldNow)}.`;
  return { from, to, place: now, was, saved: savedOnWorst(before, after) ?? 0, sentence };
}

/** The number "Search again" shows while it counts down, at fraction f of the way (eased out). */
export function countdownValue(from: number, to: number, f: number): number {
  const u = Math.min(1, Math.max(0, f));
  const e = 1 - (1 - u) ** 3;
  return from + (to - from) * e;
}

/* ---------- twelve crowds' summary ---------- */

export function crowdsSummary(stats: { medianGhosts: number; worstGhosts: number; medianLastOutS: number | null; worstLastOutS: number | null }, fmt: (s: number) => string) {
  const lead = stats.worstGhosts === 0 ? null : { typical: one(stats.medianGhosts), worst: String(stats.worstGhosts) };
  const last =
    stats.medianLastOutS !== null && stats.worstLastOutS !== null
      ? `Last one out at ${fmt(stats.medianLastOutS)} on a typical crowd, ${fmt(stats.worstLastOutS)} on the worst.`
      : null;
  return { lead, nobody: stats.worstGhosts === 0, last };
}

/* ---------- failures ---------- */

export type Failure = { what: 'run' } | { what: 'crowds' } | { what: 'search'; round: 'before' | 'after' } | { what: 'replay'; round: 'before' | 'after' };

export const FAIL_TITLE = 'The spirits lost the thread.';

/** What "Try again" does for a failure: the same run, the same twelve crowds, the same search round or replay. */
export function retryFor(f: Failure): { action: 'runSim' } | { action: 'startHaunting' } | { action: 'summon' | 'replayHaunt'; round: 'before' | 'after' } {
  if (f.what === 'run') return { action: 'runSim' };
  if (f.what === 'crowds') return { action: 'startHaunting' };
  return { action: f.what === 'search' ? 'summon' : 'replayHaunt', round: f.round };
}

/** The results layer's view: a failure takes it over until it is retried or another action starts. */
export function resultsView<V extends string>(failure: Failure | null, view: V): V | 'fail' {
  return failure ? 'fail' : view;
}

/* ---------- where things are ---------- */

/** A box over the scene, in the scene's own pixels. */
export interface Box { l: number; r: number; t: number; b: number }

/**
 * Where a tag's top edge goes so that it sits clear of the boxes over the scene (the HUD's counts and buttons): just
 * below each one it would touch, top row first, so a tag pushed out from under one row doesn't land under the next.
 */
export function tagTopClearOf(boxes: readonly Box[], tag: { l: number; r: number; top: number; h: number }, gap = 6): number {
  let top = tag.top;
  for (const b of [...boxes].sort((p, q) => p.t - q.t)) {
    if (tag.r > b.l - gap && tag.l < b.r + gap && top < b.b + gap && top + tag.h > b.t - gap) top = b.b + gap;
  }
  return top;
}

/** A fire-grid cell's centre in metres. */
export function fireCellAt(C: Pick<Compiled, 'fw'>, cell: number): { x: number; y: number } {
  return { x: (cell % C.fw) * 0.5 + 0.25, y: Math.floor(cell / C.fw) * 0.5 + 0.25 };
}

/* ---------- the ring on the suggested spot, before any fire ---------- */

type FireGrid = Pick<Compiled, 'fw' | 'fh' | 'fireFlammable' | 'fireRoom'>;

/** A fire can start in this cell of the fire grid (spot.ts, which also chooses where the ring first stands). */
export { canStartAt };

/**
 * Where the ring goes when an arrow key moves it: the next cell that way where a fire can start (a wall or a doorway
 * is stepped over, so the ring crosses into the next room). At the edge of the plan it stays where it is.
 */
export function nextSpot(C: FireGrid, cell: number, dx: number, dy: number): number {
  let x = (cell % C.fw) + dx;
  let y = Math.floor(cell / C.fw) + dy;
  for (; x >= 0 && y >= 0 && x < C.fw && y < C.fh && (dx || dy); x += dx, y += dy) {
    if (canStartAt(C, y * C.fw + x)) return y * C.fw + x;
  }
  return cell;
}

/**
 * A click inside the ring is a click on the suggested spot: it starts the fire the ring stands for (the one already
 * worked out), not the cell a few centimetres off its middle. Outside the ring, or in another room, a click is itself.
 */
export function ringSpot(C: Pick<Compiled, 'fireRoom'>, clicked: number, ring: number, distPx: number, ringPx: number): number {
  return ring >= 0 && distPx <= ringPx && C.fireRoom[clicked] === C.fireRoom[ring] ? ring : clicked;
}
