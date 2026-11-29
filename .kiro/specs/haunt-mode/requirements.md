# Requirements Document

## Introduction

Haunt mode turns worst-case analysis into a game. A poltergeist searches the building
for the ignition point that creates the most ghosts. The player then spends a small
budget of "salt" on wards — fire doors, exit signs, extinguishers — and the poltergeist
searches again against the warded building. The score is how many souls the wards
saved in the new worst case. Results are shareable links anyone can verify, because the
simulation is deterministic.

## Glossary

- **Poltergeist**: the search that finds the worst ignition point.
- **Ward**: a player-placed change to the building (fire door, exit sign, extinguisher).
- **Salt**: the ward budget, 10 per round.
- **Worst case**: the ignition candidate with the highest mean ghost count over the
  search seeds; ties broken by later last-out time.
- **Souls saved**: worst-case ghosts before wards minus worst-case ghosts after wards.

## Requirements

### Requirement 1: The poltergeist's search

**User Story:** As a haunted attraction builder, I want the app to find the worst place
a fire could start, so that I don't only test the scenarios I thought of.

#### Acceptance Criteria

1. WHEN Haunt mode starts THE Poltergeist SHALL choose up to 24 candidate ignition
   points: one per room (largest rooms first) and the rest spread along corridors.
2. THE Poltergeist SHALL evaluate each candidate with 3 fixed seeds and rank candidates
   by mean ghost count, then by later last-out time.
3. THE Poltergeist SHALL finish the search within 20 s for the sample plans using a
   pool of 4 workers, showing progress as candidate rooms "flicker" on the plan.
4. WHEN the search finishes THE Viewer SHALL reveal the worst ignition point, its ghost
   count, and replay that run.

### Requirement 2: Wards

**User Story:** As a player, I want to place a few protections, so that I can test what
actually helps.

#### Acceptance Criteria

1. THE Viewer SHALL offer three wards: fire door (3 salt, only on an existing doorway),
   exit sign (1 salt, anywhere walkable, sets familiarity to zero in its zone),
   extinguisher (2 salt, inside a room, delays fire growth in that room by 90 s).
2. THE Viewer SHALL never let the total salt spent exceed 10.
3. IF the player places a ward in an invalid spot THEN THE Viewer SHALL refuse it and
   say where that ward can go.
4. THE Viewer SHALL let the player remove or move any ward before summoning.

### Requirement 3: The rematch

**User Story:** As a player, I want the poltergeist to adapt to my wards, so that I
can't win by guarding only the first fire.

#### Acceptance Criteria

1. WHEN the player presses Summon THE Poltergeist SHALL rerun the full search on the
   warded building with the same seeds.
2. THE Viewer SHALL show souls saved, the new worst ignition point, and a side-by-side
   of before and after ghost maps.
3. IF wards make the worst case worse THEN THE Viewer SHALL show a negative score and
   point to the run that got worse (an exit sign can send everyone to the nearest exit
   and jam it, which is a lesson).

### Requirement 4: Sharing and verification

**User Story:** As a player, I want to share my result, so that friends can check it
and try to beat it.

#### Acceptance Criteria

1. THE Viewer SHALL encode plan id, wards and the app's simulation version in the URL.
2. WHEN a shared link is opened THE Viewer SHALL recompute the result and show it,
   marking it "verified" when it matches the score in the link.
3. THE Viewer SHALL keep the player's best score per sample plan in local storage.
4. IF the simulation version in the link differs from the app's THEN THE Viewer SHALL
   say the result can't be verified on this version and still let them play.
