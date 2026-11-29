/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import type { BuildingModel, PresetId, RecordedRun, RunConfig, RunOverrides } from '@exitus/model';
import { compile, runToEnd, scoreCandidate, type CandidateScore } from '@exitus/sim';
import { compileCache } from './cache.ts';
import { suggestedSpot } from '../simulate/spot.ts';

/** This worker's compiled building, for as long as it is asked for the very same building (sim/cache.ts). */
const compiledFor = compileCache(compile);

export type HauntingPiece = Pick<RecordedRun, 'config' | 'ghosts' | 'densityAccum' | 'outCount' | 'lastOutS' | 'durationS'>;

const api = {
  run(model: BuildingModel, cfg: RunConfig): RecordedRun {
    const r = runToEnd(model, cfg, { record: true, compiled: compiledFor(model) });
    return Comlink.transfer(r, [r.xs.buffer, r.ys.buffer, r.states.buffer, r.fireChanges.buffer, r.densityAccum.buffer, ...r.smokeFrames.map((f) => f.buffer)]);
  },
  /**
   * A building's first run, at its suggested spot: the sample's own hint (a point in metres) when it has one. The
   * store asks the same function for the spot (simulate/spot.ts), so this is the very fire it stands by with.
   */
  runSuggested(model: BuildingModel, hint: [number, number] | null, preset: PresetId, seed: number): RecordedRun | null {
    const c = compiledFor(model);
    const cell = suggestedSpot(model, c, hint);
    if (cell < 0) return null;
    const r = runToEnd(model, { ignitionCell: cell, preset, seed, overrides: {} }, { record: true, compiled: c });
    return Comlink.transfer(r, [r.xs.buffer, r.ys.buffer, r.states.buffer, r.fireChanges.buffer, r.densityAccum.buffer, ...r.smokeFrames.map((f) => f.buffer)]);
  },
  hauntOne(model: BuildingModel, cfg: RunConfig): HauntingPiece {
    const r = runToEnd(model, cfg, { compiled: compiledFor(model) });
    const piece: HauntingPiece = { config: r.config, ghosts: r.ghosts, densityAccum: r.densityAccum, outCount: r.outCount, lastOutS: r.lastOutS, durationS: r.durationS };
    return Comlink.transfer(piece, [r.densityAccum.buffer]);
  },
  score(model: BuildingModel, preset: PresetId, overrides: RunOverrides, cell: number, seeds: number[]): CandidateScore {
    return scoreCandidate(model, preset, overrides, cell, seeds, compiledFor(model));
  },
};

export type SimApi = typeof api;
Comlink.expose(api);
