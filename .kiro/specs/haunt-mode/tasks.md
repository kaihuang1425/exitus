# Implementation Plan

- [ ] 1. Wards
- [x] 1.1 `Ward` types, costs, `validateWards`, `applyWards` (fire door, exit sign zone, extinguisher delay)
  - Add `fuelDelayS` and per-zone β overrides to the simulator params
  - _Requirements: 2.1, 2.3_
- [x]* 1.2 Write property test for empty wards
  - **Property 5: No wards, no change**
  - **Validates: Requirements 3.2**

- [ ] 2. Poltergeist search
- [x] 2.1 `chooseCandidates` (largest rooms first, interior cell, farthest-point corridor samples)
  - _Requirements: 1.1_
- [x]* 2.2 Write property test for candidates
  - **Property 3: Candidate choice is deterministic and valid**
  - **Validates: Requirements 1.1**
- [x] 2.3 `search` on the existing 4-worker pool with progress callbacks; meet the 20 s budget
  - _Requirements: 1.2, 1.3_
- [x]* 2.4 Write property test for the worst case
  - **Property 2: The reported worst case is the maximum**
  - **Validates: Requirements 1.2**

- [ ] 3. Haunt UI
- [ ] 3.1 Start screen, flickering candidate rooms during search, worst-case reveal and replay
  - Done: progress line, worst-case reveal, automatic replay. Open: rooms flickering on the plan while searched
  - _Requirements: 1.3, 1.4_
- [ ] 3.2 Ward palette with salt counter, drag to place, move, remove; invalid-spot messages
  - Done: palette, salt counter, click to place, remove, invalid-spot messages. Open: drag to move a placed ward
  - _Requirements: 2.1, 2.2, 2.3, 2.4_
- [x]* 3.3 Write property test for the budget
  - **Property 1: Budget is never exceeded**
  - **Validates: Requirements 2.2, 2.3, 2.4**
- [x] 3.4 Summon, souls saved, before/after ghost maps, negative-score explanation
  - Before/after shown as switchable replays rather than side-by-side maps
  - _Requirements: 3.1, 3.2, 3.3_

- [ ] 4. Checkpoint: play each sample plan once; ask the user if the scoring feels fair

- [ ] 5. Sharing
- [x] 5.1 Encode/decode URL state; recompute and mark "verified"; version mismatch notice
  - _Requirements: 4.1, 4.2, 4.4_
- [x]* 5.2 Write property test for share links
  - **Property 4: Share links round trip**
  - **Validates: Requirements 4.1, 4.2**
- [x] 5.3 Best score per plan in local storage
  - _Requirements: 4.3_
