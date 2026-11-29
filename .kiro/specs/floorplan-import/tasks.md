# Implementation Plan

- [x] 1. Set up the monorepo
  - npm workspaces: `apps/web`, `packages/model`, `packages/imaging`, `packages/sim`
  - Vite + React + TypeScript strict in `apps/web`; Vitest and fast-check at the root
  - Scripts: `test`, `test:prop`, `build`, `lint`
  - MIT `LICENSE`, `.kiro/` committed and not ignored
  - _Requirements: 5.4_

- [ ] 2. Define the BuildingModel
- [x] 2.1 Implement `CellRuns` encode/decode and `BuildingModelSchema` (zod) with size limits
  - _Requirements: 5.4, 8.3_
- [x]* 2.2 Write property test for run-length encoding
  - **Property 6: Run-length encoding round trip**
  - **Validates: Requirements 5.4**
- [x]* 2.3 Write property test for model serialisation
  - **Property 1: Model serialisation round trip**
  - **Validates: Requirements 5.4, 8.3**

- [ ] 3. Implement imaging primitives in `packages/imaging`
- [x] 3.1 `toGrey`, `otsuThreshold`, `binarise`, `estimateStrokeWidth`
  - _Requirements: 2.1, 2.2_
- [x] 3.2 `open`, `close` with separable square kernels (two 1-D passes) for speed
  - _Requirements: 2.2, 2.3_
- [x]* 3.3 Write property tests for morphology
  - **Property 2: Opening never adds wall**
  - **Property 3: Closing never removes wall**
  - **Validates: Requirements 2.2, 2.3**
- [ ] 3.4 Run detection in a Web Worker (Comlink); measure on a 4000 × 4000 image (≤ 3 s)
  - For now: runs on the main thread after downscaling to 2400 px on the long side (`apps/web/src/import/load.ts`)
  - _Requirements: 1.1, 2.5_

- [x] 4. Build file loading
  - PNG/JPEG via `createImageBitmap`; PDF page 1 via pdf.js at 200 DPI
  - Size and type checks with specific errors; previous plan untouched on failure
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [ ] 5. Build the correction editor
- [x] 5.1 Layered canvas with pan/zoom (pointer events, pinch on touch)
  - _Requirements: 2.4, 4.4_
- [x] 5.2 Command-pattern history with undo/redo (cap 100)
  - _Requirements: 4.3_
- [x]* 5.3 Write property test for undo/redo
  - **Property 4: Undo restores state**
  - **Validates: Requirements 4.3**
- [x] 5.4 Tools: paint/erase wall, door (normal/fire, open/closed), exit, main entrance
  - _Requirements: 4.1, 4.5_
- [x] 5.5 Room flood fill with area in m² and occupant proposal from preset density
  - _Requirements: 4.2_
- [x] 5.6 Scale tool (metres or feet); warn under 4 m, refuse over 80 m
  - _Requirements: 3.1, 3.2, 3.3, 3.4_
- [x] 5.7 Threshold slider and "invert" action with live overlay
  - _Requirements: 2.4, 2.5_

- [ ] 6. Rasterise and validate
- [x] 6.1 Pixel state → 0.25 m navigation grid (40 % coverage rule; door/exit segments carved)
  - _Requirements: 5.4_
- [x] 6.2 Validator: exits present, one main entrance, reachability, boundary check
  - _Requirements: 5.1, 5.2, 5.3_
- [x]* 6.3 Write property test for the validator
  - **Property 5: Validator agrees with an independent reachability check**
  - **Validates: Requirements 5.2**
- [ ] 6.4 Error panel that focuses the offending room or exit on click
  - _Requirements: 5.2, 5.3_

- [x] 7. Checkpoint: import a hand-drawn test plan end to end and get a valid model
  - Ask the user if anything about the flow feels slow or confusing before continuing

- [x] 8. Sample plans
  - Built from code instead (`tools/samples.ts` → `npm run samples`), which renders plan.png from the same layout as model.json
  - Draw three original plans (SVG → PNG), run them through the importer, hand-correct,
    commit `plan.png`, `mask.png`, `model.json` per sample, `fictional: true`
  - Example test: automatic detection matches committed mask within 2 %
  - _Requirements: 6.1, 6.2, 6.3_

- [ ] 9. Persistence and export
  - Done: last valid model in localStorage, JSON download and upload. Open: source image in IndexedDB
  - localStorage for the model, IndexedDB for the image, JSON download/upload
  - _Requirements: 8.1, 8.2, 8.3_

- [ ]* 10. Optional AI suggestions
  - Consent dialog, `VITE_SUGGEST_URL` gate, dashed suggestions accepted one by one
  - _Requirements: 7.1, 7.2, 7.3, 7.4_
