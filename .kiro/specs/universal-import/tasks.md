# Implementation Plan

- [x] 1. Drawings with known truth
- [x] 1.1 `drawLayout(layout, { pxPerM, margin, frame, windows, text })` in
  `packages/imaging/src/drawing.ts`: walls, door swings, glazed windows, lettering, sheet
  frame and title block
  - _Requirements: 3.2, 5.1, 5.2_

- [x] 2. Detector building blocks
- [x] 2.1 `components` (4/8-connected, with bounds and pixels), `fillHoles`, chamfer distance
  - _Requirements: 2.1, 2.3_
- [x] 2.2 `detectWalls` also returns the raw ink, for the window check
  - _Requirements: 3.2_

- [x] 3. `autoDetect`
- [x] 3.1 Frame removal and the building cluster
  - _Requirements: 5.1, 5.2, 5.3_
- [x] 3.2 Footprint, exits, window check, exit names and main entrance
  - _Requirements: 3.1, 3.2, 3.3_
- [x] 3.3 Room radius scan, doorways, corridors, room names and occupants
  - _Requirements: 2.1, 2.2, 2.3, 2.4_
- [x] 3.4 Scale from doorways, openings or walls, clamped, shown as the building's width
  - _Requirements: 4.1, 4.2, 4.3_
- [x]* 3.5 Write property test: any drawing becomes a simulatable building
  - **Property 1: Any drawing becomes a simulatable building**
  - **Validates: Requirements 1.1, 2.1, 3.1, 4.1**
- [x]* 3.6 Write property test: counts match the drawing
  - **Property 2: It finds what was drawn**
  - **Validates: Requirements 2.1, 2.2, 2.3, 3.1, 3.2, 3.3**
- [x]* 3.7 Write property test: scale within 15 %
  - **Property 3: Scale within 15 %**
  - **Validates: Requirements 4.1, 4.2**
- [x]* 3.8 Write property test: frame and title block change nothing
  - **Property 4: Stray marks change nothing**
  - **Validates: Requirements 5.1, 5.2**

- [x] 4. Editor
- [x] 4.1 Run `autoDetect` after wall detection and on threshold or invert changes; fill the
  editor state; keep undo working from the detected state
  - _Requirements: 1.1, 1.2_
- [x] 4.2 Fall back to the manual flow when no outline is found
  - _Requirements: 1.4_

- [ ] 5. Checkpoint
  - Run `npm run test:prop`; time the Detector on the three sample drawings and a 2400 px
    plan (Requirement 1.3); try five real plans by hand and note what fooled it.
