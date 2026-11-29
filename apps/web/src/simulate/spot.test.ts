// The suggested spot (review finding A8): the ring stands on floor the opening 3D view shows, for any plan. A sample's
// own hint is kept as it is; a spot that already shows is the same cell as before; one the near wall hides moves to the
// most open floor of the same room that does show.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CELL_SIZE_M, buildFromLayout, parseBuildingModel, type BuildingModel, type Layout } from '@exitus/model';
import { chooseCandidates, compile, type Compiled } from '@exitus/sim';
import { WALL_H } from '../viewer/geo.ts';
import { HOME_BACK, HOME_UP, homeDistance } from '../viewer/home.ts';
import { canStartAt, floorSeenFromHome, spotMiddle, spotSeenFromHome, standing, suggestedSpot, type Standing } from './spot.ts';

const sample = (id: string) => parseBuildingModel(JSON.parse(readFileSync(new URL(`../../public/samples/${id}/model.json`, import.meta.url), 'utf8')));
const HINTS = JSON.parse(readFileSync(new URL('../../public/samples/index.json', import.meta.url), 'utf8')) as { id: string; fire?: [number, number] }[];
const manor = sample('blackthorn-manor');
const warehouse = sample('hollow-warehouse');
const flat = sample('apartment-13b');
const school = sample('ravenhill-school');
// the importer's own reading of its Apartment 13B drawing, as "Download .json" wrote it (a plan of your own)
const own = parseBuildingModel(JSON.parse(readFileSync(new URL('./fixtures/apartment-13b.exitus.json', import.meta.url), 'utf8')));
const ALL: [string, BuildingModel][] = [['Blackthorn Manor', manor], ['The Hollow Warehouse', warehouse], ['Apartment 13B', flat], ['Ravenhill School', school], ['a plan of your own', own]];

const middle = spotMiddle;
const roomOf = (C: Compiled, cell: number) => C.rooms[C.fireRoom[cell]];
const largest = (C: Compiled) => C.rooms.filter((r) => !r.isCorridor).sort((a, b) => b.cells.length - a.cells.length)[0];

/**
 * The same question asked another way, for one camera: walk the real sight line from the floor to the camera in small
 * steps of 3D space, and see whether it passes through anything standing there (walls are WALL_H tall).
 */
function blockedFor(S: Standing, x: number, y: number, d: number): boolean {
  const W = S.w * CELL_SIZE_M;
  const H = S.h * CELL_SIZE_M;
  const cam = [W / 2, HOME_UP * d, H / 2 + HOME_BACK * d];
  const len = Math.hypot(cam[0] - x, cam[1], cam[2] - y);
  for (let s = 0.02; s < len; s += 0.02) {
    const u = s / len;
    const h = cam[1] * u;
    if (h > WALL_H) return false;
    const cx = Math.floor((x + (cam[0] - x) * u) / CELL_SIZE_M);
    const cy = Math.floor((y + (cam[2] - y) * u) / CELL_SIZE_M);
    if (cx < 0 || cy < 0 || cx >= S.w || cy >= S.h) continue;
    if (S.tall[cy * S.w + cx] > h) return true;
  }
  return false;
}

describe('the opening view (viewer/home.ts)', () => {
  it('stands where the scene always stood: further back on a narrow stage, never nearer than on a wide one', () => {
    expect(homeDistance(32, 22, 1.6)).toBeCloseTo(33 * 1.22 + 4, 9);
    expect(homeDistance(32, 22, 0.8)).toBeCloseTo(64 * 1.22 + 4, 9);
    expect(homeDistance(48, 20, 3)).toBeCloseTo(48 * 1.22 + 4, 9);
    expect(homeDistance(32, 22, Infinity)).toBe(homeDistance(32, 22, 1.6));
    expect(HOME_UP).toBe(0.8);
    expect(HOME_BACK).toBe(0.72);
  });
});

describe('the suggested spot stands on floor the opening view shows', () => {
  it("a sample's own hint is kept as it is: Blackthorn Manor's stays at 9.5 m, 14 m (cell 1811), where the landing page plays it", () => {
    const C = compile(manor);
    const hint = HINTS.find((s) => s.id === 'blackthorn-manor')!.fire!;
    expect(hint).toEqual([9.5, 14]);
    expect(suggestedSpot(manor, C, hint)).toBe(1811);
    // exactly the old rule for a hint: the fire cell under that point
    expect(suggestedSpot(manor, C, hint)).toBe(C.navToFire[Math.floor(hint[1] / 0.25) * C.w + Math.floor(hint[0] / 0.25)]);
    expect(roomOf(C, 1811).label).toBe('Entrance Hall');
  });

  it('a hint that is off the plan is passed over, like no hint', () => {
    const C = compile(manor);
    expect(suggestedSpot(manor, C, [-5, -5])).toBe(suggestedSpot(manor, C));
    expect(suggestedSpot(manor, C, [500, 500])).toBe(suggestedSpot(manor, C, null));
    // with no hint the manor's spot is the most open spot of its largest room, which shows: the same cell as before
    expect(suggestedSpot(manor, C)).toBe(chooseCandidates(manor, 1, C)[0]);
  });

  it('a spot that already shows is the same cell as before: the Hollow Warehouse and Ravenhill keep theirs', () => {
    for (const m of [warehouse, school]) {
      const C = compile(m);
      const before = chooseCandidates(m, 1, C)[0];
      expect(spotSeenFromHome(standing(m, C), C, before)).toBe(true);
      expect(suggestedSpot(m, C)).toBe(before);
      expect(roomOf(C, before)).toBe(largest(C));
    }
  });

  it('Apartment 13B: the old spot is behind the front wall; the new one is the most open floor of the same room that shows', () => {
    for (const m of [flat, own]) {
      const C = compile(m);
      const before = chooseCandidates(m, 1, C)[0];
      const [bx, by] = middle(C, before);
      expect(floorSeenFromHome(standing(m, C), bx, by)).toBe(false);
      const spot = suggestedSpot(m, C);
      expect(spot).not.toBe(before);
      expect(canStartAt(C, spot)).toBe(true);
      expect(spotSeenFromHome(standing(m, C), C, spot)).toBe(true);
      // still the largest room, as before
      expect(roomOf(C, spot)).toBe(roomOf(C, before));
      expect(roomOf(C, spot)).toBe(largest(C));
    }
    // the sample: it was 1.75 m, 7.25 m, in the Living room, 1.75 m behind the front wall of a 12 × 9 m flat
    const C = compile(flat);
    expect(middle(C, chooseCandidates(flat, 1, C)[0])).toEqual([1.75, 7.25]);
    expect(roomOf(C, suggestedSpot(flat, C)).label).toBe('Living room');
    // now 3.75 m, 6.25 m: the middle of the strip of that room's floor the view shows, 2.5 m behind the front wall
    expect(suggestedSpot(flat, C)).toBe(295);
    expect(middle(C, 295)).toEqual([3.75, 6.25]);
  });

  it('every building gets a spot a fire can start on, and the same one every time (the store and the worker must agree)', () => {
    for (const [name, m] of ALL) {
      const hint = m === manor ? HINTS.find((s) => s.id === 'blackthorn-manor')!.fire : undefined;
      const a = suggestedSpot(m, compile(m), hint);
      const b = suggestedSpot(m, compile(m), hint);
      expect(a, name).toBeGreaterThanOrEqual(0);
      expect(canStartAt(compile(m), a), name).toBe(true);
      expect(b, name).toBe(a);
    }
  });

  it('with no hint, the spot of every building shows from every camera the scene may open with', () => {
    for (const [name, m] of ALL) {
      const C = compile(m);
      const spot = suggestedSpot(m, C);
      const [x, y] = middle(C, spot);
      const nearest = homeDistance(C.w * CELL_SIZE_M, C.h * CELL_SIZE_M, Infinity);
      // a wide desktop, a tablet, a phone upright, and far beyond
      for (const d of [nearest, homeDistance(C.w * CELL_SIZE_M, C.h * CELL_SIZE_M, 768 / 900), homeDistance(C.w * CELL_SIZE_M, C.h * CELL_SIZE_M, 390 / 620), nearest * 20]) {
        expect(blockedFor(standing(m, C), x, y, d), `${name} at distance ${d.toFixed(1)}`).toBe(false);
      }
    }
  });

  it('"shows" is never wrong the dangerous way: floor it calls seen is seen along the real sight line, from near and far', () => {
    for (const [name, m] of ALL) {
      const C = compile(m);
      const W = C.w * CELL_SIZE_M;
      const H = C.h * CELL_SIZE_M;
      const nearest = homeDistance(W, H, Infinity);
      const S = standing(m, C);
      let seen = 0;
      let hidden = 0;
      for (let f = 0; f < C.fsize; f++) {
        if (!canStartAt(C, f)) continue;
        const [x, y] = middle(C, f);
        if (!spotSeenFromHome(S, C, f)) {
          hidden++;
          continue;
        }
        seen++;
        for (const d of [nearest, nearest * 1.7, nearest * 4, nearest * 50]) expect(blockedFor(S, x, y, d), `${name} cell ${f} at distance ${d.toFixed(1)}`).toBe(false);
      }
      // both kinds exist in every building: floor behind a wall, and floor in the open
      expect(seen, name).toBeGreaterThan(0);
      expect(hidden, name).toBeGreaterThan(0);
    }
  });

  // plans nobody drew for the samples: one hall, 12 m wide, as deep (front to back) as asked, with a door on the left
  const hall = (deepM: number, props: Layout['props'] = []) =>
    buildFromLayout({ name: 'One hall', preset: 'office', widthM: 12, heightM: deepM, fictional: true, walls: [], doors: [], exits: [{ a: [0, 1], b: [0, 1.75], name: 'Door', isMain: true }], labels: [{ x: 6, y: deepM / 2, label: 'Hall', occupants: 4 }], props });

  it('any plan: a deep room keeps its middle; a shallow one moves the spot back to floor that shows; a room with none keeps the old spot', () => {
    // 10 m deep: the middle is 5 m behind the front wall, in plain view
    const deep = hall(10);
    const D = compile(deep);
    expect(suggestedSpot(deep, D)).toBe(chooseCandidates(deep, 1, D)[0]);
    expect(spotSeenFromHome(standing(deep, D), D, suggestedSpot(deep, D))).toBe(true);
    // 4 m deep: the middle is 2 m behind the front wall, hidden; the spot moves towards the back wall, mid-width
    const shallow = hall(4);
    const C = compile(shallow);
    const before = chooseCandidates(shallow, 1, C)[0];
    const spot = suggestedSpot(shallow, C);
    expect(spotSeenFromHome(standing(shallow, C), C, before)).toBe(false);
    expect(spot).not.toBe(before);
    expect(canStartAt(C, spot)).toBe(true);
    expect(spotSeenFromHome(standing(shallow, C), C, spot)).toBe(true);
    expect(middle(C, spot)[1]).toBeLessThan(middle(C, before)[1]);
    expect(Math.abs(middle(C, spot)[0] - 6)).toBeLessThanOrEqual(0.5);
    for (const d of [homeDistance(12, 4, Infinity), homeDistance(12, 4, 0.5), 1000]) expect(blockedFor(standing(shallow, C), ...middle(C, spot), d)).toBe(false);
    // 2 m deep: no floor of it shows at all. There is nowhere better: the spot is the old one, and a fire can start there
    const slot = hall(2);
    const N = compile(slot);
    let shown = 0;
    for (let f = 0; f < N.fsize; f++) if (canStartAt(N, f) && spotSeenFromHome(standing(slot, N), N, f)) shown++;
    expect(shown).toBe(0);
    expect(suggestedSpot(slot, N)).toBe(chooseCandidates(slot, 1, N)[0]);
    expect(canStartAt(N, suggestedSpot(slot, N))).toBe(true);
  });

  it('furniture hides as much floor as it is tall: a bookshelf hides the floor behind it, a bed in the same place does not', () => {
    // each stands across the hall, 0.65 m in front of the point asked about (6.1 m, 5.1 m)
    const shelf = hall(10, [{ kind: 'shelf', x0: 4, y0: 5.75, x1: 8, y1: 6.25 }]);
    const bed = hall(10, [{ kind: 'bed', x0: 4, y0: 5.75, x1: 8, y1: 6.25 }]);
    expect(floorSeenFromHome(standing(shelf, compile(shelf)), 6.1, 5.1)).toBe(false);
    expect(floorSeenFromHome(standing(bed, compile(bed)), 6.1, 5.1)).toBe(true);
    // right behind the bed (0.15 m) even the bed hides it
    expect(floorSeenFromHome(standing(bed, compile(bed)), 6.1, 5.6)).toBe(false);
    // and whatever the furniture, the spot ends up on floor that shows
    for (const m of [shelf, bed]) {
      const C = compile(m);
      expect(spotSeenFromHome(standing(m, C), C, suggestedSpot(m, C))).toBe(true);
    }
  });

  it('floor right behind a wall is hidden, and the spot keeps well back from whatever stands in front of it', () => {
    for (const m of [flat, own]) {
      const C = compile(m);
      const stands = (x: number, y: number) => {
        const c = Math.floor(y / 0.25) * C.w + Math.floor(x / 0.25);
        return y >= C.h * 0.25 || !!C.wall[c] || C.door[c] >= 0 || C.exit[c] >= 0;
      };
      // how far it is from a point to the first thing standing between it and the viewer (down the plan)
      const clear = (x: number, y: number) => {
        let n = 0;
        while (!stands(x, y + n + 0.125)) n += 0.25;
        return n;
      };
      // the old spot stood about 1.75 m behind the flat's front wall; the floor half a metre behind that wall is hidden too
      const [bx, by] = middle(C, chooseCandidates(m, 1, C)[0]);
      expect(clear(bx, by)).toBeLessThan(2);
      expect(floorSeenFromHome(standing(m, C), bx, by + clear(bx, by) - 0.5)).toBe(false);
      // the new one has clear floor in front of it for as far as a sight line needs to rise over a wall
      const [x, y] = middle(C, suggestedSpot(m, C));
      expect(clear(x, y)).toBeGreaterThan(WALL_H * (HOME_BACK / HOME_UP));
    }
  });
});
