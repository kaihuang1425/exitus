# Requirements Document

## Introduction

Floor-plan import turns an uploaded image or PDF of a single-storey floor plan into a
`BuildingModel`: a scaled grid of walls, doors, exits and rooms with occupants that the
simulation can run on. Automatic detection does the bulk of the work; a short correction
step lets the user fix what it got wrong. Three original sample plans let judges try
everything without their own file.

## Glossary

- **Importer**: the floor-plan import feature as a whole.
- **Wall mask**: binary image where 1 means wall.
- **Navigation grid**: 0.25 m cells derived from the wall mask and the scale.
- **BuildingModel**: the validated output document defined in `packages/model`.
- **Main entrance**: the exit most occupants entered by; drives exit familiarity.
- **Correction editor**: the canvas where the user paints walls and marks doors, exits,
  rooms and scale.

## Requirements

### Requirement 1: Upload

**User Story:** As a haunted attraction builder, I want to upload the plan I already
have, so that I don't have to redraw my maze.

#### Acceptance Criteria

1. WHEN the user selects a PNG, JPEG or PDF file up to 10 MB THE Importer SHALL load it
   and show it on the correction editor within 3 seconds for a 4000 × 4000 px image.
2. WHEN the file is a PDF THE Importer SHALL render page 1 only and tell the user that
   other pages were ignored.
3. IF the file type is unsupported, larger than 10 MB, or fails to decode THEN THE
   Importer SHALL show a specific error and keep any previous plan unchanged.
4. THE Importer SHALL process files entirely in the browser and SHALL NOT upload them
   anywhere.

### Requirement 2: Automatic wall detection

**User Story:** As a user, I want walls found for me, so that setup takes seconds, not
minutes.

#### Acceptance Criteria

1. WHEN an image is loaded THE Importer SHALL convert it to greyscale, threshold it with
   Otsu's method, and produce a wall mask.
2. THE Importer SHALL remove thin strokes (door swing arcs, text, dimension lines) with a
   morphological opening whose kernel size is estimated from the dominant wall thickness.
3. THE Importer SHALL fill small gaps in walls with a morphological closing.
4. WHEN detection finishes THE Importer SHALL overlay the wall mask on the original
   image at 50 % opacity so the user can compare them.
5. WHERE the user changes the threshold slider THE Importer SHALL recompute the mask and
   update the overlay within 500 ms.

### Requirement 3: Scale

**User Story:** As a user, I want to tell the app how big the building is, so that walking
times and crowding are realistic.

#### Acceptance Criteria

1. WHEN the user draws a line on the plan and enters its real length in metres or feet
   THE Importer SHALL compute metres per pixel from it.
2. IF no scale has been set THEN THE Importer SHALL block running the simulation and
   point to the scale tool.
3. IF the computed building size is under 4 m on its longest side THEN THE Importer
   SHALL warn that the scale looks wrong and ask the user to confirm it.
4. IF the computed building size is over 80 m on either side THEN THE Importer SHALL
   refuse it and explain that EXITUS supports buildings up to 80 m across.

### Requirement 4: Manual correction

**User Story:** As a user, I want to fix detection mistakes quickly, so that a bad guess
never ruins the run.

#### Acceptance Criteria

1. THE Correction editor SHALL offer tools to paint wall, erase wall, mark a door (a line
   across an opening), mark an exit (a line on the outer boundary), set the main
   entrance, and flood-fill a room.
2. WHEN the user flood-fills a room THE Importer SHALL compute its area in m² and propose
   an occupant count from the selected building preset's density, which the user can
   edit.
3. THE Correction editor SHALL support undo and redo for every edit, at least 50 steps.
4. THE Correction editor SHALL work with mouse, touch and pen input.
5. WHEN a door is marked THE Importer SHALL let the user mark it as a normal door or a
   fire door, open or closed.

### Requirement 5: Validation

**User Story:** As a user, I want to know when my plan can't be simulated, so that I can
fix it before running.

#### Acceptance Criteria

1. THE Importer SHALL require at least one exit and exactly one main entrance.
2. IF any room with occupants has no walkable path to an exit THEN THE Importer SHALL
   highlight that room and name it in the error list.
3. IF a marked exit is not on the outer boundary of the walkable area THEN THE Importer
   SHALL warn the user.
4. WHEN the plan passes validation THE Importer SHALL produce a BuildingModel that parses
   with the shared zod schema.

### Requirement 6: Samples

**User Story:** As a hackathon judge, I want ready-made plans, so that I can try the
whole app in under a minute.

#### Acceptance Criteria

1. THE Importer SHALL offer three sample plans: "The Hollow Warehouse" (haunted maze),
   "Apartment 13B" (two-bedroom flat), and "Ravenhill School, East Wing".
2. WHEN a sample is chosen THE Importer SHALL load its prepared BuildingModel directly,
   with no correction step required.
3. THE sample plans SHALL be original drawings by the team and SHALL be labelled as
   fictional.

### Requirement 7: Optional AI suggestions

**User Story:** As a user, I want room labels and exits suggested, so that I type less.

#### Acceptance Criteria

1. WHERE an AI suggestion endpoint is configured THE Importer SHALL offer a "Suggest
   labels" button that proposes room names and likely exits.
2. THE Importer SHALL show suggestions as dashed outlines the user must accept one by
   one; suggestions SHALL NOT change the model until accepted.
3. WHEN no endpoint is configured or the request fails THE Importer SHALL hide the
   button or show a short notice, and every other feature SHALL keep working.
4. BEFORE sending an image to the endpoint THE Importer SHALL tell the user the image
   will leave their device and ask for consent.

### Requirement 8: Persistence

**User Story:** As a user, I want my corrected plan kept, so that a page reload doesn't
lose my work.

#### Acceptance Criteria

1. WHEN the model changes THE Importer SHALL save it to the browser's local storage.
2. IF storage is unavailable or full THEN THE Importer SHALL keep working in memory and
   offer a JSON download instead.
3. THE Importer SHALL let the user export and re-import the BuildingModel as a JSON file.
