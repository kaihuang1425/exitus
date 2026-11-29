# Requirements Document

## Introduction

Universal import makes EXITUS work on any single-storey floor plan, not only the three
samples. Today a person uploads a plan, the importer finds the walls, and then the person
marks every exit, the main entrance, each room and the scale by hand before anything can
run. Universal import reads all of that from the drawing itself, so the first thing the
person sees after uploading is their building, marked up and ready to simulate. The
correction editor stays, for the cases where the drawing fools the detector.

This spec builds on `floorplan-import` (wall detection, the editor, `rasterise`) and does
not change the `BuildingModel` format or the simulation.

## Glossary

- **Detector**: the auto-detect step (`autoDetect` in `packages/imaging`).
- **Footprint**: the building's outline: everything enclosed by its outer walls.
- **Opening**: a gap in a wall. A **doorway** joins two rooms; an **exit** joins a room to
  the outside; a **window** is a gap with glazing lines drawn across it.
- **Stray marks**: ink that is not the building: a sheet frame, a title block, lettering,
  legends, north arrows.
- **Generated drawing**: a plan drawn by `drawLayout` from a generated layout, whose true
  rooms, doorways, exits and scale are known.

## Requirements

### Requirement 1: Any plan, nothing marked by hand

**User Story:** As a building manager, I want to drop in the plan I already have and press
Simulate, so that I can see my building's weak points without learning an editor.

#### Acceptance Criteria

1. WHEN walls have been detected THE Detector SHALL fill in exits, a main entrance,
   doorways, rooms with occupants, and a scale, without any input from the person.
2. WHEN the Detector finishes THE Importer SHALL show every finding on the drawing (doorways,
   exits by name, rooms by name and head count, the scale as a dimension along the building)
   and SHALL enable Simulate if the result passes validation.
3. THE Detector SHALL run in the browser with no network calls, and finish in under 2 s for
   a 2400 px plan on a typical laptop.
4. IF the Detector cannot find a building outline THEN THE Importer SHALL fall back to the
   manual flow with the walls it found and say what it needs.

### Requirement 2: Rooms and doorways

**User Story:** As a haunted attraction builder, I want each room of my maze found as a
separate room with a door between them, so that people move through it the way they do in
real life.

#### Acceptance Criteria

1. THE Detector SHALL seal openings up to a doorway's width and treat each enclosed floor
   area as a room, choosing the smallest sealing width that yields the most rooms.
2. THE Detector SHALL report a doorway WHERE sealing adds a band no thicker than a wall
   between two different rooms.
3. THE Detector SHALL name a long, narrow space that joins two or more openings a corridor
   and leave it unoccupied; other rooms SHALL be named `Room 1`, `Room 2`… in reading order,
   with a very large room named `Hall`.
4. THE Detector SHALL fill each room with people at the selected occupancy's density.

### Requirement 3: Exits

**User Story:** As a school safety lead, I want every way out found, so that the simulation
doesn't trap people a real drill would let out.

#### Acceptance Criteria

1. THE Detector SHALL report an exit for every opening in the footprint's outer wall.
2. THE Detector SHALL NOT report a window as an exit: a gap with glazing lines drawn across
   most of its width is a window.
3. THE Detector SHALL name exits by the side they face (`North exit`…) and make the widest
   one the main entrance.

### Requirement 4: Scale

**User Story:** As anyone uploading a plan, I want the size of my building right without
measuring anything, so that walking times mean something.

#### Acceptance Criteria

1. THE Detector SHALL take the median doorway as 0.9 m wide; with no doorways it SHALL use
   the openings found, and with none at all it SHALL take the wall thickness as 0.2 m.
2. THE Detector SHALL keep the building between 6 m and 78 m on its long side.
3. THE Importer SHALL show the scale as the building's width along its top edge, which the
   person can retype.

### Requirement 5: Stray marks

**User Story:** As someone uploading a printed drawing, I want the frame, title block and
notes ignored, so that only my building is simulated.

#### Acceptance Criteria

1. THE Detector SHALL drop a sheet frame: a piece spanning the sheet that is mostly a ring
   along its own edges, with other drawings inside it.
2. THE Detector SHALL keep only wall pieces that belong to the building: pieces at least
   about 1.6 m long within an opening's width of the building, or anything inside its bounds.
3. THE Detector SHALL remove dropped marks from the wall mask the editor shows.
