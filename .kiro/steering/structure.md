---
inclusion: always
---

# EXITUS — structure

```
exitus/
├─ .kiro/                     # specs, steering, hooks, MCP settings (must stay committed)
├─ apps/web/                  # Vite + React app
│  ├─ src/import/             # floor-plan upload, correction editor
│  ├─ src/viewer/             # 3D scene, timeline, ghosts, heatmap
│  ├─ src/haunt/              # Haunt mode UI
│  ├─ src/trailer/            # run export + trailer player
│  ├─ src/ui/                 # shared components, theme tokens
│  └─ public/samples/         # sample plans (PNG + model JSON) and pre-rendered trailers
├─ packages/model/            # BuildingModel, RunExport, zod schemas, (de)serialisation
├─ packages/sim/              # fire, smoke, navigation, agents, ghosts (no DOM)
├─ packages/imaging/          # thresholding, morphology, rasterisation (no DOM)
├─ blender/
│  ├─ build_scene_kit.py      # source of truth for scene_kit.blend
│  ├─ scene_kit.blend         # built artefact, committed for convenience
│  ├─ render_trailer.py       # headless entry point
│  ├─ exitus_blender/         # pure-Python helpers (meshing, timing) + pytest tests
│  └─ Dockerfile              # optional render worker
├─ docs/                      # write-up, architecture diagram, demo script
└─ LICENSE                    # MIT, shown in the GitHub About section
```

## Naming
- Files: kebab-case (`smoke-grid.ts`). React components: PascalCase files.
- Tests: `*.test.ts` (examples), `*.prop.test.ts` (properties), `*_test.py` (Python).
- Sample plans: `public/samples/<slug>/plan.png`, `model.json`, `trailer.mp4`.

## Boundaries
- `packages/*` never import from `apps/*`.
- `packages/sim` depends only on `packages/model`.
- Anything that touches the DOM, WebGL, or Web Audio stays in `apps/web`.
