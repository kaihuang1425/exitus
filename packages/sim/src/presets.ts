/*
 * ILLUSTRATIVE PRESETS — NOT CALIBRATED FIRE ENGINEERING DATA.
 * These values are chosen so the simulation behaves plausibly and teaches the right
 * intuitions (late starts, familiar exits, bottlenecks). They are not suitable for
 * design, compliance, or any safety decision.
 */
import type { PresetId } from '@exitus/model';

export interface Params {
  dt: number;
  maxTimeS: number;
  // fire
  fireStepS: number;
  pSpread: number;
  burnDurationS: number;
  doorRatingS: { normal: number; fire: number };
  corridorFuel: number;
  // smoke
  smokeSourcePerS: number;
  smokeCoef: number; // D·dt/dx² per substep, must be ≤ 0.25
  smokeSubsteps: number;
  doorLeak: number;
  ventRatePerS: number;
  // occupants
  radiusM: number;
  speedMean: number;
  speedSd: number;
  speedMin: number;
  speedMax: number;
  tauS: number;
  preMedianS: number;
  preSigma: number;
  cueSmoke: number;
  shareFamiliar: number;
  beta: number;
  pReturn: number;
  returnAfterS: [number, number];
  dwellS: [number, number];
  kSmokeSlow: number;
  minSpeedFactor: number;
  exitReevalS: number;
  hysteresis: number;
  crowdRadiusM: number;
  flowPerMPerS: number;
  // social force
  repA: number;
  repRangeM: number;
  contactK: number;
  wallA: number;
  wallRangeM: number;
  // exposure
  smokeSafe: number;
  kSmokeDose: number;
  heatDosePerS: number;
  // crowding
  jamDensity: number;
  jamHoldS: number;
  crowdCauseS: number;
  densityAccumMin: number;
  // navigation
  fieldRecomputeS: number;
}

const base: Params = {
  dt: 0.05,
  maxTimeS: 900,
  fireStepS: 0.5,
  pSpread: 0.035,
  burnDurationS: 300,
  doorRatingS: { normal: 120, fire: 600 },
  corridorFuel: 0.5,
  smokeSourcePerS: 0.6,
  smokeCoef: 0.22,
  smokeSubsteps: 10,
  doorLeak: 0.04,
  ventRatePerS: 0.6,
  radiusM: 0.22,
  speedMean: 1.3,
  speedSd: 0.2,
  speedMin: 0.6,
  speedMax: 1.8,
  tauS: 0.5,
  preMedianS: 30,
  preSigma: 0.6,
  cueSmoke: 0.12,
  shareFamiliar: 0.6,
  beta: 0.8,
  pReturn: 0.1,
  returnAfterS: [4, 10],
  dwellS: [10, 30],
  kSmokeSlow: 0.7,
  minSpeedFactor: 0.3,
  exitReevalS: 2,
  hysteresis: 0.85,
  crowdRadiusM: 3,
  flowPerMPerS: 1.3,
  repA: 4,
  repRangeM: 0.75,
  contactK: 40,
  wallA: 6,
  wallRangeM: 0.32,
  smokeSafe: 0.15,
  kSmokeDose: 0.022,
  heatDosePerS: 0.12,
  jamDensity: 3.5,
  jamHoldS: 10,
  crowdCauseS: 15,
  densityAccumMin: 2,
  fieldRecomputeS: 5,
};

export const PRESETS: Record<PresetId, Params> = {
  office: { ...base },
  'residential-night': { ...base, preMedianS: 90, preSigma: 0.6, shareFamiliar: 0.9, beta: 0.6, pReturn: 0.15 },
  attraction: { ...base, preMedianS: 12, preSigma: 0.5, shareFamiliar: 0.8, beta: 1.0, pReturn: 0.04 },
};

export const PRESET_LABELS: Record<PresetId, string> = {
  office: 'Office (daytime)',
  'residential-night': 'Home at night',
  attraction: 'Haunted attraction',
};
