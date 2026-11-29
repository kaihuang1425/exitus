# Design Document: Cinematic trailer

## Overview

Blender is used two ways:
1. **Authoring (development time):** Kiro drives a running Blender 4.5 LTS session
   through Blender MCP to design the scene kit. Every accepted change is written into
   `build_scene_kit.py`, which is the source of truth.
2. **Rendering (runtime):** `blender -b blender/scene_kit.blend -P blender/render_trailer.py
   -- run.json out.mp4 --quality preview|final --engine eevee|cycles` builds the building
   from the run export, animates it, and renders.

The smoke is **not** a Blender fluid simulation. A whole-floor Mantaflow bake takes far
too long, and it would drift from what the occupants experienced. Instead the smoke
volume samples the simulator's own smoke frames as an image sequence, so the picture
always matches the run, and it renders in minutes.

## Architecture

```mermaid
flowchart LR
  subgraph Dev[Development, in Kiro]
    K[Kiro agent] -- Blender MCP --> B[(Blender session)]
    K --> PY[build_scene_kit.py]
    PY -- blender -b --> KIT[scene_kit.blend]
  end
  subgraph Runtime
    V[Viewer: Export run] --> J[run.json]
    J --> R[render_trailer.py in blender -b]
    KIT --> R
    R --> PNG[smoke PNG sequence, temp dir]
    PNG --> R
    R --> MP4[trailer.mp4]
  end
  MP4 --> S[public/samples/*/trailer.mp4]
  MP4 -.optional.-> W[Render worker + queue]
```

## Components and Interfaces

### Run export (TypeScript, `apps/web/src/trailer/export.ts`)
- Occupant tracks come straight from the viewer's 0.25 s frames (4 Hz), stored as
  base64 Int16 centimetres, and end when the occupant exits.
- Smoke frames come from the viewer's 2 s frames, averaged 2 × 2 down to 1 m cells
  (smoke is soft in the render anyway), quantised to Uint8, base64.
- Fire as `[timeS, cell, state]` changes.
- Key events copied from the run; the three ghosts with the most common causes are
  flagged as `featured`.

### Scene kit contents (`build_scene_kit.py`)
| Item | Notes |
|---|---|
| `M_Wall`, `M_Floor`, `M_DoorFrame` | Plain, slightly worn; procedural, no image textures to license |
| `M_ExitGlow` | Green emission, bloom via compositor glare |
| `M_Ghost` | Emission + transparency mixed by Fresnel; object colour drives tint |
| `M_Smoke` | Principled Volume; density = image-sequence texture (object XY → UV) × height ramp so smoke hangs under the ceiling and thickens downwards |
| `M_Flame` | Emission with noise texture, used on instanced flame cards |
| `RIG_Lights` | Low cold ambient, one key light; fire point lights added per run |
| `RIG_Camera` | Empty-parented camera for orbit; second camera for push-ins |
| Compositor | Glare (fog glow), lens distortion (subtle), vignette, film grain |
| `GN_FlameCards` | Geometry Nodes: instance flame cards on points from a mesh of burning cells |

### Renderer (`render_trailer.py` + `exitus_blender/`)
- `meshing.py` (pure Python): greedy-mesh wall cells into boxes; same algorithm as the
  viewer so geometry matches.
- `timing.py` (pure Python): builds the trailer-frame → sim-time map from the shot list
  and key events; monotonic, slow-motion windows of ±3 s around featured events.
- `build_scene.py` (bpy): walls (2.7 m), floor, door frames, exit glows; occupants as
  instances of a low-poly figure with location keyframes on the 4 Hz track (linear
  interpolation); ghosts fade in at their death time; flame card points updated per
  second via a mesh with keyframed point positions (or one object per region if simpler);
  fire lights with flicker drivers seeded from the run seed.
- `smoke_frames.py`: writes smoke frames to `tmp/smoke_####.png` (R = density) and points
  `M_Smoke`'s image texture at the sequence.
- `shots.py`: camera keyframes for the five shots; epitaph text objects for featured
  ghosts, facing the camera; closing card as a text scene.
- Output via Blender's FFmpeg writer, H.264, CRF 20.

### Engine notes
- Eevee is fastest but needs a GPU context; headless Linux servers without a GPU should
  use Cycles CPU with low samples and the OpenImageDenoise denoiser.
- Target render times (to be measured, then written into docs): preview under 5 minutes
  on a laptop GPU; final rendered locally for sample plans only.

### Render worker (optional)
- Docker image with Blender 4.5 LTS, `render_trailer.py`, scene kit.
- `POST /jobs` (gzipped run export, max 16 MB) → `{ jobId }`; `GET /jobs/:id` →
  `{ status, videoUrl? }`. Daily cap via a counter; objects expire after 24 h.
- Out of scope for the judged core; the app works fully without it.

## Data Models

```ts
interface RunExport {
  version: 1;
  fictional: true;
  disclaimer: string;
  building: Pick<BuildingModel, 'name' | 'cellSizeM' | 'width' | 'height' | 'walls' | 'doors' | 'exits'>;
  seed: number;
  durationS: number;
  occupants: { id: number; startS: number; trackCm: string /* base64 Int16 x,y pairs at 4 Hz */; endState: 'out' | 'ghost' | 'inside' }[];
  fireChanges: [number, number, 0 | 1 | 2][];          // [timeS, fireCell, newState]
  smoke: { everyS: 2; cellSizeM: 1; width: number; height: number; frames: string[] /* base64 Uint8 */ };
  ghosts: (Ghost & { featured: boolean })[];
  events: SimEvent[];
}
```

## Correctness Properties

**Property 1: Run export round trip**
*For any* run result, `RunExportSchema.parse(JSON.parse(JSON.stringify(export(run))))`
SHALL succeed and equal the export.
**Validates: Requirements 1.1, 1.2**

**Property 2: Run export size bound**
*For any* generated run with at most 150 occupants and 400 s, the gzipped export SHALL
be at most 4 MB.
**Validates: Requirements 1.2**

**Property 3: Wall meshing is exact** (Python, Hypothesis)
*For any* set of wall cells, the boxes from `meshing.greedy` SHALL not overlap and their
union SHALL equal the input set exactly.
**Validates: Requirements 3.1**

**Property 4: Trailer timing is monotonic and complete** (Python, Hypothesis)
*For any* run duration and set of key events, the frame → sim-time map SHALL be
non-decreasing, start at 0, cover the last key event, and produce exactly 360 frames.
**Validates: Requirements 3.1, 3.2, 3.3**

## Error Handling

| Situation | Behaviour |
|---|---|
| Invalid export | Exit code 2, message naming the field |
| Missing scene kit object | Exit code 3, message naming the object; suggests rebuilding the kit |
| Eevee fails headless (no GPU) | Log a warning and fall back to Cycles CPU |
| FFmpeg writer missing | Render PNG frames and print the ffmpeg command to finish |
| Worker cap reached | 429 with retry time; app offers export download |

## Testing Strategy

- Property tests 1–2 (fast-check) and 3–4 (Hypothesis, plain Python, no Blender).
- Smoke test: `blender -b ... --quality preview` on a 2-second fixture export in CI if a
  Blender binary is available; otherwise run locally before each sample render.
- Visual check: render a contact sheet (one frame per shot) for each sample and review
  it before committing the final trailer.
