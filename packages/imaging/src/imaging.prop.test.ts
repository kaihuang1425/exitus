import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { close, detectWalls, open } from './morph.ts';
import { applyPatch, brushPatch, invertPatch, rasterise, type EditorState, type Patch } from './importer.ts';
import { parseBuildingModel, runsToMask } from '@exitus/model';
import { buildingArb } from '@exitus/model/testing';
import { compile, reachable } from '@exitus/sim';

const maskArb = fc
  .record({ w: fc.integer({ min: 1, max: 40 }), h: fc.integer({ min: 1, max: 40 }), r: fc.integer({ min: 1, max: 4 }) })
  .chain(({ w, h, r }) => fc.record({ w: fc.constant(w), h: fc.constant(h), r: fc.constant(r), cells: fc.array(fc.boolean(), { minLength: w * h, maxLength: w * h }) }));

describe('floorplan-import properties', () => {
  // Property 2: Opening never adds wall
  it('Property 2: opening never adds wall', () => {
    fc.assert(
      fc.property(maskArb, ({ w, h, r, cells }) => {
        const m = Uint8Array.from(cells, (b) => (b ? 1 : 0));
        const o = open(m, w, h, r);
        for (let i = 0; i < m.length; i++) if (o[i] && !m[i]) throw new Error(`opening added pixel ${i}`);
      }),
      { numRuns: 300 },
    );
  });

  // Property 3: Closing never removes wall (away from the border by at least r)
  it('Property 3: closing never removes wall away from the border', () => {
    fc.assert(
      fc.property(maskArb, ({ w, h, r, cells }) => {
        const m = Uint8Array.from(cells, (b) => (b ? 1 : 0));
        const c = close(m, w, h, r);
        for (let y = r; y < h - r; y++)
          for (let x = r; x < w - r; x++) {
            const i = y * w + x;
            if (m[i] && !c[i]) throw new Error(`closing removed pixel ${x},${y}`);
          }
      }),
      { numRuns: 300 },
    );
  });

  // Property 4: Undo restores state
  it('Property 4: undoing every edit restores the start, redoing restores the end', () => {
    const W = 30;
    const H = 20;
    const editArb = fc.oneof(
      fc.record({ t: fc.constant('brush' as const), x: fc.integer({ min: 0, max: W - 1 }), y: fc.integer({ min: 0, max: H - 1 }), r: fc.integer({ min: 1, max: 4 }), v: fc.integer({ min: 0, max: 1 }) }),
      fc.record({ t: fc.constant('door' as const), x: fc.integer({ min: 0, max: W - 1 }), y: fc.integer({ min: 0, max: H - 1 }) }),
      fc.record({ t: fc.constant('scale' as const), m: fc.integer({ min: 1, max: 50 }) }),
    );
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: W * H, maxLength: W * H }), fc.array(editArb, { maxLength: 50 }), (cells, edits) => {
        const start: EditorState = { imgW: W, imgH: H, wall: Uint8Array.from(cells, (b) => (b ? 1 : 0)), doors: [], exits: [], rooms: [], scale: null };
        let s = start;
        const history: Patch[] = [];
        for (const e of edits) {
          let p: Patch | null = null;
          if (e.t === 'brush') p = brushPatch(s, e.x, e.y, e.r, e.v);
          else if (e.t === 'door') p = { kind: 'list', key: 'doors', before: s.doors, after: [...s.doors, { id: `d${s.doors.length}`, a: [e.x, e.y], b: [e.x + 2, e.y], kind: 'normal', open: true }] };
          else p = { kind: 'scale', before: s.scale, after: { a: [0, 0], b: [10, 0], meters: e.m } };
          if (!p) continue;
          s = applyPatch(s, p);
          history.push(p);
        }
        const end = s;
        for (let i = history.length - 1; i >= 0; i--) s = invertPatch(s, history[i]);
        expect(Array.from(s.wall)).toEqual(Array.from(start.wall));
        expect(s.doors).toEqual(start.doors);
        expect(s.scale).toEqual(start.scale);
        for (const p of history) s = applyPatch(s, p);
        expect(Array.from(s.wall)).toEqual(Array.from(end.wall));
        expect(s.doors).toEqual(end.doors);
        expect(s.scale).toEqual(end.scale);
      }),
      { numRuns: 200 },
    );
  });

  // Property 5: Validator agrees with an independent reachability check
  it('Property 5: a room is reported unreachable exactly when plain BFS finds no exit', () => {
    fc.assert(
      fc.property(buildingArb, fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }), (m, drop) => {
        // Re-draw the model as an editor state at 1 px per cell, dropping some doors (so some rooms are sealed).
        const size = m.width * m.height;
        const wall = runsToMask(m.walls, size);
        const keptDoors = m.doors.filter((_, i) => !drop[i % 8]);
        for (const d of m.doors.filter((_, i) => drop[i % 8])) runsToMask(d.cells, size, 1, wall);
        const cellXY = (c: number): [number, number] => [(c % m.width) + 0.5, Math.floor(c / m.width) + 0.5];
        const runsEnds = (runs: number[]) => {
          const first = runs[0];
          const last = runs[runs.length - 2] + runs[runs.length - 1] - 1;
          return [cellXY(first), cellXY(last)] as [[number, number], [number, number]];
        };
        const state: EditorState = {
          imgW: m.width,
          imgH: m.height,
          wall,
          doors: keptDoors.map((d) => { const [a, b] = runsEnds(d.cells); return { id: d.id, a, b, kind: d.kind, open: d.open }; }),
          exits: m.exits.map((e) => { const [a, b] = runsEnds(e.cells); return { id: e.id, a, b, name: e.name, isMain: e.isMain }; }),
          rooms: m.rooms.filter((r) => r.occupants > 0).map((r) => ({ id: r.id, seed: cellXY(r.cells[0] + Math.floor(r.cells[1] / 2)), label: r.label, occupants: r.occupants })),
          scale: { a: [0, 0], b: [4, 0], meters: 1 }, // 4 px per metre → 1 px per 0.25 m cell
        };
        const res = rasterise(state, 'Test', m.preset);
        const flagged = new Set(res.errors.filter((e) => e.code === 'UNREACHABLE').map((e) => e.message));
        // independent check on the source model with the dropped doors walled up
        const cellsOf = (runs: number[]) => Array.from(runsToMask(runs, size)).flatMap((v, i) => (v ? [i] : []));
        const C = compile({ ...m, doors: keptDoors });
        const walk = new Uint8Array(size);
        for (let i = 0; i < size; i++) walk[i] = wall[i] ? 0 : 1;
        for (const d of keptDoors) for (const c of cellsOf(d.cells)) walk[c] = 1;
        const exitCells = m.exits.flatMap((e) => cellsOf(e.cells));
        const reach = reachable(walk, m.width, m.height, exitCells);
        for (const r of state.rooms) {
          const c = Math.floor(r.seed[1]) * m.width + Math.floor(r.seed[0]);
          const ok = reach[c] === 1;
          const reported = [...flagged].some((msg) => msg.includes(`“${r.label}”`));
          expect(reported).toBe(!ok);
        }
        expect(C).toBeTruthy();
      }),
      { numRuns: 100 },
    );
  });
});

/** Minimal PNG decoder for our own greyscale sample images (8-bit, no interlace, filter 0). */
function readGreyPng(path: string): { w: number; h: number; px: Uint8Array } {
  const buf = readFileSync(path);
  let o = 8;
  let w = 0;
  let h = 0;
  const idat: Buffer[] = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('ascii', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); }
    if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) px.set(raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1)), y * w);
  return { w, h, px };
}

describe('sample plans', () => {
  for (const id of ['hollow-warehouse', 'apartment-13b', 'ravenhill-school']) {
    it(`${id}: automatic detection matches the committed walls within 2%`, () => {
      const { w, h, px } = readGreyPng(`apps/web/public/samples/${id}/plan.png`);
      const model = parseBuildingModel(JSON.parse(readFileSync(`apps/web/public/samples/${id}/model.json`, 'utf8')));
      const { mask } = detectWalls(px, w, h);
      const state: EditorState = { imgW: w, imgH: h, wall: mask, doors: [], exits: [], rooms: [], scale: { a: [0, 0], b: [40, 0], meters: 1 } };
      const res = rasterise(state, model.name, model.preset);
      const grid = res.grid!;
      expect(grid.w).toBe(model.width);
      expect(grid.h).toBe(model.height);
      const truth = runsToMask(model.walls, model.width * model.height);
      // doors and exits are carved in the model but drawn as gaps in the image: compare walls only where the model has a wall or plain floor
      let diff = 0;
      for (let i = 0; i < truth.length; i++) if ((grid.kind[i] === 1) !== (truth[i] === 1)) diff++;
      expect(diff / truth.length).toBeLessThan(0.02);
    });
  }
});
