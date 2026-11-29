# Implementation Plan

- [ ] 1. Simulation foundations
- [x] 1.1 `rng.ts` (xoshiro128**), `grid.ts`, `presets.ts` with the "illustrative" header
  - _Requirements: 7.1, 8.2_
- [x] 1.2 Shared test generator: small valid BuildingModels (rooms, corridors, doors, 1–3 exits)
  - Used by every property test in this spec
  - _Requirements: 1.3_

- [ ] 2. Fire and smoke
- [x] 2.1 `fire.ts`: automaton, fuel, door rating timers
  - _Requirements: 2.1, 2.2, 2.3_
- [x]* 2.2 Write property tests for fire
  - **Property 3: Fire only moves forward**
  - **Property 4: Walls stop fire; closed doors hold until their rating**
  - **Validates: Requirements 2.1, 2.2, 2.3**
- [x] 2.3 `smoke.ts`: source, diffusion with stability check, door leak, venting, clamp
  - _Requirements: 2.3, 2.4_
- [x]* 2.4 Write property test for smoke
  - **Property 5: Smoke stays in range**
  - **Validates: Requirements 2.4**

- [ ] 3. Navigation
- [x] 3.1 `fields.ts`: Dial's algorithm per exit, no corner cutting, dirty-region recompute
  - _Requirements: 3.5_
- [x]* 3.2 Write property test for distance fields
  - **Property 8: Distance fields are consistent**
  - **Validates: Requirements 3.5**

- [ ] 4. Occupants
- [x] 4.1 Placement per room from the seed; state machine; pre-movement and cue rules
  - _Requirements: 1.3, 3.1, 3.2_
- [x] 4.2 Exit choice with familiarity, crowd term, hysteresis; going-back behaviour
  - _Requirements: 3.3, 3.4, 3.5_
- [x] 4.3 Social force with `spatial-hash.ts`; smoke slow-down; axis-separated collision
  - _Requirements: 3.5, 3.6_
- [x]* 4.4 Write property tests for occupants
  - **Property 1: Occupant conservation**
  - **Property 2: Nobody in walls or fire**
  - **Property 6: Terminal states are terminal**
  - **Validates: Requirements 1.3, 3.6, 4.1**
- [x]* 4.5 Write property test for liveness without fire
  - **Property 10: Without fire, everyone gets out**
  - **Validates: Requirements 3.5, 9.2**

- [ ] 5. Exposure, ghosts and epitaphs
- [x] 5.1 `exposure.ts`: dose, ghost conversion, cause rules from steering
  - _Requirements: 4.1, 4.2_
- [x] 5.2 `epitaphs.ts`: at least 6 templates per cause, ≤ 60 characters, tone per product steering
  - _Requirements: 4.3, 4.5_
- [x]* 5.3 Write property test for ghosts
  - **Property 9: Every ghost is explained**
  - **Validates: Requirements 4.2, 4.3**

- [ ] 6. Run orchestration
- [x] 6.1 `createSimulation` / `runToEnd`, fixed step order, events, end conditions
  - _Requirements: 7.1, 9.2_
- [x]* 6.2 Write property test for determinism
  - **Property 7: Determinism**
  - **Validates: Requirements 7.1, 7.3**
- [x] 6.3 Benchmark script; meet the 2 s budget on the reference plan
  - Profile before optimising; likely hot spots are fields and the spatial hash
  - _Requirements: 9.1_
- [ ] 6.4 Golden-run summaries for the three samples
  - _Requirements: 7.1_

- [ ] 7. Checkpoint: run all tests, then review a few runs in a quick debug canvas
  - Ask the user whether the behaviour looks believable before building the 3D viewer

- [ ] 8. Viewer
- [x] 8.1 Worker bridge (Comlink), frame storage, ignition picker, preset and seed controls
  - _Requirements: 1.1, 1.2, 1.4_
- [x] 8.2 Scene: greedy-meshed walls, doors, exit glow, instanced occupants, top-down toggle
  - _Requirements: 5.1_
- [x] 8.3 Smoke plane shader, fire tiles and lights, ghost sprites with epitaph tooltips
  - _Requirements: 4.4, 5.1_
- [x] 8.4 Timeline: play/pause, 1×/4×/16×, scrub, key-moment markers, live counts
  - _Requirements: 5.2, 5.3, 5.4_
- [x] 8.5 Reduced motion, keyboard access for timeline and ghosts, honesty footer
  - _Requirements: 5.6, 8.1, 8.2_
- [ ] 8.6 Hold 60 fps with 300 occupants (instancing, no per-frame allocations)
  - _Requirements: 5.5_

- [ ] 9. Haunting
- [x] 9.1 Worker pool (4), progress, cancel
  - _Requirements: 6.1, 6.2_
- [x] 9.2 Aggregate ghosts and density; top-3 chokepoints with most common cause; stats
  - _Requirements: 6.3, 6.4_
- [x] 9.3 Heatmap layer with colour-blind-safe scale
  - _Requirements: 6.3_

- [x] 10. Sharing
  - URL state for sample runs; re-run on open; unknown-sample fallback
  - _Requirements: 7.2, 7.3_

- [ ] 11. Playwright smoke test: open a sample, run, see at least one ghost tooltip
  - _Requirements: 4.4, 5.1_
