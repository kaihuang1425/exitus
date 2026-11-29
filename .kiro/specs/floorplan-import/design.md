# Design Document: Floor-plan import

## Overview

Image → greyscale → Otsu threshold → opening (drop thin strokes) → closing (seal small
gaps) → wall mask → user corrections → rasterise to the 0.25 m navigation grid →
validate → `BuildingModel`. All image work runs in a Web Worker using plain typed
arrays (`packages/imaging`); no OpenCV dependency.

Why not let a vision model read the plan? Vision models get the rough layout right but
place walls and doors imprecisely, and a wrong wall changes every result. Pixel
processing is exact about what is drawn; the user adds what only a human knows (scale,
exits, which door is the main entrance). AI is optional and only suggests labels.

## Architecture

```mermaid
flowchart LR
  F[File input] --> D[Decode: image / pdf.js page 1]
  D --> W[Imaging worker]
  W -->|wall mask| E[Correction editor]
  E -->|edits: walls, doors, exits, rooms, scale| R[Rasteriser]
  R --> V[Validator]
  V -->|ok| M[(BuildingModel)]
  V -->|errors| E
  S[Sample plans] --> M
  A[Optional AI suggest endpoint] -.-> E
```

## Components and Interfaces

### `packages/imaging`
```ts
toGrey(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array
otsuThreshold(grey: Uint8Array): number                        // 0..255
binarise(grey: Uint8Array, t: number): Uint8Array             // 1 = dark
estimateStrokeWidth(mask: Uint8Array, w: number, h: number): number   // px, mode of run lengths ≥ 3
open(mask, w, h, r: number): Uint8Array                        // erode then dilate, square kernel
close(mask, w, h, r: number): Uint8Array                       // dilate then erode
floodFill(mask, w, h, x: number, y: number): Uint32Array       // pixel indices of region
```
Kernel radius for opening = `max(1, floor(wallWidth / 3))`; door arcs and text are
typically 1–3 px while walls are 6–20 px in plans at normal resolution.

### Correction editor (`apps/web/src/import`)
- Canvas 2D layers: original image, wall mask overlay, annotations (doors, exits, rooms,
  scale line), cursor preview.
- Tools: `paintWall`, `eraseWall` (brush radius in px), `door`, `exit`, `mainEntrance`,
  `room` (flood fill on non-wall pixels), `scale`.
- Edit history: command pattern, each command has `apply(state)` and `invert(state)`.
  History capped at 100.
- Pointer Events API for mouse, touch and pen; two-finger pan and pinch zoom on touch.

### Rasteriser
- Converts pixel-space state to the navigation grid using `metresPerPixel`:
  `cellsPerPixel = metresPerPixel / 0.25`.
- A navigation cell is a wall if ≥ 40 % of the pixels it covers are wall.
- Doors and exits are line segments; every navigation cell the segment passes through
  (Bresenham, widened to the wall thickness) is tagged with the door/exit id and made
  non-wall.

### Validator
- Builds walkability, runs a multi-source BFS from all exit cells, and checks every
  occupied room has at least one reachable cell.
- Checks exits touch the outer boundary: an exit cell must have a 4-neighbour outside
  the walkable component's bounding region or on the grid edge.
- Returns `{ ok: true, model } | { ok: false, errors: ValidationError[] }`.

### AI suggest endpoint (optional)
- `POST /api/suggest` with a downscaled JPEG (max 1600 px). Returns
  `{ rooms: [{label, x, y}], exits: [{x1, y1, x2, y2}] }` in pixel coordinates.
- Configured by `VITE_SUGGEST_URL`. Absent → feature hidden.
- Implemented as a small serverless function calling a vision model; out of scope for
  the core deliverable.

## Data Models

```ts
// packages/model/src/building.ts
type CellRuns = number[];          // run-length encoding over the row-major grid: [start, length, ...]

interface BuildingModel {
  version: 1;
  name: string;
  preset: 'office' | 'residential-night' | 'attraction';
  cellSizeM: 0.25;
  width: number;  height: number;  // navigation cells
  walls: CellRuns;
  doors: { id: string; cells: CellRuns; kind: 'normal' | 'fire'; open: boolean }[];
  exits: { id: string; name: string; cells: CellRuns; isMain: boolean }[];
  rooms: { id: string; label: string; cells: CellRuns; occupants: number }[];
  fictional: boolean;              // true for samples
}
```
Validated by `BuildingModelSchema` (zod). Hard limits: width, height ≤ 320 cells
(80 m); total occupants ≤ 500. These keep a full run's replay data under ~30 MB.

Local persistence: model JSON in `localStorage['exitus.model']`; the source image in
IndexedDB if available (overlay only, never required for simulation).

## Correctness Properties

*A property is a statement that should hold for every valid input, checked with
generated inputs (fast-check).*

**Property 1: Model serialisation round trip**
*For any* valid BuildingModel, parsing the result of serialising it SHALL produce an
equal model.
**Validates: Requirements 5.4, 8.3**

**Property 2: Opening never adds wall**
*For any* binary mask and radius r ≥ 1, every pixel set in `open(mask, r)` SHALL also be
set in `mask`.
**Validates: Requirements 2.2**

**Property 3: Closing never removes wall**
*For any* binary mask and radius r ≥ 1, every pixel set in `mask` SHALL also be set in
`close(mask, r)` (away from the image border by at least r).
**Validates: Requirements 2.3**

**Property 4: Undo restores state**
*For any* starting state and any sequence of up to 50 edits, undoing all of them SHALL
restore a state equal to the start; redoing all SHALL restore the final state.
**Validates: Requirements 4.3**

**Property 5: Validator agrees with an independent reachability check**
*For any* generated grid with walls, exits and rooms, the validator SHALL report a room
unreachable exactly when a naive flood fill from that room finds no exit cell.
**Validates: Requirements 5.2**

**Property 6: Run-length encoding round trip**
*For any* set of cell indices within a grid, decoding the encoded runs SHALL return
exactly that set, and runs SHALL be sorted and non-overlapping.
**Validates: Requirements 5.4**

## Error Handling

| Situation | Behaviour |
|---|---|
| Unsupported or corrupt file | Inline error naming the problem; previous plan kept |
| PDF with several pages | Toast: "Using page 1 of N" |
| Threshold produces > 60 % wall | Warning: "This looks inverted or too dark", one-click invert |
| No scale | Run button disabled with link to scale tool |
| Unreachable room | Room outlined red, listed in error panel; clicking focuses it |
| Storage full | Keep in memory, show "Download model" |
| AI endpoint error | Notice; manual flow unaffected |

## Testing Strategy

- **Property tests** (fast-check): Properties 1–6, in `packages/imaging` and
  `packages/model`. Generators: random masks (with rectangles and thin strokes), random
  grids with rooms and exits, random edit sequences.
- **Example tests:** each sample plan's PNG goes through automatic detection and the
  result must match its committed mask within 2 % of pixels (guards against regressions
  in thresholds).
- **Manual check:** a scanned, slightly skewed plan and a phone photo of a printed plan.
  Record what breaks in `docs/known-limits.md`; don't chase perspective correction.
