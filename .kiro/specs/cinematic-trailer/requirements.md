# Requirements Document

## Introduction

The cinematic trailer is a 15-second Blender render of a run: establishing shot,
ignition, the crowd hitting a chokepoint, ghosts appearing with epitaphs, and a closing
card. Blender MCP is used inside Kiro to author a reusable scene kit; a headless Blender
script turns any run export into a video. Trailers for the three sample plans are
pre-rendered and shipped with the app. Live rendering for user plans is optional and
capped.

## Glossary

- **Run export**: JSON file describing one run, produced by the web app.
- **Scene kit**: `blender/scene_kit.blend`, built by `blender/build_scene_kit.py`.
- **Renderer**: `blender/render_trailer.py`, run with `blender -b`.
- **Render worker**: optional container that runs the Renderer for live requests.

## Requirements

### Requirement 1: Run export

**User Story:** As a user, I want to export the run I'm watching, so that it can become
a trailer.

#### Acceptance Criteria

1. WHEN the user chooses "Export run" THE Viewer SHALL produce a run export containing
   the building geometry, occupant tracks at 4 Hz, fire state changes, smoke frames
   every 2 s at 1 m resolution, ghosts with epitaphs, and key events.
2. THE run export SHALL validate against the shared `RunExportSchema` and SHALL be at
   most 4 MB after gzip for runs up to 150 occupants and 400 s, and at most 16 MB for
   any run within the import size limits.
3. THE run export SHALL carry `fictional: true` and the honesty disclaimer text.

### Requirement 2: Scene kit

**User Story:** As the team, we want the look built once and reused, so that every
trailer matches.

#### Acceptance Criteria

1. THE scene kit SHALL contain wall, floor and door materials; an exit-sign glow; a
   ghost shader; a smoke volume shader driven by an image sequence; a flame material; a
   lighting rig; a camera rig; and compositor settings (glare, vignette, grain).
2. THE scene kit SHALL be reproducible by running `build_scene_kit.py` headless in
   Blender 4.5 LTS with no MCP connection.
3. WHEN a change is made to the kit through Blender MCP THE team SHALL capture the same
   change in `build_scene_kit.py` before committing.

### Requirement 3: Rendering a trailer

**User Story:** As a viewer, I want a short cinematic of the worst moments, so that I
can share how the haunting went.

#### Acceptance Criteria

1. WHEN the Renderer is given a valid run export THE Renderer SHALL produce a 15-second
   MP4 (H.264) at 24 fps.
2. THE Renderer SHALL follow a fixed shot list: establishing orbit (3 s), push in on
   ignition (2 s), follow the crowd to the first jam (4 s), ghost reveal with up to
   three epitaphs (4 s), closing card with counts and the disclaimer (2 s).
3. THE Renderer SHALL map trailer time to simulation time monotonically, slowing down
   around key events.
4. THE Renderer SHALL offer `preview` (640 × 360, low samples) and `final` (1920 × 1080)
   quality, and both Eevee and Cycles engines.
5. THE Renderer SHALL use no music or audio it does not have the rights to; by default
   the trailer is silent or uses team-made sound.
6. IF the run export is invalid THEN THE Renderer SHALL exit with a non-zero code and a
   message naming the failing field.

### Requirement 4: Sample trailers

**User Story:** As a judge, I want to see a trailer without waiting, so that the
feature is visible in seconds.

#### Acceptance Criteria

1. THE app SHALL ship a pre-rendered final-quality trailer for each sample plan's worst
   haunting run.
2. WHEN the user opens a sample plan THE Viewer SHALL offer "Watch trailer" that plays
   the shipped video.

### Requirement 5: Live rendering (optional)

**User Story:** As a user with my own plan, I want my own trailer, so that I can share
my building's haunting.

#### Acceptance Criteria

1. WHERE a render worker URL is configured THE Viewer SHALL offer "Summon trailer" for
   the current run.
2. THE Render worker SHALL queue jobs, render at preview quality, and return a video
   link, with a daily job cap.
3. WHEN the cap is reached or the worker is unavailable THE Viewer SHALL say so and offer
   the run export download instead.
4. THE Render worker SHALL delete uploaded exports and rendered videos after 24 hours.
