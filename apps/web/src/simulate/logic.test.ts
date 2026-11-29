import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBuildingModel, type Cause, type RecordedRun, type Ward } from '@exitus/model';
import { compile, decodeShare, encodeShare, type CandidateScore } from '@exitus/sim';
import { guestName } from '../landing/names.ts';
import { parseLink, runHash } from '../shell/links.ts';
import { placeName } from '../format.ts';
import {
  afterSummary,
  budgetLeft,
  canArm,
  canStartAt,
  chokeNumbers,
  countdownValue,
  crowdsSummary,
  evalSpot,
  fixesKey,
  groupChokepoints,
  lossesBetween,
  lostRowsAt,
  nextSpot,
  personName,
  refusalText,
  resultsView,
  retryFor,
  ringSpot,
  roomHeat,
  savedOnWorst,
  tagTarget,
  tagTopClearOf,
  tallyAt,
  withFix,
  worstSoFar,
} from './logic.ts';

const model = parseBuildingModel(JSON.parse(readFileSync(new URL('../../public/samples/blackthorn-manor/model.json', import.meta.url), 'utf8')));
const C = compile(model);

const ghost = (timeS: number, cause: Cause) => ({ occId: 0, x: 1, y: 1, timeS, causes: [cause], epitaph: '' });
const RUN = {
  config: { ignitionCell: 1811, seed: 1, preset: 'attraction' },
  occupantCount: 144,
  durationS: 67,
  lastOutS: 62,
  ghosts: [ghost(22, 'SMOKE'), ghost(20, 'SMOKE'), ghost(25, 'LATE_START'), ghost(25, 'SMOKE')],
} as unknown as RecordedRun;

describe('the big number counts with the playhead', () => {
  it('shows only the losses that have happened', () => {
    expect(tallyAt(RUN, 0).lost).toBe(0);
    expect(tallyAt(RUN, 19.99).lost).toBe(0);
    expect(tallyAt(RUN, 20).lost).toBe(1);
    expect(tallyAt(RUN, 24).lost).toBe(2);
    expect(tallyAt(RUN, 67).lost).toBe(4);
  });

  it('never shows the final count before it happens, at any moment', () => {
    for (let t = 0; t <= 67; t += 0.25) {
      const n = tallyAt(RUN, t).lost;
      expect(n).toBe(RUN.ghosts.filter((g) => g.timeS <= t).length);
      if (t < 25) expect(n).toBeLessThan(4);
    }
  });

  it('counts the causes so far, most first', () => {
    expect(tallyAt(RUN, 23).causes).toEqual([{ cause: 'SMOKE', n: 2 }]);
    expect(tallyAt(RUN, 30).causes).toEqual([{ cause: 'SMOKE', n: 3 }, { cause: 'LATE_START', n: 1 }]);
  });

  it('shows the last one out only once the playhead reaches it', () => {
    expect(tallyAt(RUN, 61.9).lastOut).toBeNull();
    expect(tallyAt(RUN, 62).lastOut).toBe(62);
  });

  it('says everyone got out only at the end of a run with no losses', () => {
    const clean = { ...RUN, ghosts: [] } as unknown as RecordedRun;
    expect(tallyAt(clean, 30).everyone).toBe(false);
    expect(tallyAt(clean, 67)).toMatchObject({ everyone: true, ended: true, lost: 0, lastOut: 62 });
    expect(tallyAt(RUN, 67).everyone).toBe(false);
  });

  it('adds a row only when its loss happens, in the order they happened', () => {
    expect(lostRowsAt(RUN, 10)).toEqual([]);
    expect(lostRowsAt(RUN, 22)).toEqual([1, 0]);
    expect(lostRowsAt(RUN, 30)).toEqual([1, 0, 2, 3]);
  });

  it('announces every loss in a batch, and none when seeking back', () => {
    expect(lossesBetween(RUN, 21, 25)).toEqual([0, 2, 3]);
    expect(lossesBetween(RUN, 25, 21)).toEqual([]);
    expect(lossesBetween(RUN, 25, 25)).toEqual([]);
  });

  it('names people as the landing page does', () => {
    expect(personName(RUN, 2)).toBe(guestName(2, 1811 + 7));
    expect(personName(RUN, 2)).toBe(personName(RUN, 2));
  });
});

describe('the places that go wrong', () => {
  const chokes = [
    { x: 10, y: 11, topCause: 'SMOKE' as Cause },
    { x: 12, y: 11, topCause: 'LATE_START' as Cause },
    { x: 30, y: 5, topCause: 'SMOKE' as Cause },
    { x: 11, y: 11, topCause: 'SMOKE' as Cause },
  ];
  const place = (x: number) => (x < 20 ? 'Doorway between Entrance Hall and Gallery hallway' : 'Conservatory');

  it('merges rows that share a place, keeping every mark and every cause', () => {
    const g = groupChokepoints(chokes, place);
    expect(g.map((q) => q.place)).toEqual(['Doorway between Entrance Hall and Gallery hallway', 'Conservatory']);
    expect(g[0].idx).toEqual([0, 1, 3]);
    expect(g[0].causes).toEqual(['SMOKE', 'LATE_START']);
    expect(g[0].x).toBeCloseTo(11);
    expect(g[1]).toMatchObject({ idx: [2], causes: ['SMOKE'], x: 30, y: 5 });
  });

  it('numbers each mark by its row', () => {
    expect(chokeNumbers(groupChokepoints(chokes, place), 4)).toEqual([1, 1, 2, 1]);
  });

  it('groups real chokepoints by the names the app gives places', () => {
    const g = groupChokepoints([{ x: 9, y: 11.5, topCause: null }, { x: 9.2, y: 11.5, topCause: null }], (x, y) => placeName(C, x, y));
    expect(g).toHaveLength(1);
    expect(g[0].causes).toEqual([]);
  });
});

describe('the fixes and their budget', () => {
  const door = model.doors[0];
  const doorAt = (() => {
    const cells: number[] = [];
    for (let i = 0; i < door.cells.length; i += 2) for (let k = 0; k < door.cells[i + 1]; k++) cells.push(door.cells[i] + k);
    const c = cells[0];
    return { x: ((c % model.width) + 0.5) * 0.25, y: (Math.floor(c / model.width) + 0.5) * 0.25 };
  })();
  const room = model.rooms.find((r) => r.occupants > 0)!;
  const roomAt = (() => {
    const r = C.rooms[model.rooms.indexOf(room)];
    const c = r.cells[Math.floor(r.cells.length / 2)];
    return { x: ((c % C.w) + 0.5) * 0.25, y: (Math.floor(c / C.w) + 0.5) * 0.25 };
  })();

  it('starts at 10 and spends 3, 1 and 2', () => {
    expect(budgetLeft([])).toBe(10);
    expect(budgetLeft([{ kind: 'fireDoor', ref: 'd' }, { kind: 'exitSign', x: 1, y: 1 }, { kind: 'extinguisher', ref: 'r' }])).toBe(4);
  });

  it('never arms a tool it cannot pay for, and nothing while a search runs', () => {
    const nine: Ward[] = [{ kind: 'fireDoor', ref: 'a' }, { kind: 'fireDoor', ref: 'b' }, { kind: 'fireDoor', ref: 'c' }];
    expect(canArm('exitSign', nine, false)).toBe(true);
    expect(canArm('extinguisher', nine, false)).toBe(false);
    expect(canArm('exitSign', [], true)).toBe(false);
  });

  it('a Move replaces the fix where it was, so the budget never drops below zero', () => {
    const w: Ward[] = [{ kind: 'fireDoor', ref: 'a' }, { kind: 'fireDoor', ref: 'b' }, { kind: 'fireDoor', ref: 'c' }, { kind: 'exitSign', x: 1, y: 1 }];
    expect(budgetLeft(w)).toBe(0);
    const moved = withFix(w, { kind: 'exitSign', x: 5, y: 5 }, 3);
    expect(moved).toHaveLength(4);
    expect(moved[3]).toEqual({ kind: 'exitSign', x: 5, y: 5 });
    expect(budgetLeft(moved)).toBe(0);
    expect(canArm('exitSign', w, false)).toBe(false);
    expect(withFix(w, { kind: 'exitSign', x: 2, y: 2 }, null)).toHaveLength(5);
  });

  it('a Move keeps every other fix where it was in the list', () => {
    const w: Ward[] = [{ kind: 'exitSign', x: 1, y: 1 }, { kind: 'fireDoor', ref: 'a' }, { kind: 'extinguisher', ref: 'r' }];
    const moved = withFix(w, { kind: 'exitSign', x: 9, y: 9 }, 0);
    expect(moved).toEqual([{ kind: 'exitSign', x: 9, y: 9 }, { kind: 'fireDoor', ref: 'a' }, { kind: 'extinguisher', ref: 'r' }]);
  });

  it('never reports less than nothing left, even for a list that overspends', () => {
    const over: Ward[] = [{ kind: 'fireDoor', ref: 'a' }, { kind: 'fireDoor', ref: 'b' }, { kind: 'fireDoor', ref: 'c' }, { kind: 'fireDoor', ref: 'd' }];
    expect(budgetLeft(over)).toBe(0);
    expect(canArm('exitSign', over, false)).toBe(false);
  });

  it('snaps a fire door to the nearest doorway, and says where one can go when there is none', () => {
    const ok = evalSpot(model, C, [], 'fireDoor', doorAt.x + 0.3, doorAt.y + 0.3, null);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.ward).toEqual({ kind: 'fireDoor', ref: door.id });
    const no = evalSpot(model, C, [], 'fireDoor', roomAt.x, roomAt.y, null);
    expect(no).toMatchObject({ ok: false, why: 'Fire doors go on an existing doorway.' });
  });

  it('refuses a second fix of the same kind on the same doorway or room, unless it is the one being moved', () => {
    const first = evalSpot(model, C, [], 'extinguisher', roomAt.x, roomAt.y, null);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const placed = [first.ward];
    expect(evalSpot(model, C, placed, 'extinguisher', roomAt.x, roomAt.y, null)).toMatchObject({ ok: false, why: 'That room already has an extinguisher. Pick another room.' });
    expect(evalSpot(model, C, placed, 'extinguisher', roomAt.x, roomAt.y, 0).ok).toBe(true);
  });

  it('refuses a fix the budget cannot pay for', () => {
    const full: Ward[] = [{ kind: 'extinguisher', ref: model.rooms[0].id }, { kind: 'extinguisher', ref: model.rooms[1].id }, { kind: 'extinguisher', ref: model.rooms[2].id }, { kind: 'extinguisher', ref: model.rooms[3].id }, { kind: 'extinguisher', ref: model.rooms[4].id }];
    expect(budgetLeft(full)).toBe(0);
    expect(evalSpot(model, C, full, 'exitSign', roomAt.x, roomAt.y, null)).toMatchObject({ ok: false, why: 'That costs more than you have left.' });
  });

  it('puts each refusal in plain words', () => {
    expect(refusalText('Out of salt: wards may cost at most 10.')).toBe('That costs more than you have left.');
    expect(refusalText('That doorway is already warded.')).toMatch(/Pick another doorway/);
    expect(refusalText('Exit signs go on open floor inside a room or corridor.')).toBe('Exit signs go on open floor inside a room or corridor.');
  });

  it('tells whether the fixes changed since the last search, whatever their order', () => {
    const a: Ward[] = [{ kind: 'exitSign', x: 1, y: 2 }, { kind: 'fireDoor', ref: 'd1' }];
    expect(fixesKey(a)).toBe(fixesKey([...a].reverse()));
    expect(fixesKey(a)).not.toBe(fixesKey([a[0]]));
  });
});

describe('the worst place for a fire', () => {
  const s = (cell: number, meanGhosts: number) => ({ cell, meanGhosts, meanLastOutS: 60, worstSeed: 1, worstSeedGhosts: 1 }) as CandidateScore;
  const room = (cell: number) => (cell < 10 ? 'Entrance Hall' : cell < 20 ? 'Gallery hallway' : 'Library');

  it('keeps the three worst so far while it searches, and lights each room by its worst', () => {
    const tried = [s(1, 26.3), s(12, 4.3), s(25, 3.7), s(13, 8)];
    expect(worstSoFar(tried).map((x) => x.cell)).toEqual([1, 13, 12]);
    expect([...roomHeat(tried, (c) => (c < 10 ? 0 : c < 20 ? 1 : 2))]).toEqual([[0, 26.3], [1, 8], [2, 3.7]]);
  });

  it('says where the worst fire moved and what became of the old place', () => {
    const r = afterSummary([s(1, 26.3), s(12, 4.3)], [s(12, 8.8), s(2, 0)], room);
    expect(r).toMatchObject({ from: 26.3, to: 8.8, place: 'Gallery hallway', saved: 17.5 });
    expect(r.sentence).toBe('Now the gallery hallway is the worst. The entrance hall drops to 0.');
  });

  it('says so when the fixes made no difference or made it worse', () => {
    expect(afterSummary([s(1, 5)], [s(1, 4)], room).sentence).toBe('The entrance hall is still the worst place, now 4 lost on average.');
    expect(afterSummary([s(1, 5)], [s(12, 6)], room).sentence).toMatch(/^The worst spot is still worse/);
  });

  it('counts down from before to after', () => {
    expect(countdownValue(26.3, 8.8, 0)).toBe(26.3);
    expect(countdownValue(26.3, 8.8, 1)).toBeCloseTo(8.8);
    expect(countdownValue(26.3, 8.8, 0.5)).toBeLessThan(17.55);
    expect(countdownValue(26.3, 8.8, 2)).toBeCloseTo(8.8);
  });
});

describe('twelve crowds', () => {
  it('reads the typical and the worst crowd, and their last one out', () => {
    const r = crowdsSummary({ medianGhosts: 15.5, worstGhosts: 36, medianLastOutS: 71, worstLastOutS: 95 }, (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`);
    expect(r.lead).toEqual({ typical: '15.5', worst: '36' });
    expect(r.last).toBe('Last one out at 1:11 on a typical crowd, 1:35 on the worst.');
    expect(crowdsSummary({ medianGhosts: 0, worstGhosts: 0, medianLastOutS: null, worstLastOutS: null }, String)).toEqual({ lead: null, nobody: true, last: null });
  });
});

describe('failures', () => {
  it('take over the results until retried', () => {
    expect(resultsView(null, 'crowds')).toBe('crowds');
    expect(resultsView({ what: 'run' }, 'run')).toBe('fail');
  });

  it('retry exactly what failed', () => {
    expect(retryFor({ what: 'run' })).toEqual({ action: 'runSim' });
    expect(retryFor({ what: 'crowds' })).toEqual({ action: 'startHaunting' });
    expect(retryFor({ what: 'search', round: 'after' })).toEqual({ action: 'summon', round: 'after' });
    expect(retryFor({ what: 'replay', round: 'before' })).toEqual({ action: 'replayHaunt', round: 'before' });
  });
});

describe('links round-trip', () => {
  it('a share link carries placed fixes, the version and the score', () => {
    const sign = evalSpot(model, C, [], 'exitSign', 16.004, 11.237, null);
    expect(sign.ok).toBe(true);
    if (!sign.ok) return;
    const wards: Ward[] = [sign.ward, { kind: 'fireDoor', ref: model.doors[2].id }];
    const back = decodeShare(encodeShare({ planId: 'blackthorn-manor', wards, simVersion: '1', score: 17.5 }));
    expect(back).toEqual({ planId: 'blackthorn-manor', wards, simVersion: '1', score: 17.5 });
    expect(fixesKey(back!.wards)).toBe(fixesKey(wards));
  });

  it('a run link carries the fire, crowd and moment', () => {
    const l = parseLink(runHash({ planId: 'blackthorn-manor', preset: 'office', cell: 1811, seed: 42 }, 31.25));
    expect(l).toEqual({ kind: 'run', planId: 'blackthorn-manor', preset: 'office', cell: 1811, seed: 42, t: 31.3 });
  });
});

describe('who the scene points at', () => {
  // the run on screen lost 4; the twelve crowds' pool under the heat map holds 190
  const base = { hover: null, selected: null, pooled: null, heat: false, runLost: 4, poolLost: 190 };

  it('a results row is the run’s own person, with or without the heat map', () => {
    expect(tagTarget({ ...base, hover: 0 })).toEqual({ from: 'run', i: 0 });
    expect(tagTarget({ ...base, hover: 0, heat: true })).toEqual({ from: 'run', i: 0 });
    expect(tagTarget({ ...base, hover: 3, heat: true })).toEqual({ from: 'run', i: 3 });
  });

  it('a picked person stays the run’s own person when the heat map comes on', () => {
    expect(tagTarget({ ...base, selected: 2 })).toEqual({ from: 'run', i: 2 });
    expect(tagTarget({ ...base, selected: 2, heat: true })).toEqual({ from: 'run', i: 2 });
  });

  it('only a mark of the heat map pointed at in the scene is one of the twelve crowds’ lost', () => {
    expect(tagTarget({ ...base, pooled: 57, heat: true })).toEqual({ from: 'crowds', i: 57 });
    expect(tagTarget({ ...base, pooled: 57, heat: false })).toBeNull();
  });

  it('what is pointed at wins over what was picked, and a row wins over the scene', () => {
    expect(tagTarget({ ...base, selected: 1, pooled: 57, heat: true })).toEqual({ from: 'crowds', i: 57 });
    expect(tagTarget({ ...base, hover: 3, selected: 1, pooled: 57, heat: true })).toEqual({ from: 'run', i: 3 });
  });

  it('never points past the end of either list', () => {
    expect(tagTarget({ ...base, hover: 4 })).toBeNull();
    expect(tagTarget({ ...base, hover: 9, selected: 2 })).toEqual({ from: 'run', i: 2 });
    expect(tagTarget({ ...base, pooled: 190, heat: true })).toBeNull();
    expect(tagTarget(base)).toBeNull();
  });

  it('keeps a tag clear of the boxes over the scene, row by row', () => {
    const tag = { l: 150, r: 320, top: 110, h: 30 };
    // a phone: the counts on the first row, "Whole building" on the third, right where the tag would sit
    const hud = [{ l: 10, r: 300, t: 10, b: 54 }, { l: 10, r: 170, t: 96, b: 140 }];
    expect(tagTopClearOf(hud, tag)).toBe(146);
    expect(tagTopClearOf(hud, { ...tag, l: 190, r: 360 })).toBe(110);
    expect(tagTopClearOf(hud, { ...tag, top: 200 })).toBe(200);
    // pushed out from under one row, it doesn't land under the next
    expect(tagTopClearOf([{ l: 0, r: 400, t: 60, b: 90 }, { l: 0, r: 400, t: 10, b: 54 }], { ...tag, top: 30 })).toBe(96);
    expect(tagTopClearOf([], tag)).toBe(110);
  });
});

describe('what the fixes save', () => {
  const s = (cell: number, meanGhosts: number) => ({ cell, meanGhosts, worstSeed: 1 }) as unknown as CandidateScore;

  it('is the worst fire before less the worst fire after, to a tenth', () => {
    expect(savedOnWorst([s(1, 24.33), s(2, 10)], [s(2, 20.04), s(1, 3)])).toBe(4.3);
    expect(savedOnWorst([s(1, 24)], [s(1, 24)])).toBe(0);
    expect(afterSummary([s(1, 24.33)], [s(2, 20.04)], () => 'Hall').saved).toBe(4.3);
  });

  it('is unknown until both searches have a result', () => {
    expect(savedOnWorst([s(1, 24)], null)).toBeNull();
    expect(savedOnWorst(null, [s(1, 24)])).toBeNull();
    expect(savedOnWorst([s(1, 24)], [])).toBeNull();
  });
});

describe('the ring on the suggested spot', () => {
  // Blackthorn Manor's own fire hint: the Entrance Hall
  const RING = 1811;
  const at = (cell: number) => ({ x: cell % C.fw, y: Math.floor(cell / C.fw), room: C.rooms[C.fireRoom[cell]]?.label });

  it('a fire can start on a room’s open floor, never on a wall, outside, or off the plan', () => {
    expect(canStartAt(C, RING)).toBe(true);
    expect(canStartAt(C, -1)).toBe(false);
    expect(canStartAt(C, C.fw * C.fh)).toBe(false);
    const outside = [...Array(C.fw * C.fh).keys()].find((f) => C.fireRoom[f] < 0)!;
    expect(canStartAt(C, outside)).toBe(false);
  });

  it('an arrow key moves the ring one place that way, where a fire can start', () => {
    const r = at(RING);
    expect(at(nextSpot(C, RING, 1, 0))).toMatchObject({ x: r.x + 1, y: r.y });
    expect(at(nextSpot(C, RING, -1, 0))).toMatchObject({ x: r.x - 1, y: r.y });
    expect(at(nextSpot(C, RING, 0, 1))).toMatchObject({ x: r.x, y: r.y + 1 });
    expect(at(nextSpot(C, RING, 0, -1))).toMatchObject({ x: r.x, y: r.y - 1 });
  });

  it('it steps over a wall into the next room, and stays put at the edge of the plan', () => {
    // walk up until the room changes: every stop is a place a fire can start, and the row never changes
    let cell = RING;
    const rooms = new Set<string>();
    for (let k = 0; k < C.fh; k++) {
      const next = nextSpot(C, cell, 0, -1);
      if (next === cell) break;
      expect(canStartAt(C, next)).toBe(true);
      expect(at(next).x).toBe(at(RING).x);
      expect(at(next).y).toBeLessThan(at(cell).y);
      cell = next;
      rooms.add(at(cell).room!);
    }
    expect(rooms.size).toBeGreaterThan(1);
    // at the top there is nowhere further: it stays
    expect(nextSpot(C, cell, 0, -1)).toBe(cell);
    expect(nextSpot(C, RING, 0, 0)).toBe(RING);
  });

  it('a click inside the ring is a click on the suggested spot; outside it, or in another room, a click is itself', () => {
    const beside = RING + 1;
    expect(C.fireRoom[beside]).toBe(C.fireRoom[RING]);
    expect(ringSpot(C, beside, RING, 20, 27)).toBe(RING);
    expect(ringSpot(C, beside, RING, 27, 27)).toBe(RING);
    expect(ringSpot(C, beside, RING, 28, 27)).toBe(beside);
    const elsewhere = [...Array(C.fw * C.fh).keys()].find((f) => C.fireRoom[f] >= 0 && C.fireRoom[f] !== C.fireRoom[RING])!;
    expect(ringSpot(C, elsewhere, RING, 5, 27)).toBe(elsewhere);
    expect(ringSpot(C, beside, -1, 5, 27)).toBe(beside);
  });
});
