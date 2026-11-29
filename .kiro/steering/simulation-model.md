---
inclusion: fileMatch
fileMatchPattern: ["packages/sim/**/*.ts", "packages/model/**/*.ts"]
---

# Simulation model reference

Loaded when editing simulation or model code. These are the agreed modelling choices;
change them only by updating this file and `evacuation-sim/design.md` together.

## Grids
- **Navigation grid:** 0.25 m cells. Walls, doors, exits, rooms are rasterised here.
- **Fire/smoke grid:** 0.5 m cells, each covering 2 × 2 navigation cells.
- A navigation cell is walkable if it is not a wall and its fire cell is not `burning`.
- Door cells are always walkable, open or closed: people open doors. A door's state
  only changes how fire and smoke pass through it.

## Fire (cellular automaton, step every 0.5 s)
- States: `unburnt → burning → burnt`. Never backwards.
- A burning cell ignites each 4-neighbour unburnt flammable cell with probability
  `pSpread × fuel(cell)` per step. Walls are not flammable. Closed doors block spread
  until `doorRatingS` has elapsed since the neighbour started burning.
- A burning cell becomes `burnt` after `burnDurationS`.

## Smoke (scalar 0..1 per fire cell, step every 0.5 s)
- Source: each burning cell adds `smokeSourcePerS × dt`.
- Diffusion: explicit, `D × dt / dx² ≤ 0.25` for stability. Closed doors pass only
  `doorLeak` of the flux. Exits vent: smoke there decays by `ventRatePerS`.
- Clamp to [0, 1] after each step.

## Navigation
- One distance field per exit, Dial's algorithm on the navigation grid with integer
  costs 10 (orthogonal) and 14 (diagonal). No corner cutting through walls.
- Recompute an exit's field only when walkability changed near it, at most every 5 s
  of simulated time.

## Occupants (step every 0.05 s)
- Simplified social force: drive toward the chosen exit along the negative field
  gradient; repulsion from neighbours (spatial hash, 1 m buckets) and from walls.
  Radius 0.22 m. Unimpeded speed sampled from a normal distribution, mean 1.3 m/s,
  sd 0.2, clamped 0.6–1.8.
- **Pre-movement delay:** sampled log-normal per building preset (office, residential
  night, attraction). Cut short when smoke at the occupant exceeds `cueSmoke` or fire
  is burning in the same room.
- **Exit familiarity:** a share of occupants prefers the exit marked "main entrance".
  Exit cost = path length × (1 + β) for non-familiar exits. Exit signs set β to 0 for
  occupants in their zone.
- **Going back:** with probability `pReturn`, an occupant first walks back to their
  start room for 10–30 s ("the laptop").
- Smoke slows walking: `speed × max(0.3, 1 − kSmokeSlow × smoke)`.
- Re-evaluate exit choice every 2 s with hysteresis (switch only if 15 % better),
  including a crowd term: people within 3 m of the exit ÷ exit width.
- Steering follows the steepest-descent chain up to 4 cells ahead and aims at the
  farthest cell still in straight-line view, so it never steers into a corner it
  can't see past.
- Deadlock breaker: an occupant who wants to move but hasn't for 1 s sidesteps for
  1.5 s, to the right first, to the left on the next attempt (head-on doorway
  standoffs).
- Pre-movement delays are capped at 600 s so the log-normal tail can't outlast a run.
- Nobody is placed in the ignition cell.

## Exposure and ghosts
- Dose rate = `max(0, smoke − smokeSafe) × kSmokeDose` + heat term when a 4-neighbour
  fire cell is burning. Standing in a burning cell sets dose to 1.
- An occupant becomes a ghost when dose ≥ 1. Ghost is terminal and stays at that
  position. Evacuated is terminal too.

## Causes (assigned at ghost time, one or more)
| Cause | Rule |
|---|---|
| `LATE_START` | pre-movement delay in the top 20 % for this run |
| `FAMILIAR_EXIT` | chose the familiar exit while another reachable exit was ≥ 30 % shorter |
| `CROWD` | spent ≥ 20 s at local density ≥ 3.5 people/m² |
| `WENT_BACK` | had the going-back behaviour |
| `CUT_OFF` | their chosen exit's route became blocked by fire |
| `TRAPPED` | no exit reachable at ghost time |
| `SMOKE` | fallback when none of the above applies |

Rooms whose label contains corridor, hallway, stair(s) or landing (whole word) are
circulation space: lower fuel, and sampled separately by the poltergeist. "Hall of
Mirrors" and "Assembly Hall" are rooms.

Epitaphs are picked from a template list per cause with the run's seeded RNG.

All parameter values are **illustrative presets**, not calibrated fire engineering
data. Keep them in `packages/sim/src/presets.ts` with that comment at the top.
