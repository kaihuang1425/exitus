---
inclusion: always
---

# EXITUS — tech

## Stack
- **Web app:** TypeScript (strict), Vite, React, Three.js via @react-three/fiber and
  @react-three/drei, Zustand for app state. Pin exact versions in `package.json`.
- **Simulation:** plain TypeScript in `packages/sim`, no DOM or React imports, so it
  runs in Web Workers, in Node for tests, and in the trailer exporter. Workers are
  wrapped with Comlink.
- **PDF input:** pdf.js renders page 1 to a canvas.
- **Tests:** Vitest; fast-check for property-based tests; Playwright for one
  end-to-end smoke test (load sample plan, run, see ghosts).
- **Trailer:** Blender 4.5 LTS with Python (`bpy`), run headless:
  `blender -b blender/scene_kit.blend -P blender/render_trailer.py -- <run.json> <out.mp4>`.
  Pure-Python helpers (meshing, timing) are tested outside Blender with pytest and
  Hypothesis.
- **Hosting:** static build on any static host. No server is needed for import,
  simulation, Haunt mode, or pre-rendered trailers.

## Blender MCP (development time only)
- Used inside Kiro to author the trailer scene kit: materials, lights, camera rigs,
  ghost and smoke shaders. Config lives in `.kiro/settings/mcp.json`.
- The Blender add-on must be installed and connected in a running Blender session.
  It executes Python in Blender, so save the .blend before asking it to change things.
- Every change made through MCP must also be captured in `blender/build_scene_kit.py`
  so the kit can be rebuilt headless. The .blend is a build output, the script is the
  source of truth.
- The deployed app never calls Blender MCP.

## Simulation rules
- Deterministic: seeded PRNG (`packages/sim/src/rng.ts`), fixed time step, no
  `Math.random`, no `Date.now`, and update occupants in a fixed order (by id) every
  step.
- Core physics uses only `+ - * /` and `Math.sqrt` (IEEE-exact) so runs reproduce
  across browsers. Avoid `Math.exp/sin/cos/pow` inside the step loop; use lookup
  tables or polynomial approximations built at start-up if needed.
- Units: metres, seconds, people. Name variables with units when ambiguous
  (`speedMps`, `doseUnitless`).
- Performance budgets (mid-range laptop, single worker):
  - Reference plan (30 m × 20 m, 100 occupants): a full 300 s run in ≤ 2 s headless.
  - Viewer holds 60 fps with 300 occupants.
  - Haunt search (24 candidates × 3 seeds) ≤ 20 s using a pool of 4 workers.

## Conventions
- No `any`. Validate all external input (uploaded files, URL state, run exports) with
  zod schemas in `packages/model`.
- Property tests live next to the code as `*.prop.test.ts` and run with
  `npm run test:prop`. Use `fc.configureGlobal({ numRuns: 200 })` locally, 50 in CI.
- Every new correctness property in a spec's design.md gets a test that names it:
  `// Property 3: Occupant conservation`.
