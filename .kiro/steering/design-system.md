---
inclusion: fileMatch
fileMatchPattern: "apps/web/**/*.{css,tsx,ts,html}"
---

# Kiroween: the EXITUS design system

Kiro's night and its one purple, with Halloween's two lights: pumpkin fire and ectoplasm
exits. Tokens live in `apps/web/src/styles/kiroween.css`; the simulator's skin is
`apps/web/src/styles/app.css`; the landing page is `apps/web/src/landing/landing.css`.

## Rules

- **One dark look.** Ground `--void` #050307 stepping up through `--crypt`, `--slab`,
  `--slab-2`, `--slab-3`. Separate things with 1 px seams (`--seam`), not tinted pills.
- **Every colour has one job.** `--kiro` #9046FF is the action (one primary button per view).
  `--lilac` is links, the agent and the ghosts' voice. `--pumpkin` is fire, `--ecto` exits and
  people who got out, `--rose` the lost, `--candle` anything that needs an answer.
- **One gradient**, `--witch` (purple into pumpkin): the second beat of a key headline, the
  timeline's progress, the live lantern. Nowhere else.
- **Type.** Martian Mono (narrow, `font-stretch` 75–80 %) for headlines and big numbers;
  Geist for reading; Fragment Mono for data, labels and epitaphs.
- **{Braces}** (`.brace`) wrap the one number in a headline that matters.
- **Epitaphs are code comments**: `// the air gave up first`, in Fragment Mono italic lilac.
- **Square-ish corners**: 6, 8, 10, 12, 16 px. Tombstones are the only arches.
- **Layout over labels.** No captions or helper text where the arrangement already says it:
  chips are the legend, the building's name is its picker, clicks preview themselves on the
  plan, costs are pips. Explanations go in tooltips.
- **Names on the plan are set into the floor**, never floating: wide-spaced capitals
  painted into the floor texture. Exits carry lit EXIT signs. Only what the person points
  at floats.
- **Motion is meaning** and runs in real time, never scaled by playback speed; respect
  `prefers-reduced-motion`.
- **Honest.** Sample buildings are fictional; model parameters are illustrative; every
  outside figure on the landing page has a source link.
