# Design Document: Haunt mode

## Overview

Haunt mode is a thin layer over the simulator: wards become `RunConfig.overrides` and
model edits; the poltergeist is a parallel grid search over ignition candidates using
the existing worker pool. No new simulation physics.

## Architecture

```mermaid
sequenceDiagram
  participant P as Player
  participant UI as Haunt UI
  participant S as Search (pool of 4 workers)
  P->>UI: Start Haunt mode
  UI->>S: search(model, candidates, seeds)
  S-->>UI: progress per candidate
  S-->>UI: worst = {cell, meanGhosts, lastOutS}
  UI->>P: reveal + replay worst run
  P->>UI: place wards (≤ 10 salt)
  P->>UI: Summon
  UI->>S: search(applyWards(model), candidates', seeds)
  S-->>UI: worst'
  UI->>P: souls saved = worst.meanGhosts − worst'.meanGhosts, before/after maps
```

## Components and Interfaces

```ts
type Ward =
  | { kind: 'fireDoor'; doorId: string }                 // converts a normal door to a closed fire door
  | { kind: 'exitSign'; x: number; y: number }           // zone = the room or corridor cell region containing (x, y)
  | { kind: 'extinguisher'; roomId: string };

const SALT_COST = { fireDoor: 3, exitSign: 1, extinguisher: 2 } as const;
const SALT_BUDGET = 10;

function validateWards(model: BuildingModel, wards: Ward[]): WardError[];
function applyWards(model: BuildingModel, wards: Ward[]): { model: BuildingModel; overrides: Partial<Params> };
function chooseCandidates(model: BuildingModel, max = 24): number[];   // fire-grid cells, deterministic
function search(model, overrides, candidates, seeds = [1, 2, 3]): Promise<SearchResult>;

interface SearchResult {
  ranked: { cell: number; meanGhosts: number; meanLastOutS: number }[];  // worst first
  worst: { cell: number; meanGhosts: number; seed: number };            // seed of the worst single run, for replay
}
```

- **Candidate choice:** rooms sorted by area descending, one candidate at each room's
  most interior cell (max distance to wall); remaining slots spread along corridors by
  farthest-point sampling. Deterministic given the model. Candidates are recomputed
  after wards, but fire doors don't change rooms, so they usually match.
- **Exit sign zone:** the connected walkable region containing the sign, bounded by
  doors. Occupants starting or passing in that zone get β = 0.
- **Extinguisher:** sets `fuelDelayS[roomId] = 90` so the automaton doesn't spread
  beyond the ignition cell's room for 90 s when ignition is in that room.
- **URL state:** `#/haunt/<planId>?w=<base64url(JSON wards)>&v=<simVersion>&s=<score>`.
  Max 20 wards, so links stay short.

## Data Models

```ts
interface HauntRound {
  planId: string; simVersion: string;
  before: SearchResult; wards: Ward[]; after?: SearchResult;
  soulsSaved?: number;              // before.worst.meanGhosts − after.worst.meanGhosts
}
```
Best scores: `localStorage['exitus.best.<planId>']`.

## Correctness Properties

**Property 1: Budget is never exceeded**
*For any* sequence of place, move and remove actions, the accepted wards SHALL cost at
most 10 salt and every accepted ward SHALL pass `validateWards`.
**Validates: Requirements 2.2, 2.3, 2.4**

**Property 2: The reported worst case is the maximum**
*For any* model and candidate list, `search().worst.meanGhosts` SHALL equal the maximum
mean ghost count over all candidates, recomputed independently with `runToEnd`.
**Validates: Requirements 1.2**

**Property 3: Candidate choice is deterministic and valid**
*For any* valid model, `chooseCandidates` SHALL return the same list on repeated calls,
with at most 24 distinct cells, all walkable and inside the building.
**Validates: Requirements 1.1**

**Property 4: Share links round trip**
*For any* valid round, decoding the encoded URL SHALL return the same plan id, wards
and simulation version.
**Validates: Requirements 4.1, 4.2**

**Property 5: No wards, no change**
*For any* model, applying an empty ward list SHALL return an equal model and empty
overrides, so souls saved is 0.
**Validates: Requirements 3.2**

## Error Handling

| Situation | Behaviour |
|---|---|
| Search cancelled | Return to plan view, wards kept |
| Worker error during search | Retry that candidate once; if it fails again, mark the result "incomplete" and don't record a best score |
| Invalid ward in a shared link | Drop it, tell the player which one, mark "not verified" |

## Testing Strategy

- Property tests 1–5 with fast-check, reusing the evacuation-sim model generator.
- Example test per sample plan: the committed worst ignition point and ghost count for
  the unwarded building (golden).
- Manual: confirm a badly placed exit sign can make things worse (everyone jams the
  nearest exit), and that the result screen explains it.
