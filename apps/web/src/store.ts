import { create } from 'zustand';
import { parseBuildingModel, type BuildingModel, type PresetId, type RecordedRun, type RunConfig, type RunOverrides, type Ward } from '@exitus/model';
import {
  aggregateHaunting,
  applyWards,
  chooseCandidates,
  compile,
  createSimulation,
  rankScores,
  SEARCH_SEEDS,
  type CandidateScore,
  type Compiled,
  type HauntingResult,
} from '@exitus/sim';
import { batchPool, mainPool } from './sim/pool.ts';
import { getJson, takeEarly } from './sim/prewarm.ts';
import { devFail } from './sim/devfail.ts';
import type { HauntingPiece } from './sim/worker.ts';
import { playhead } from './viewer/playhead.ts';
import { fixesKey, retryFor, type Failure } from './simulate/logic.ts';
import { suggestedSpot } from './simulate/spot.ts';
import { fireOnScreen, onCrowdChange } from './shell/rules.ts';

export const SIM_VERSION = '1';
/** Simulate is the screen; Your plan is the importer. The worst-place search is part of Simulate's results. */
export type Tab = 'simulate' | 'import';

export interface SampleInfo {
  id: string;
  name: string;
  preset: PresetId;
  blurb: string;
  occupants: number;
  widthM: number;
  heightM: number;
  /** Where this sample's first fire starts, in metres. */
  fire?: [number, number];
}

/**
 * How a building opens when a link names more than the building: who is inside, the crowd, and (a run link) the fire's
 * cell and the moment. A link that names a fire plays it. A link to the worst place for a fire names at most who is
 * inside and asks for the building's own first fire to play under the search (`play`). Anything else stands quiet.
 */
export interface FirstRun {
  preset?: PresetId;
  ignition?: number;
  seed?: number;
  /** Seconds into the run to start from (a hand-off from the landing page). */
  t?: number | null;
  /** Start the building's own first fire at once. */
  play?: boolean;
}

/** The worst-place search and the fixes. */
export interface HauntRound {
  before: CandidateScore[] | null;
  after: CandidateScore[] | null;
  /** The fixes on the plan now. */
  wards: Ward[];
  /** The fixes the `after` result was searched with (its replay and its share link use these). */
  afterWards: Ward[];
  searching: 'before' | 'after' | null;
  progress: number;
  /** Places scored so far in the running (or last) search, in the order they came back. */
  tried: CandidateScore[];
  total: number;
  /** A first search stopped by Cancel: how many places it had tried. */
  stopped: number | null;
  replay: 'before' | 'after';
}

/** Twelve crowds at the same fire: each bar lands as its crowd finishes. */
export interface CrowdsRound {
  status: 'idle' | 'running' | 'cancelled' | 'done';
  landed: { k: number; lost: number }[];
  n: number;
}

interface State {
  tab: Tab;
  samples: SampleInfo[];
  planId: string | null;
  model: BuildingModel | null;
  compiled: Compiled | null;
  preset: PresetId;
  seed: number;
  /** Where the fire starts, or would: the ring stands here until one is started. */
  ignition: number;
  /** The suggested spot: the sample's own fire hint, else the most open spot of the largest room the opening view shows. */
  suggested: number;
  overrides: RunOverrides;
  /** A fire's recording. None until a fire is started: a building that has only been opened stands quiet. */
  run: RecordedRun | null;
  /**
   * The people as they stand before any fire (a run's first frame and nothing after it): drawn while nothing burns,
   * and until a first fire's run is in.
   */
  still: RecordedRun | null;
  /**
   * The simulator's way of opening a building: it stands quiet until the person starts a fire. Off on the landing
   * page, whose hero plays its fire by itself.
   */
  arriveQuiet: boolean;
  /** The fixes applied to the run on screen (the "after" replay), so the scene draws that building. */
  runWards: Ward[] | null;
  running: boolean;
  error: string | null;
  /** What failed, so the results can say so and "Try again" can redo exactly that. */
  failure: Failure | null;
  playing: boolean;
  speed: number;
  t: number;
  haunting: HauntingResult | null;
  hauntProgress: number | null;
  crowds: CrowdsRound;
  showHeat: boolean;
  topDown: boolean;
  /** The camera follows the action (fire, jams, deaths, the busiest exit) until the person takes it. */
  director: boolean;
  /** Write run links into the address bar (off on the landing page). */
  syncUrl: boolean;
  hoverGhost: number | null;
  selectedGhost: number | null;
  haunt: HauntRound;
  wardTool: Ward['kind'] | null;
  /** The placed fix being moved, while its tool is armed for the new spot. */
  wardMove: number | null;
  /** The one confirmation. `warn` is for a refusal that says why (a fire on a wall, a ward in the wrong place). */
  toast: { text: string; undo?: () => void; id: number; tone?: 'warn' } | null;
  /**
   * The building just asked for, while its plan is on its way: its tile and its entry in the list show as pressed at
   * once. Null once it is on screen, when something else was asked for instead, or when its plan could not be fetched.
   */
  picking: string | null;

  setTab(t: Tab): void;
  loadSamples(): Promise<void>;
  /**
   * Fetches a sample's plan and puts it on screen, unless something else was asked for while it was on its way (another
   * building, a plan of your own, a fire): then it never lands. Says whether it landed.
   */
  selectSample(id: string, first?: FirstRun): Promise<boolean>;
  /** The building on screen was picked again: it stays, and a plan still on its way for an older pick is no longer wanted. */
  keep(): void;
  setModel(m: BuildingModel, planId: string | null, first?: FirstRun): void;
  setPreset(p: PresetId): void;
  setSeed(s: number): void;
  setIgnition(cell: number): void;
  /** The building stands quiet: its people as they are before any fire, and the suggested spot's fire worked out behind them. */
  stand(): void;
  /** Who's inside changed, or a new crowd came in: a fire on screen is run again; with none, only the people change. */
  crowdChanged(): void;
  runSim(opts?: { autoplay?: boolean; keepHaunting?: boolean; startAt?: number | null }): Promise<void>;
  startHaunting(n?: number): Promise<void>;
  /** Stops the twelve crowds or a search that is running: nothing runs unseen. */
  haltBatches(): void;
  cancelBatch(): void;
  retry(): void;
  setPlaying(p: boolean): void;
  setSpeed(s: number): void;
  seek(t: number): void;
  setT(t: number): void;
  toggleHeat(): void;
  toggleTop(): void;
  setDirector(on: boolean): void;
  setHoverGhost(i: number | null): void;
  selectGhost(i: number | null): void;
  /** A lost person picked from the results: the camera goes to them, just after they were lost. */
  focusLost(i: number): void;
  // the worst place for a fire
  summon(which: 'before' | 'after'): Promise<void>;
  setWardTool(k: Ward['kind'] | null): void;
  startMove(i: number | null): void;
  setWards(w: Ward[]): void;
  /** `own`: the search playing its worst fire when it ends, not the person asking for it: it calls off nothing they picked. */
  replayHaunt(which: 'before' | 'after', own?: boolean): Promise<void>;
  showToast(text: string, undo?: () => void, tone?: 'warn'): void;
  /** The toast stays, without its Undo (a later change made that Undo stale). */
  dropUndo(id: number): void;
}

const initialHaunt: HauntRound = { before: null, after: null, wards: [], afterWards: [], searching: null, progress: 0, tried: [], total: 0, stopped: null, replay: 'before' };
const idleCrowds: CrowdsRound = { status: 'idle', landed: [], n: 12 };

/**
 * The latest thing asked for wins. Every pick of a building, everything that puts a building on screen, and every fire
 * that is started takes the next number; a plan that arrives for an older pick finds a newer number, and never lands.
 */
let asked = 0;
let runToken = 0;
/** Bumped whenever the twelve crowds or a search start or stop, so late results from a stopped batch are ignored. */
let batchToken = 0;
const aborted = (e: unknown) => (e as DOMException)?.name === 'AbortError';
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const sameFire = (a: RunConfig, b: RunConfig) => a.ignitionCell === b.ignitionCell && a.preset === b.preset && a.seed === b.seed;

/**
 * The people as they stand before this fire: the run's first frame and nothing after it. It takes a few milliseconds
 * on this thread, so a building has its people the moment it is opened. (Where they stand depends on the crowd and,
 * in the fire's own room, on the fire: nobody starts standing in it.)
 */
function standing(model: BuildingModel, compiled: Compiled, cfg: RunConfig): RecordedRun | null {
  try {
    return createSimulation(model, cfg, { record: true, compiled }).result();
  } catch {
    return null;
  }
}

/**
 * The suggested spot's fire, worked out behind a building that stands quiet, so starting there answers at once. One
 * worker runs fires, one at a time: a fire started somewhere else takes the worker over (`dropStandby`).
 */
let standby: { model: BuildingModel; cfg: RunConfig; done: boolean; run: Promise<RecordedRun | null>; drop(): void } | null = null;

function dropStandby(): void {
  const sb = standby;
  standby = null;
  if (!sb || sb.done) return;
  mainPool.cancel();
  sb.drop();
}

// the dev server lets a browser proof see whether the suggested spot's fire is ready
if (import.meta.env.DEV) Object.assign(globalThis, { __exitusStandby: () => (standby ? (standby.done ? 'ready' : 'working') : 'none') });

export const useStore = create<State>((set, get) => ({
  tab: 'simulate',
  samples: [],
  planId: null,
  model: null,
  compiled: null,
  preset: 'office',
  seed: 1,
  ignition: -1,
  suggested: -1,
  overrides: {},
  run: null,
  still: null,
  arriveQuiet: false,
  runWards: null,
  running: false,
  error: null,
  failure: null,
  playing: false,
  speed: 4,
  t: 0,
  haunting: null,
  hauntProgress: null,
  crowds: idleCrowds,
  showHeat: false,
  topDown: false,
  director: true,
  syncUrl: true,
  hoverGhost: null,
  selectedGhost: null,
  haunt: initialHaunt,
  wardTool: null,
  wardMove: null,
  toast: null,
  picking: null,

  setTab: (tab) => {
    get().haltBatches();
    // a toast (and its Undo) belongs to the screen it was raised on: it doesn't follow to the other one
    set((s) => ({ tab, wardTool: null, wardMove: null, ...(s.tab !== tab ? { toast: null } : {}) }));
  },

  loadSamples: async () => {
    const samples = await getJson<SampleInfo[]>(`${import.meta.env.BASE_URL}samples/index.json`);
    set({ samples });
  },

  selectSample: async (id, first) => {
    const mine = ++asked;
    set({ picking: id });
    let model: BuildingModel;
    try {
      model = parseBuildingModel(await getJson(`${import.meta.env.BASE_URL}samples/${id}/model.json`));
    } catch (e) {
      // it could not be fetched: the pressed tile goes back (unless something else has been asked for since)
      if (mine === asked) set({ picking: null });
      throw e;
    }
    // something else was asked for while this plan was on its way: it is not wanted any more
    if (mine !== asked) return false;
    get().setModel(model, id, first);
    return true;
  },

  keep: () => {
    asked++;
    if (get().picking !== null) set({ picking: null });
  },

  setModel: (model, planId, first) => {
    asked++;
    batchToken++;
    batchPool.cancel();
    // a fire still being worked out belonged to the building before
    runToken++;
    dropStandby();
    const compiled = compile(model);
    // a sample can name where its first fire starts; otherwise the most open spot of the largest room, on floor the
    // opening view shows (the worker that starts this fire as the page opens asks the same function: simulate/spot.ts)
    const suggested = suggestedSpot(model, compiled, get().samples.find((s) => s.id === planId)?.fire);
    // the simulator opens a building quiet; a link that names a fire plays it, and so does one that asks for the
    // building's own first fire (the worst place for a fire). The landing page's hero always plays.
    const plays = !get().arriveQuiet || first?.ignition !== undefined || !!first?.play;
    playhead.t = 0;
    set({
      model,
      compiled,
      planId,
      // a link names who is inside and the crowd; a run link its fire too, so the first run is that one and nothing runs twice
      preset: first?.preset ?? model.preset,
      ...(first?.seed !== undefined ? { seed: first.seed } : {}),
      ignition: first?.ignition ?? suggested,
      suggested,
      overrides: {},
      run: null,
      still: null,
      running: false,
      runWards: null,
      haunting: null,
      hauntProgress: null,
      crowds: idleCrowds,
      showHeat: false,
      t: 0,
      playing: false,
      selectedGhost: null,
      hoverGhost: null,
      haunt: initialHaunt,
      wardTool: null,
      wardMove: null,
      error: null,
      failure: null,
      picking: null,
    });
    if (plays) void get().runSim({ autoplay: true, startAt: first?.t });
    else get().stand();
  },

  stand: () => {
    const { model, compiled, suggested, preset, seed, planId } = get();
    dropStandby();
    if (!model || !compiled || suggested < 0) return set({ still: null });
    const cfg: RunConfig = { ignitionCell: suggested, preset, seed, overrides: {} };
    set({ still: standing(model, compiled, cfg) });
    // the page may have started this very fire while it opened; otherwise it starts now, behind the quiet building
    const early = takeEarly(planId);
    const work = (early ?? Promise.resolve(null)).then((r) => (r && sameFire(r.config, cfg) ? r : mainPool.run((api) => api.run(model, cfg))));
    let letGo = () => {};
    const gone = new Promise<null>((resolve) => {
      letGo = () => resolve(null);
    });
    const sb = {
      model,
      cfg,
      done: false,
      drop: () => letGo(),
      run: Promise.race([work.catch(() => null), gone]).then((r) => {
        sb.done = true;
        return r;
      }),
    };
    standby = sb;
  },

  crowdChanged: () => {
    if (onCrowdChange(fireOnScreen(get())) === 'rerun') void get().runSim();
    else get().stand();
  },

  setPreset: (preset) => {
    // the search's places and scores belong to one crowd type; the fixes on the plan stay
    get().haltBatches();
    set((s) => ({ preset, haunt: { ...s.haunt, before: null, after: null, afterWards: [], tried: [], stopped: null } }));
  },
  setSeed: (seed) => set({ seed: Math.max(0, Math.floor(seed)) >>> 0 }),
  setIgnition: (ignition) => set({ ignition }),

  runSim: async (opts) => {
    const { model, compiled, ignition, preset, seed, overrides } = get();
    if (!model) return;
    // a fire was asked for: a building picked before it, whose plan is still on its way, no longer lands over it
    asked++;
    const token = ++runToken;
    // replaying one crowd from a haunting keeps the haunting, so the bars stay to compare against
    if (!opts?.keepHaunting) get().haltBatches();
    const cfg: RunConfig = { ignitionCell: ignition, preset, seed, overrides };
    // a first fire in a quiet building: until its run is in, the people stand as this fire finds them
    const before = get();
    const still = !before.run && before.still && compiled && !sameFire(before.still.config, cfg) ? standing(model, compiled, cfg) : before.still;
    set(opts?.keepHaunting
      ? { running: true, still, error: null, failure: null, playing: false, selectedGhost: null, hoverGhost: null, showHeat: false, picking: null }
      : { running: true, still, error: null, failure: null, playing: false, selectedGhost: null, hoverGhost: null, haunting: null, crowds: idleCrowds, showHeat: false, picking: null });
    try {
      devFail('run');
      const plain = !Object.keys(overrides).length;
      let ready: RecordedRun | null = null;
      // the suggested spot's fire is worked out behind a quiet building: starting there answers at once
      const sb = standby;
      const mine = !!sb && plain && sb.model === model && sb.cfg.preset === preset && sb.cfg.seed === seed;
      if (sb && mine && sb.cfg.ignitionCell === ignition) ready = await sb.run;
      // another fire, or another crowd: what is still being worked out for the suggested spot gives up the worker
      else if (sb && (!mine || !sb.done)) dropStandby();
      if (token !== runToken) return;
      // the page may have started this very run while it opened (a run link, the landing page's hero)
      if (!ready && plain) {
        const early = takeEarly(get().planId);
        const r = early ? await early : null;
        if (r && sameFire(r.config, cfg)) ready = r;
      }
      const run = ready ?? (await mainPool.run((api) => api.run(model, cfg)));
      if (token !== runToken) return;
      // a hand-off picks up at the moment it left; a moment past the end shows the end
      const at = Math.min(run.durationS, Math.max(0, opts?.startAt ?? 0));
      playhead.t = at;
      // (the address follows what is on screen: shell/address.ts writes the run's link once it is in)
      set({ run, runWards: null, running: false, t: at, playing: (opts?.autoplay ?? true) && at < run.durationS - 0.01 });
    } catch (e) {
      if (token !== runToken) return;
      set({ running: false, error: message(e), failure: { what: 'run' } });
    }
  },

  startHaunting: async (n = 12) => {
    const { model, ignition, preset, overrides, seed } = get();
    if (!model) return;
    // the twelve crowds were asked for, as a fire is: a building picked before them, its plan still on its way, no
    // longer lands over them
    asked++;
    get().haltBatches();
    const token = ++batchToken;
    batchPool.cancel();
    set({ hauntProgress: 0, haunting: null, showHeat: false, failure: null, error: null, crowds: { status: 'running', landed: [], n }, picking: null });
    const seeds = Array.from({ length: n }, (_, i) => (seed + 1 + i * 7919) >>> 0);
    let done = 0;
    try {
      devFail('crowds');
      const pieces = await Promise.all(
        seeds.map((s, k) =>
          batchPool
            .run((api) => api.hauntOne(model, { ignitionCell: ignition, preset, seed: s, overrides }))
            .then((p: HauntingPiece) => {
              if (token === batchToken) {
                done++;
                set((st) => ({ hauntProgress: done / n, crowds: { ...st.crowds, landed: [...st.crowds.landed, { k, lost: p.ghosts.length }] } }));
              }
              return p;
            }),
        ),
      );
      if (token !== batchToken) return;
      const haunting = aggregateHaunting(model, pieces);
      set((st) => ({ haunting, hauntProgress: null, showHeat: true, crowds: { ...st.crowds, status: 'done' } }));
    } catch (e) {
      if (aborted(e) || token !== batchToken) return;
      batchToken++;
      set({ hauntProgress: null, crowds: idleCrowds, error: message(e), failure: { what: 'crowds' } });
    }
  },

  haltBatches: () => {
    const { crowds, haunt } = get();
    const crowdsRunning = crowds.status === 'running';
    const searching = haunt.searching;
    if (!crowdsRunning && !searching) return;
    batchToken++;
    batchPool.cancel();
    set((s) => ({
      hauntProgress: null,
      crowds: crowdsRunning ? { ...s.crowds, status: 'cancelled' } : s.crowds,
      // a first search that stops leaves a way to start it again; a second one falls back to what the first found
      haunt: searching ? { ...s.haunt, searching: null, stopped: searching === 'before' ? s.haunt.tried.length : null, tried: searching === 'after' ? [] : s.haunt.tried } : s.haunt,
    }));
  },

  cancelBatch: () => get().haltBatches(),

  retry: () => {
    const f = get().failure;
    if (!f) return;
    set({ failure: null, error: null });
    const r = retryFor(f);
    if (r.action === 'runSim') void get().runSim();
    else if (r.action === 'startHaunting') void get().startHaunting(12);
    else if (r.action === 'summon') void get().summon(r.round);
    else void get().replayHaunt(r.round);
  },

  setPlaying: (playing) => {
    const { run } = get();
    if (playing && run && playhead.t >= run.durationS - 0.01) playhead.t = 0;
    set({ playing });
  },
  setSpeed: (speed) => set({ speed }),
  seek: (t) => {
    playhead.t = t;
    set({ t });
  },
  setT: (t) => set({ t }),
  toggleHeat: () => set((s) => ({ showHeat: !s.showHeat })),
  toggleTop: () => set((s) => ({ topDown: !s.topDown })),
  setDirector: (director) => set({ director }),
  setHoverGhost: (hoverGhost) => set({ hoverGhost }),
  selectGhost: (selectedGhost) => {
    const { run } = get();
    if (selectedGhost !== null && run) {
      const g = run.ghosts[selectedGhost];
      if (g && playhead.t < g.timeS) {
        playhead.t = Math.min(run.durationS, g.timeS + 0.5);
        set({ t: playhead.t, playing: false });
      }
    }
    set({ selectedGhost });
  },
  focusLost: (i) => {
    const { run } = get();
    const g = run?.ghosts[i];
    if (!run || !g) return;
    playhead.t = Math.min(run.durationS, g.timeS + 0.5);
    set({ t: playhead.t, playing: false, selectedGhost: i, hoverGhost: null });
  },

  summon: async (which) => {
    const { model, preset, haunt } = get();
    if (!model) return;
    // the search was asked for, as a fire is: a building picked before it, its plan still on its way, no longer lands
    // over it
    asked++;
    if (get().picking !== null) set({ picking: null });
    get().haltBatches();
    const token = ++batchToken;
    batchPool.cancel();
    const C = compile(model);
    const wards = which === 'after' ? haunt.wards : [];
    const applied = applyWards(model, wards, C);
    const AC = compile(applied.model);
    const cells = chooseCandidates(applied.model, 24, AC);
    set((s) => ({
      failure: null,
      error: null,
      wardTool: null,
      wardMove: null,
      // the search lights the rooms it tries: the twelve crowds' heat map and its marks step aside
      showHeat: false,
      haunt: { ...s.haunt, searching: which, progress: 0, tried: [], total: cells.length, stopped: null, ...(which === 'before' ? { before: null, after: null, afterWards: [] } : {}) },
    }));
    let done = 0;
    try {
      devFail('search');
      const scores = await Promise.all(
        cells.map((cell) =>
          batchPool
            .run((api) => api.score(applied.model, preset, applied.overrides, cell, [...SEARCH_SEEDS]))
            .then((r: CandidateScore) => {
              if (token === batchToken) {
                done++;
                set((s) => ({ haunt: { ...s.haunt, progress: done / cells.length, tried: [...s.haunt.tried, r] } }));
              }
              return r;
            }),
        ),
      );
      if (token !== batchToken) return;
      const ranked = rankScores(scores);
      set((s) => ({ haunt: { ...s.haunt, [which]: ranked, ...(which === 'after' ? { afterWards: wards } : {}), searching: null, progress: 1 } }));
      await get().replayHaunt(which, true);
    } catch (e) {
      if (aborted(e) || token !== batchToken) return;
      batchToken++;
      set((s) => ({ haunt: { ...s.haunt, searching: null, tried: which === 'after' ? [] : s.haunt.tried }, error: message(e), failure: { what: 'search', round: which } }));
    }
  },

  setWardTool: (wardTool) => set({ wardTool, wardMove: null }),
  startMove: (i) => {
    const { haunt, wardMove } = get();
    if (i === null || i === wardMove || haunt.searching || !haunt.wards[i]) return set({ wardTool: null, wardMove: null });
    set({ wardTool: haunt.wards[i].kind, wardMove: i });
  },
  setWards: (wards) => set((s) => ({ haunt: { ...s.haunt, wards }, wardMove: s.wardMove !== null && s.wardMove < wards.length ? s.wardMove : null })),

  replayHaunt: async (which, own = false) => {
    const { model, haunt } = get();
    const ranked = haunt[which];
    if (!model || !ranked || !ranked.length) return;
    const worst = ranked[0];
    const wards = which === 'after' ? haunt.afterWards : [];
    const applied = which === 'after' ? applyWards(model, wards) : { model, overrides: {} };
    // asked for by the person, it is the latest thing asked for; played by a search that just ended, it is not: a
    // building picked while the search ran still lands
    if (!own) asked++;
    const token = ++runToken;
    set((s) => ({ running: true, failure: null, haunt: { ...s.haunt, replay: which }, selectedGhost: null, picking: own ? s.picking : null }));
    try {
      devFail('replay');
      const run = await mainPool.run((api) => api.run(applied.model, { ignitionCell: worst.cell, preset: get().preset, seed: worst.worstSeed, overrides: applied.overrides }));
      if (token !== runToken) return;
      playhead.t = 0;
      // the worst fire is on screen now: the twelve crowds were another fire's, so they and their heat map go
      set({ run, runWards: which === 'after' ? wards : null, running: false, t: 0, playing: true, ignition: worst.cell, haunting: null, hauntProgress: null, crowds: idleCrowds, showHeat: false });
    } catch (e) {
      if (token !== runToken) return;
      set({ running: false, error: message(e), failure: { what: 'replay', round: which } });
    }
  },

  showToast: (text, undo, tone) => set((s) => ({ toast: { text, undo, tone, id: Math.max(Date.now(), (s.toast?.id ?? 0) + 1) } })),
  dropUndo: (id) => set((s) => (s.toast && s.toast.id === id && s.toast.undo ? { toast: { ...s.toast, undo: undefined } } : {})),
}));

/** The fixes changed since the search that found the current result. */
export const fixesChanged = (h: HauntRound) => fixesKey(h.wards) !== fixesKey(h.afterWards);
