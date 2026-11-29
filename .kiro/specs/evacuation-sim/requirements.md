# Requirements Document

## Introduction

The evacuation simulation takes a `BuildingModel`, an ignition point and a seed, and
plays out fire spread, smoke, and occupants trying to leave. Occupants who absorb too
much smoke or heat become ghosts that stay where they stopped, each with a cause and a
one-line epitaph. A "haunting" runs many seeds and stacks the ghosts and crowd density
into a chokepoint map. Everything runs in the browser and is deterministic, so any run
can be replayed and shared.

Modelling choices are fixed in `.kiro/steering/simulation-model.md`. Parameter values
are illustrative, not calibrated fire engineering data.

## Glossary

- **Simulator**: the `packages/sim` engine.
- **Viewer**: the 3D view, timeline and panels in `apps/web/src/viewer`.
- **Run**: one simulation of one model, ignition point, parameter preset and seed.
- **Haunting**: a batch of runs with different seeds and the same ignition point.
- **Ghost**: an occupant whose exposure dose reached 1.
- **Cause**: a reason code attached to a ghost (see steering).
- **Epitaph**: a one-line text chosen from templates for a ghost's causes.

## Requirements

### Requirement 1: Starting a run

**User Story:** As a fire warden, I want to choose where the fire starts, so that I can
brief people on a realistic scenario.

#### Acceptance Criteria

1. WHEN a valid BuildingModel is loaded THE Viewer SHALL let the user click any walkable
   cell to set the ignition point.
2. THE Viewer SHALL let the user pick a building preset (office, residential at night,
   attraction) and a seed, with a "random seed" button.
3. WHEN the user presses Run THE Simulator SHALL place each room's occupants at random
   walkable positions in that room using the seed.
4. IF the ignition point is a wall or outside the building THEN THE Viewer SHALL refuse
   it and explain why.

### Requirement 2: Fire and smoke

**User Story:** As a viewer, I want fire and smoke to spread believably, so that the
results feel earned.

#### Acceptance Criteria

1. THE Simulator SHALL spread fire as a cellular automaton with states unburnt, burning
   and burnt, and SHALL never return a cell to an earlier state.
2. THE Simulator SHALL never spread fire through wall cells.
3. WHILE a door is closed THE Simulator SHALL block fire through it until its rating time
   has passed, and SHALL pass only a small leak fraction of smoke through it.
4. THE Simulator SHALL keep every smoke value between 0 and 1 and SHALL vent smoke at
   exits.

### Requirement 3: Occupant behaviour

**User Story:** As an architecture student, I want occupants to behave like people, not
like water, so that the results teach something.

#### Acceptance Criteria

1. THE Simulator SHALL delay each occupant's start by a pre-movement time sampled from
   the preset's log-normal distribution.
2. WHEN smoke at an occupant's position exceeds the cue level, or fire is burning in
   their room, THE Simulator SHALL end that occupant's pre-movement delay immediately.
3. THE Simulator SHALL make a share of occupants prefer the main entrance, penalising
   other exits by a familiarity factor.
4. THE Simulator SHALL give a small share of occupants a "going back" behaviour that
   returns them to their start room for 10–30 s before they head out.
5. THE Simulator SHALL slow occupants in smoke and SHALL re-evaluate exit choice every
   2 s, counting path length, crowding at the exit and familiarity.
6. THE Simulator SHALL keep occupants out of wall cells and burning cells.

### Requirement 4: Ghosts

**User Story:** As a haunted attraction builder, I want to see exactly where and why
people got stuck, so that I know what to change.

#### Acceptance Criteria

1. WHEN an occupant's exposure dose reaches 1 THE Simulator SHALL turn them into a ghost
   at their current position and record the time.
2. THE Simulator SHALL attach at least one cause to every ghost, using the rules in the
   steering document.
3. THE Simulator SHALL pick an epitaph for every ghost from the templates for its
   causes, using the run's seeded random generator.
4. WHEN the user hovers or taps a ghost THE Viewer SHALL show its epitaph, causes, and
   time of death in the run.
5. THE Viewer SHALL never show ghosts with gore, injuries or real names.

### Requirement 5: Viewing a run

**User Story:** As a viewer, I want to watch, pause and scrub through the evacuation,
so that I can study the key moments.

#### Acceptance Criteria

1. THE Viewer SHALL render walls, doors, exits, occupants, fire, smoke and ghosts in 3D
   with an orbit camera and a top-down toggle.
2. THE Viewer SHALL offer play, pause, speeds 1×, 4× and 16×, and a scrubbable timeline.
3. THE Viewer SHALL mark key moments on the timeline: ignition, first ghost, first jam
   (density ≥ 3.5 people/m² for 10 s), last person out.
4. THE Viewer SHALL show live counts: waiting, moving, out, ghosts.
5. THE Viewer SHALL keep 60 fps with 300 occupants on a mid-range laptop.
6. WHERE the user prefers reduced motion THE Viewer SHALL disable camera moves, flicker
   and ghost bobbing.

### Requirement 6: Haunting (many runs)

**User Story:** As a fire warden, I want results across many runs, so that one lucky or
unlucky seed doesn't mislead me.

#### Acceptance Criteria

1. WHEN the user starts a haunting THE Simulator SHALL run N seeds (default 12, max 50)
   in a pool of Web Workers without blocking the UI.
2. THE Viewer SHALL show progress and let the user cancel.
3. WHEN the haunting finishes THE Viewer SHALL show all ghosts from all runs at their
   positions, a crowd-density heatmap, and the top three chokepoints with their most
   common cause.
4. THE Viewer SHALL show summary statistics: median and worst ghost count, median and
   worst time for the last person out.

### Requirement 7: Determinism and sharing

**User Story:** As a user, I want to share a run, so that others see exactly what I saw.

#### Acceptance Criteria

1. THE Simulator SHALL produce identical results for the same model, ignition point,
   preset, parameters and seed in the same browser engine.
2. THE Viewer SHALL encode sample-plan runs (plan id, ignition, preset, seed) in the URL.
3. WHEN a shared URL is opened THE Viewer SHALL re-run the simulation and show the same
   result.

### Requirement 8: Honesty

**User Story:** As the team, we want nobody to mistake this for a safety tool, so that
we don't mislead anyone.

#### Acceptance Criteria

1. THE Viewer SHALL show a persistent footer: "For drill awareness and entertainment.
   Not a fire engineering or code compliance tool."
2. THE Viewer SHALL label parameter presets as illustrative.

### Requirement 9: Performance

**User Story:** As a judge, I want results quickly, so that I keep exploring.

#### Acceptance Criteria

1. THE Simulator SHALL complete a 300-second run of the reference plan (30 m × 20 m,
   100 occupants) in under 2 seconds in a single worker on a mid-range laptop.
2. THE Simulator SHALL stop a run when everyone is out or a ghost, or at 900 seconds of
   simulated time, whichever comes first.
