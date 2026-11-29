# Design Document

## Overview

`autoDetect(wall, W, H, stroke, preset, { raw })` in `packages/imaging/src/autodetect.ts`
takes the wall mask from `detectWalls` and returns the editor state the person would
otherwise have drawn: `doors`, `exits`, `rooms`, `scale`, plus a cleaned wall mask. The
editor shows it, `rasterise` validates it unchanged, and the simulation never knows the
difference. Everything is pure functions on typed arrays, so it is property-tested in Node
against drawings whose truth is known.

```mermaid
flowchart LR
  A[plan image] --> B[detectWalls]
  B -->|mask, raw, stroke| C[autoDetect]
  C --> D[editor state]
  D --> E[rasterise]
  E --> F[BuildingModel]
  G[drawLayout: generated drawing] --> B
```

## Pipeline

All steps run at a working resolution where walls are about four pixels thick (`k =
⌊stroke / 4⌋`), on a grid padded with blank paper so the building never touches the edge.
`t` is the wall thickness at that resolution.

1. **Frame removal.** An 8-connected wall piece that spans ≥ 85 % of the sheet both ways,
   has ≥ 60 % of its ink within 3t of its own bounding box, and encloses other pieces worth
   ≥ 20 % of its ink is a sheet frame and is dropped (Requirement 5.1).
2. **Building cluster.** Starting from the largest piece, pieces join if they are within 8t
   of the cluster and at least 8t long (walls), or within 2t (small marks). Pieces inside
   the cluster's bounds are kept too. Everything else is dropped (5.2, 5.3).
3. **Footprint.** `fillHoles(close(walls, 8t))`; the largest blob is the building. If the
   fill leaked through a very wide opening (blob < 3× the wall ink), close at 16t.
4. **Exits.** Floor pixels in the footprint that touch outside, grouped. A group whose wall
   band has glazing ink across > 60 % of its width is a window (3.1, 3.2).
5. **Rooms.** For R from 0.8t to 7t, close the walls with R and count floor regions inside
   the footprint of at least (5t)². Keep the smallest R with the highest count (2.1).
   Doorways close before corridors, so this radius separates rooms but keeps corridors.
6. **Doorways.** The pixels closing added inside the footprint, grouped; a group thinner
   than 2.5t + 2, at least 1.2t long, not touching outside and touching two rooms is a
   doorway, drawn as a line through the middle of the wall, half a wall into each jamb (2.2).
7. **Scale.** Median doorway width = 0.9 m; else median opening; else stroke = 0.2 m;
   clamped to a 6–78 m long side (4.1, 4.2).
8. **Rooms named and filled.** Seeds at the point farthest from the walls (chamfer
   distance). Width = twice that distance; aspect = area / width². Aspect ≥ 2.5, width
   ≤ 2.6 m and ≥ 2 openings ⇒ corridor, unseeded (the importer names unmarked floor
   "Corridor"). Others are named in reading order, with a room ≥ 40 m² and ≥ 1.8× the
   median named `Hall`; occupants = area × the preset's density (2.3, 2.4).

## Correctness Properties

**Property 1: Any drawing becomes a simulatable building**
*For any* generated layout drawn at 24–48 px/m, with any margin, with or without a sheet
frame, windows and lettering, `rasterise` of the detected state SHALL return a model with no
blocking errors.
**Validates: Requirements 1.1, 2.1, 3.1, 4.1**

**Property 2: It finds what was drawn**
*For any* generated drawing, the Detector SHALL report exactly as many exits, doorways and
named rooms as the layout has, and exactly one main entrance.
**Validates: Requirements 2.1, 2.2, 2.3, 3.1, 3.2, 3.3**

**Property 3: Scale within 15 %**
*For any* generated drawing, the scale the Detector reports SHALL be within 15 % of the
scale it was drawn at.
**Validates: Requirements 4.1, 4.2**

**Property 4: Stray marks change nothing**
*For any* generated drawing, adding a sheet frame and a title block with heavy lettering
SHALL NOT change the counts of exits, doorways and rooms.
**Validates: Requirements 5.1, 5.2**

## Error handling

- No footprint (blank page, a photo with no walls): `autoDetect` returns null and the
  editor keeps the manual flow (1.4).
- Every outer gap looks glazed: the drawing style fooled the window check, so all gaps are
  kept as exits for the person to sort out.
- Validation still belongs to `rasterise`; nothing here bypasses it.

## Limits

Single storey. Room names come from geometry, not the plan's text (no OCR). Doors drawn
closed (a leaf across the opening) read as wall. Curved and diagonal walls work only as
far as the pixel grid follows them.
