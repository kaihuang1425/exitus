# Implementation Plan

- [ ] 1. Run export
- [ ] 1.1 `RunExportSchema` in `packages/model`; exporter in `apps/web/src/trailer/export.ts`
  - Featured ghosts, disclaimer, `fictional: true`
  - _Requirements: 1.1, 1.3_
- [ ]* 1.2 Write property tests for the export
  - **Property 1: Run export round trip**
  - **Property 2: Run export size bound**
  - **Validates: Requirements 1.1, 1.2**

- [ ] 2. Pure-Python helpers in `blender/exitus_blender/`
- [ ] 2.1 `meshing.greedy` (port of the viewer's greedy mesher)
  - _Requirements: 3.1_
- [ ]* 2.2 Write property test for meshing (Hypothesis)
  - **Property 3: Wall meshing is exact**
  - **Validates: Requirements 3.1**
- [ ] 2.3 `timing.build_map` from shot list and key events
  - _Requirements: 3.2, 3.3_
- [ ]* 2.4 Write property test for timing (Hypothesis)
  - **Property 4: Trailer timing is monotonic and complete**
  - **Validates: Requirements 3.1, 3.2, 3.3**

- [ ] 3. Scene kit with Blender MCP
  - Install the Blender MCP add-on in Blender 4.5 LTS, connect, confirm Kiro sees the tools
  - Author materials, rigs and compositor with Kiro over MCP, one item at a time
  - After each accepted item, write the equivalent code into `build_scene_kit.py`
  - Rebuild headless (`blender -b -P build_scene_kit.py`) and diff a test render
  - _Requirements: 2.1, 2.2, 2.3_

- [ ] 4. Renderer
- [ ] 4.1 Argument parsing, export validation, exit codes
  - _Requirements: 3.6_
- [ ] 4.2 Building geometry, occupants with keyframes, ghosts fading in
  - _Requirements: 3.1_
- [ ] 4.3 Smoke PNG sequence and `M_Smoke` hookup; flame cards and fire lights
  - _Requirements: 3.1_
- [ ] 4.4 Shot list cameras, epitaph text for featured ghosts, closing card with disclaimer
  - _Requirements: 3.2_
- [ ] 4.5 Quality presets, engine switch, Eevee → Cycles fallback, H.264 output
  - _Requirements: 3.1, 3.4_

- [ ] 5. Checkpoint: render a preview of one sample, review the contact sheet with the user

- [ ] 6. Sample trailers
  - Final-quality renders for the three samples' worst haunting runs
  - Commit to `public/samples/<slug>/trailer.mp4`; "Watch trailer" button in the viewer
  - Confirm no third-party music or logos
  - _Requirements: 3.5, 4.1, 4.2_

- [ ]* 7. Optional render worker
  - Dockerfile, job API, daily cap, 24 h expiry, "Summon trailer" button behind `VITE_RENDER_URL`
  - _Requirements: 5.1, 5.2, 5.3, 5.4_
