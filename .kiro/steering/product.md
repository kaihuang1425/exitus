---
inclusion: always
---

# EXITUS — product

*Exitus* is Latin for both "exit" and "death".

## One line
Upload a floor plan, start a fire, and watch the occupants try to get out. Anyone who
doesn't make it becomes a ghost who stays where they got stuck, with an epitaph saying
why. Over many runs the ghosts pile up into a map of the building's chokepoints.

## Hackathon
- Kiroween 2026, category **Frankenstein**: floor-plan image processing + a crowd
  simulation + a fire and smoke model + Blender, stitched into one browser app.
- Deadline: Friday 4 December 2026, 2:00 PM PT. Demo video under 3 minutes.
- The public URL must keep working, free and without login, until 29 January 2027.
  Everything judges need runs in the browser on static hosting. The live Blender
  render is a bonus, never a dependency.

## Who it is for
1. **Haunted attraction builders.** Dark, foggy warehouse mazes need real exit
   planning, and the audience is spooky by trade. Primary persona for the demo.
2. **School and office fire wardens** briefing people before drills.
3. **Architecture students** in design reviews.
4. **Curious people** who want to see how their own home would fare.

## Core experiences (build order = spec order)
1. `floorplan-import`: image or PDF in, clean walkable building model out, with a
   30-second correction step. Three sample plans ship with the app.
2. `evacuation-sim`: fire, smoke, occupants, ghosts with epitaphs, a 3D viewer, and
   a "haunting" of many runs that maps chokepoints.
3. `haunt-mode`: a poltergeist AI finds the worst ignition point; the player spends a
   small budget of wards (fire doors, exit signs, extinguishers) to save the most
   occupants. Shareable, verifiable result links.
4. `cinematic-trailer`: a 15-second Blender-rendered trailer of the worst run.
   Pre-rendered for sample plans; live render optional.

## The spooky element must do real work
- Ghosts are the bottleneck visualisation. Every ghost carries a cause.
- Epitaphs explain causes in one line ("Went back for their laptop.",
  "Took the stairs everyone else took.", "Left the way they came in.").
- The poltergeist's search for the worst ignition point is a genuine worst-case
  analysis.

## Honesty rules (non-negotiable)
- EXITUS is for drill awareness, teaching, and entertainment. It is **not** a fire
  engineering tool and does not show compliance with any building or fire code.
  Say so on the landing page, in the viewer footer, and in the trailer end card.
- Model parameters are illustrative. Label them that way in the UI and docs.
- Never present a sample plan as a real building.
- No unlicensed music, logos, or third-party trademarks anywhere (contest rule).

## Tone
Darkly funny, never cruel. Epitaphs mock the *situation* (crowded stairs, blocked
exits, the lure of a laptop), never the person. No gore, no screaming audio, no
real-world tragedies referenced.
