# Design Document: Evacuation simulation

## Overview

A fixed-step, seeded simulation in `packages/sim` with three coupled layers: a fire and
smoke grid (0.5 m), navigation distance fields (0.25 m), and occupants moved by a
simplified social force. The simulator emits snapshots for the viewer and events for
the timeline and trailer. The viewer is a react-three-fiber scene fed by snapshots from
a worker. A haunting runs many seeds in a worker pool and aggregates ghosts and density.

Modelling details live in `.kiro/steering/simulation-model.md`; this document covers
structure, interfaces and data.

## Architecture

```mermaid
flowchart TB
  subgraph Worker[Simulation worker]
    I[init: model, ignition, preset, seed] --> L{step loop dt = 0.05 s}
    L --> FS[fire + smoke every 0.5 s]
    L --> NAV[distance fields when walkability changes, ≤ every 5 s]
    L --> OCC[occupants: choose exit, social force, dose]
    OCC --> GH[ghosts + causes + epitaphs]
    L --> SNAP[snapshot every 0.25 s]
    L --> EV[events]
  end
  SNAP --> RB[Ring buffer of snapshots]
  EV --> TL[Timeline markers]
  RB --> SCENE[R3F scene]
  subgraph Pool[Haunting pool: 4 workers]
    P1[run seed k] --> AGG[aggregate ghosts + density]
  end
  AGG --> HM[Heatmap + chokepoints]
```

## Components and Interfaces

### Simulator API (`packages/sim`)
```ts
interface RunConfig {
  model: BuildingModel;
  ignitionCell: number;            // index on the 0.5 m fire grid
  preset: PresetId;
  seed: number;                    // uint32
  overrides?: Partial<Params>;     // used by Haunt mode wards
  maxTimeS?: number;               // default 900
}

interface Simulation {
  step(): void;                    // advance dt = 0.05 s
  readonly timeS: number;
  readonly done: boolean;
  snapshot(): Snapshot;
  drainEvents(): SimEvent[];
}

function createSimulation(cfg: RunConfig): Simulation;
function runToEnd(cfg: RunConfig, opts?: { snapshotEveryS?: number }): RunResult;
```

### Modules
| Module | Responsibility |
|---|---|
| `rng.ts` | xoshiro128** PRNG; `next()`, `normal()`, `logNormal()`, `pick()` |
| `grid.ts` | index ↔ (x, y), neighbours, fire-cell ↔ nav-cell mapping |
| `fire.ts` | cellular automaton, door rating timers |
| `smoke.ts` | source, diffusion with door leak, venting, clamp |
| `fields.ts` | Dial's algorithm per exit; dirty-region tracking; gradient lookup |
| `occupants.ts` | state machine, exit choice, social force, smoke slow-down |
| `spatial-hash.ts` | 1 m buckets for neighbour queries |
| `exposure.ts` | dose accumulation, ghost conversion, cause assignment |
| `epitaphs.ts` | templates per cause, seeded selection, max 60 characters |
| `presets.ts` | illustrative parameter sets (comment says so) |
| `haunting.ts` | runs N seeds, merges ghosts, density accumulation |

### Step order (fixed, every 0.05 s)
1. Every 10th step: fire update, then smoke update.
2. Mark distance fields dirty where walkability changed; recompute dirty fields if 5 s
   have passed since that field's last recompute.
3. For each occupant in id order: update state timers, choose exit (every 2 s),
   compute social force, integrate velocity.
4. Collision resolution: move along x, and if the new cell is a wall or burning, undo the
   x move; then the same for y. This guarantees occupants never enter walls even when
   forces push them.
5. Exposure: add dose; convert to ghost at dose ≥ 1 (same step, so nobody stands alive
   in a burning cell).
6. Emit events; store frames on their schedule.

### Occupant state machine
```mermaid
stateDiagram-v2
  [*] --> Waiting
  Waiting --> Moving: delay over or cue
  Moving --> GoingBack: hasGoingBack, 4–10 s after setting off
  GoingBack --> Moving: 10–30 s back in start room
  Moving --> Out: reached exit cell
  Waiting --> Ghost: dose ≥ 1
  GoingBack --> Ghost: dose ≥ 1
  Moving --> Ghost: dose ≥ 1
  Out --> [*]
  Ghost --> [*]
```

### Viewer (`apps/web/src/viewer`)
- **Walls:** wall cells merged into boxes by greedy meshing, one merged geometry,
  2.7 m tall, cut-away top so the camera sees in.
- **Occupants:** one `InstancedMesh` of low-poly capsules; colour by state (waiting:
  pale, moving: warm white, out: hidden, ghost: separate instanced mesh).
- **Smoke:** one plane at 2.0 m with a `DataTexture` (fire-grid resolution) updated
  from snapshots; fragment shader adds animated noise so it looks wispy, alpha from
  density. Cheap and readable from above.
- **Fire:** emissive instanced tiles on burning cells plus up to 8 flickering point
  lights clustered by region (flicker from a seeded table, not `Math.random`).
- **Ghosts:** translucent sprite with fresnel glow, gentle bob (off for reduced motion),
  epitaph tooltip on hover or tap.
- **Heatmap:** ground-plane texture of accumulated density, perceptually uniform
  colour scale that works for colour-blind viewers.
- **Timeline:** occupant frames every 0.25 s (≤ 4.5 KB each at 500 occupants), fire as
  a list of cell state changes with times, smoke frames every 2 s (Uint8, ≤ 26 KB at the
  80 m size limit). Worst case for a 900 s run is about 28 MB; a typical sample plan
  (100 occupants, 300 s) is about 1 MB. Scrubbing reads the nearest frames and
  interpolates positions and smoke.

## Data Models

```ts
type OccState = 'waiting' | 'goingBack' | 'moving' | 'out' | 'ghost';

interface Snapshot {
  timeS: number;
  occ: { x: Float32Array; y: Float32Array; state: Uint8Array };  // metres
  fire: Uint8Array;            // 0 unburnt, 1 burning, 2 burnt, per fire cell
  smoke: Uint8Array;           // 0..255 quantised
}

type Cause = 'LATE_START' | 'FAMILIAR_EXIT' | 'CROWD' | 'WENT_BACK' | 'CUT_OFF' | 'TRAPPED';

interface Ghost { occId: number; x: number; y: number; timeS: number; causes: Cause[]; epitaph: string; }

type SimEvent =
  | { t: number; kind: 'ignition'; cell: number }
  | { t: number; kind: 'firstGhost'; occId: number }
  | { t: number; kind: 'jam'; x: number; y: number }
  | { t: number; kind: 'lastOut'; occId: number }
  | { t: number; kind: 'end'; reason: 'allResolved' | 'timeLimit' };

interface RunResult {
  config: RunConfig; ghosts: Ghost[]; events: SimEvent[];
  outCount: number; lastOutS: number | null;
  densityAccum: Float32Array;  // person-seconds per nav cell at density ≥ 2 /m²
}
```

## Correctness Properties

*Checked with fast-check over generated small buildings (rectangular rooms joined by
corridors and doors, 1–3 exits, 1–60 occupants), random ignition cells and seeds.*

**Property 1: Occupant conservation**
*For any* run and any step, waiting + goingBack + moving + out + ghost SHALL equal the
initial occupant count.
**Validates: Requirements 1.3, 4.1**

**Property 2: Nobody in walls or fire**
*For any* run and any step, no occupant's position SHALL lie in a wall cell, and no
occupant other than a ghost SHALL lie in a burning cell.
**Validates: Requirements 3.6**

**Property 3: Fire only moves forward**
*For any* run and any two steps t1 < t2, each fire cell's state at t2 SHALL be greater
than or equal to its state at t1 (unburnt < burning < burnt).
**Validates: Requirements 2.1**

**Property 4: Walls stop fire; closed doors hold until their rating**
*For any* run, no wall cell SHALL ever burn, and a cell behind a closed door SHALL NOT
ignite through that door before the rating time has passed.
**Validates: Requirements 2.2, 2.3**

**Property 5: Smoke stays in range**
*For any* run and any step, every smoke value SHALL be a finite number in [0, 1].
**Validates: Requirements 2.4**

**Property 6: Terminal states are terminal**
*For any* run, an occupant that is out or a ghost SHALL never change state or position
again.
**Validates: Requirements 4.1**

**Property 7: Determinism**
*For any* run config, two independent runs SHALL produce byte-identical ghost lists,
events and final snapshots.
**Validates: Requirements 7.1, 7.3**

**Property 8: Distance fields are consistent**
*For any* grid and exit, the exit's cells SHALL have distance 0; every other reachable
cell c SHALL have d(c) = min over walkable neighbours n of d(n) + cost(c, n), with cost
10 orthogonal and 14 diagonal; and the unreachable cells SHALL be exactly those a plain
BFS from the exit cannot reach.
**Validates: Requirements 3.5**

**Property 9: Every ghost is explained**
*For any* run, every ghost SHALL have at least one cause and a non-empty epitaph of at
most 60 characters.
**Validates: Requirements 4.2, 4.3**

**Property 10: Without fire, everyone gets out**
*For any* generated building whose doors are at least 0.8 m wide and whose rooms all
reach an exit, a run with fire disabled SHALL end with every occupant out before 900 s.
**Validates: Requirements 3.5, 9.2**

## Error Handling

| Situation | Behaviour |
|---|---|
| Worker crashes mid-run | Viewer shows "The spirits lost the thread", offers retry with same seed |
| Run hits 900 s | End event `timeLimit`; remaining occupants shown as "still inside", not ghosts |
| NaN detected in a step (debug builds) | Throw with step number and seed for reproduction |
| Haunting cancelled | Partial results discarded; UI returns to single-run view |
| Shared URL references unknown sample | Message and fallback to sample picker |

## Testing Strategy

- **Property tests:** Properties 1–10 in `packages/sim/**/*.prop.test.ts`. A shared
  generator builds small valid BuildingModels so tests stay fast (< 100 ms per case).
- **Example tests:** a corridor with one exit and one door (hand-checked counts); a
  closed fire door that holds; a familiar exit far away vs. a near unfamiliar exit.
- **Golden runs:** for each sample plan and a fixed seed, commit a summary (ghost count,
  last-out time, causes histogram). A change that moves these must be deliberate.
- **Benchmark:** `npm run bench` times the reference plan; fails if > 2 s on CI
  hardware with a 2× allowance.
- **Behaviour sanity (manual, recorded in docs):** density at a single narrow exit forms
  an arch; faster desired speed doesn't always mean faster evacuation at a bottleneck.
